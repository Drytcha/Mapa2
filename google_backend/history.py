"""Prototype history query transformations, not yet safe for production traffic.

Firestore queries are bounded and fail rather than return incomplete results. The
sort is performed after loading the bounded candidate set to match D1 ordering.
"""
import math
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from positions import BadRequest, EXCLUDED, MAX_DAYS, MAX_OFFSET, integer_parameter, parse_date

LIMIT = 20_000
MAX_SCAN = 40_000
TRIP_FIELDS = {
    "id": "id", "date_id": "dateId", "hour": "hour", "line": "line", "brigade": "brigade",
    "vehicle_id": "vehicleId", "destination": "destination", "first_stop": "firstStop",
    "last_stop": "lastStop", "scheduled_start_ms": "scheduledStartMs",
    "actual_start_ms": "actualStartMs", "scheduled_end_ms": "scheduledEndMs",
    "actual_end_ms": "actualEndMs", "first_delay_min": "firstDelayMin",
    "last_delay_min": "lastDelayMin", "max_delay_min": "maxDelayMin",
    "first_seen_ms": "firstSeenMs", "last_seen_ms": "lastSeenMs",
}
HOUR_FIELDS = {"date_id": "dateId", "hour": "hour", "line": "line", "vehicle_id": "vehicleId",
               "delay_min": "delayMin", "observed_ms": "observedMs"}
STOP_FIELDS = {"date_id": "dateId", "hour": "hour", "line": "line", "vehicle_id": "vehicleId",
               "destination": "destination", "stop_name": "stopName", "stop_sequence": "sequence",
               "scheduled_ms": "scheduledMs", "observed_ms": "observedMs", "delay_min": "delayMin"}
DETAIL_FIELDS = {"trip_id": "tripId", "brigade": "brigade", "latitude": "latitude",
                 "longitude": "longitude", "delay_ms": "delayMs"}
STOP_KEY = ("line", "vehicle_id", "stop_name", "stop_sequence", "scheduled_ms", "observed_ms")


def today_at(now_ms):
    return datetime.fromtimestamp(now_ms / 1000, timezone.utc).astimezone(ZoneInfo("Europe/Warsaw")).date()


def positive_days(value):
    try:
        number = float(value) if value is not None else MAX_DAYS
    except ValueError:
        number = MAX_DAYS
    if not math.isfinite(number):
        number = MAX_DAYS
    return max(1, min(MAX_DAYS, math.floor(number)))


def bounds(params, now_ms, *, mode):
    today = today_at(now_ms)
    earliest = today - timedelta(days=MAX_DAYS - 1)
    days = positive_days(params.get("days"))
    if mode == "stops":
        start = parse_date(params["from"]) if "from" in params else earliest
        end = parse_date(params["to"]) if "to" in params else today
        if start > end:
            raise BadRequest("Invalid date range")
    else:
        start = parse_date(params["from"]) if params.get("from") else today - timedelta(days=days - 1)
        end = parse_date(params["to"]) if params.get("to") else today
    return max(start, earliest).isoformat(), min(end, today).isoformat(), days


def eligible(row):
    return str(row["line"]).strip().upper() not in EXCLUDED


def mapped(row, fields):
    return {new: row[old] for old, new in fields.items()}


def limited_rows(store, table, start, end, line="", vehicle=""):
    if start > end:
        return []
    rows = []
    for row in store.history(table, start, end, line, vehicle, MAX_SCAN + 1):
        rows.append(row)
        if len(rows) > MAX_SCAN:
            raise RuntimeError("History scan limit exceeded; narrow the request")
    return rows


def trips(params, store, now_ms):
    start, end, days = bounds(params, now_ms, mode="trips")
    offset = integer_parameter(params.get("offset"), maximum=MAX_OFFSET)
    limit = min(LIMIT, max(1, integer_parameter(params.get("limit"), default=LIMIT)))
    if hasattr(store, "ordered_day"):
        from paged_history import PAGE_LIMIT, page
        limit = min(limit, PAGE_LIMIT)
        rows, cursor = page(store, "trip_observations", start, end, params, limit=limit)
        return {"records": [mapped(r, TRIP_FIELDS) for r in rows], "dbConfigured": True,
                "days": days, "limit": limit, "nextCursor": cursor}
    rows = [r for r in limited_rows(store, "trip_observations", start, end) if eligible(r)]
    rows.sort(key=lambda r: (r["first_seen_ms"], r["id"]), reverse=True)
    return {"records": [mapped(r, TRIP_FIELDS) for r in rows[offset:offset + limit]],
            "dbConfigured": True, "days": days, "limit": limit}


