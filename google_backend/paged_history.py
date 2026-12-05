"""Cursor-based bounded Firestore history pagination.

Trips rely on a validated invariant: date_id is the Warsaw date of first_seen_ms.
The importer checks it before writing; the collector constructs it that way.
"""
import base64
import hashlib
import json
import math
from datetime import date, timedelta
from positions import BadRequest, EXCLUDED, integer_parameter

PAGE_LIMIT = 2000
SCAN_LIMIT = 10_000
SORTS = {
    "trip_observations": (("first_seen_ms", "DESCENDING"), ("id", "DESCENDING")),
    "hourly_observations": (("hour", "DESCENDING"), ("line", "ASCENDING"), ("vehicle_id", "ASCENDING")),
    "stop_observations": (("observed_ms", "DESCENDING"), ("line", "ASCENDING"),
                          ("vehicle_id", "ASCENDING"), ("stop_name", "ASCENDING"),
                          ("stop_sequence", "ASCENDING"), ("scheduled_ms", "ASCENDING")),
}


def identity(table, start, end, line, vehicle):
    data = json.dumps([table, start, end, line, vehicle], separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(data.encode()).hexdigest()[:24]


def encode_cursor(signature, day, row, sort):
    payload = {"v": 1, "q": signature, "day": day, "values": [row[field] for field, _ in sort]}
    return base64.urlsafe_b64encode(json.dumps(payload, ensure_ascii=False, separators=(",", ":"),
                                               allow_nan=False).encode()).decode().rstrip("=")


def decode_cursor(value, signature, start, end, sort):
    if not isinstance(value, str) or len(value) > 4096:
        raise BadRequest("Invalid history cursor")
    try:
        payload = json.loads(base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True))
        day = date.fromisoformat(payload["day"]).isoformat()
        values = payload["values"]
        if (payload["v"] != 1 or payload["q"] != signature or not start <= day <= end
                or not isinstance(values, list) or len(values) != len(sort)):
            raise ValueError()
        for item in values:
            if isinstance(item, bool) or not isinstance(item, (str, int, float)):
                raise ValueError()
            if isinstance(item, str) and len(item) > 1024:
                raise ValueError()
            if isinstance(item, float) and not math.isfinite(item):
                raise ValueError()
        return day, dict(zip((field for field, _ in sort), values))
    except (ValueError, TypeError, KeyError, UnicodeError, OverflowError) as exc:
        raise BadRequest("Invalid history cursor") from exc


def page(store, table, start, end, params, line="", vehicle="", limit=PAGE_LIMIT):
    if start > end:
        return [], None
    offset = integer_parameter(params.get("offset"), maximum=20_000)
    cursor = params.get("cursor")
    if cursor and offset:
        raise BadRequest("Cannot combine cursor and offset")
    # Legacy offset is supported only up to the scan budget. New clients use cursors.
    if offset > SCAN_LIMIT:
        raise BadRequest("Use cursor pagination for large offsets")
    sort = SORTS[table]
    sig = identity(table, start, end, line, vehicle)
    if cursor:
        day, after = decode_cursor(cursor, sig, start, end, sort)
    else:
        day, after = end, None
    selected, skipped, scanned = [], 0, 0
    while day >= start:
        remaining = min(limit + offset - skipped - len(selected), SCAN_LIMIT - scanned + 1, 1000)
        if remaining <= 0:
            raise RuntimeError("History scan limit exceeded")
        rows = store.ordered_day(table, day, line, vehicle, after, remaining)
        if not rows:
            day = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
            after = None
            continue
        for row in rows:
            scanned += 1
            if scanned > SCAN_LIMIT:
                raise RuntimeError("History scan limit exceeded")
            after = {field: row[field] for field, _ in sort}
            if str(row["line"]).strip().upper() in EXCLUDED:
                continue
            if skipped < offset:
                skipped += 1
                continue
            selected.append(row)
            if len(selected) == limit:
                return selected, encode_cursor(sig, day, row, sort)
        if len(rows) < remaining:
            day = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
            after = None
    return selected, None