def hours(params, store, now_ms):
    today = today_at(now_ms)
    start = (today - timedelta(days=positive_days(params.get("days")) - 1)).isoformat()
    offset = integer_parameter(params.get("offset"), maximum=MAX_OFFSET)
    if hasattr(store, "ordered_day"):
        from paged_history import PAGE_LIMIT, page
        rows, cursor = page(store, "hourly_observations", start, today.isoformat(), params)
        return {"records": [mapped(r, HOUR_FIELDS) for r in rows], "dbConfigured": True,
                "limit": PAGE_LIMIT, "nextCursor": cursor}
    # D1 hours has a lower date bound but no upper bound.
    rows = [r for r in limited_rows(store, "hourly_observations", start, "9999-12-31") if eligible(r)]
    rows.sort(key=lambda r: (r["line"], r["vehicle_id"]))
    rows.sort(key=lambda r: (r["date_id"], r["hour"]), reverse=True)
    return {"records": [mapped(r, HOUR_FIELDS) for r in rows[offset:offset + LIMIT]],
            "dbConfigured": True, "limit": LIMIT}


def stops(params, store, now_ms):
    line, vehicle = params.get("line", "").strip(), params.get("vehicle", "").strip()
    if (not line and not vehicle) or len(line) > 100 or len(vehicle) > 100:
        raise BadRequest("Select line or vehicle")
    start, end, _ = bounds(params, now_ms, mode="stops")
    offset = integer_parameter(params.get("offset"), maximum=MAX_OFFSET)
    if hasattr(store, "ordered_day"):
        from paged_history import PAGE_LIMIT, page
        rows, cursor = page(store, "stop_observations", start, end, params, line, vehicle)
        response_limit = PAGE_LIMIT
    else:
        rows = [r for r in limited_rows(store, "stop_observations", start, end, line, vehicle) if eligible(r)]
        rows.sort(key=lambda r: (r["line"], r["vehicle_id"], r["stop_name"], r["stop_sequence"], r["scheduled_ms"]))
        rows.sort(key=lambda r: (r["date_id"], r["observed_ms"]), reverse=True)
        rows = rows[offset:offset + LIMIT]
        cursor, response_limit = None, LIMIT
    # Fetch details by primary key, then also compare observed_ms as in the D1 LEFT JOIN.
    details = store.stop_details(rows)
    result = []
    for row in rows:
        detail = details.get(tuple(row[k] for k in STOP_KEY), {})
        result.append({**mapped(row, STOP_FIELDS), **{v: detail.get(k) for k, v in DETAIL_FIELDS.items()}})
    response = {"records": result, "dbConfigured": True, "limit": response_limit}
    if hasattr(store, "ordered_day"):
        response["nextCursor"] = cursor
    return response


class FirestoreHistoryStore:
    def __init__(self, client, prefix):
        import re
        if not re.fullmatch(r"[a-z][a-z0-9_-]{0,39}", prefix):
            raise ValueError("Invalid collection prefix")
        self.client, self.prefix = client, prefix

    def history(self, table, start, end, line, vehicle, limit):
        from google.cloud.firestore_v1.base_query import FieldFilter
        if table not in {"trip_observations", "hourly_observations", "stop_observations"}:
            raise ValueError("Invalid table")
        query = self.client.collection(f"{self.prefix}_{table}")
        query = query.where(filter=FieldFilter("date_id", ">=", start))
        query = query.where(filter=FieldFilter("date_id", "<=", end))
        if line:
            query = query.where(filter=FieldFilter("line", "==", line))
        if vehicle:
            query = query.where(filter=FieldFilter("vehicle_id", "==", vehicle))
        for item in query.limit(limit).stream():
            yield item.to_dict()

    def ordered_day(self, table, day, line, vehicle, after, limit):
        from google.cloud.firestore_v1.base_query import FieldFilter
        from paged_history import SORTS
        if table not in SORTS:
            raise ValueError("Invalid table")
        query = self.client.collection(f"{self.prefix}_{table}")
        query = query.where(filter=FieldFilter("date_id", "==", day))
        if line:
            query = query.where(filter=FieldFilter("line", "==", line))
        if vehicle:
            query = query.where(filter=FieldFilter("vehicle_id", "==", vehicle))
        for field, direction in SORTS[table]:
            query = query.order_by(field, direction=direction)
        if after:
            query = query.start_after(after)
        return [snapshot.to_dict() for snapshot in query.limit(limit).stream()]

    def stop_details(self, rows):
        # The importer hashes the original SQL primary key, not observed_ms.
        collection = self.client.collection(f"{self.prefix}_stop_observation_details")
        refs = {}
        for row in rows:
            from collector import document_id
            doc_id = document_id("stop_observation_details", row)
            refs[doc_id] = collection.document(doc_id)
        result = {}
        references = list(refs.values())
        for start in range(0, len(references), 200):
            for snapshot in self.client.get_all(references[start:start + 200]):
                if snapshot.exists:
                    detail = snapshot.to_dict()
                    result[tuple(detail[k] for k in STOP_KEY)] = detail
        return result
