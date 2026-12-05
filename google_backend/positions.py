"""Prototype positions endpoint logic; no server or production deployment yet."""
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import math
import re

MAX_DAYS = 90
LIMIT = 2000
# Offset-based pagination is expensive in Firestore. Fail explicitly rather than
# performing unbounded reads from an unauthenticated request.
MAX_OFFSET = 20_000
MAX_SCAN = 25_000
EXCLUDED = {"PRZ", "WY", "ZJ"}


class BadRequest(ValueError):
    pass


def parse_date(value):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise BadRequest("Invalid vehicle or date")
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise BadRequest("Invalid vehicle or date") from exc


def integer_parameter(value, *, default=0, maximum=None):
    try:
        number = float(value) if value is not None else default
    except ValueError as exc:
        raise BadRequest("Invalid numeric parameter") from exc
    if not math.isfinite(number) or number < 0 or (maximum is not None and number > maximum):
        raise BadRequest("Invalid numeric parameter")
    return math.floor(number)


def positions(params, store, now_ms):
    """store.positions returns records in observed_ms order, including excluded routes."""
    vehicle = params.get("vehicle", "").strip()
    today = datetime.fromtimestamp(now_ms / 1000, timezone.utc).astimezone(ZoneInfo("Europe/Warsaw")).date()
    requested = parse_date(params.get("date", ""))
    if not vehicle or len(vehicle) > 100 or not today - timedelta(days=MAX_DAYS - 1) <= requested <= today:
        raise BadRequest("Invalid vehicle or date")
    offset = integer_parameter(params.get("offset"), maximum=MAX_OFFSET)
    start = integer_parameter(params.get("fromMs"), maximum=now_ms + 30_000)
    compact = params.get("compact") == "1"
    selected = []
    scanned = skipped = 0
    for row in store.positions(vehicle, requested.isoformat(), start):
        scanned += 1
        if scanned > MAX_SCAN:
            raise RuntimeError("Position scan limit exceeded")
        if str(row["line"]).strip().upper() in EXCLUDED:
            continue
        if skipped < offset:
            skipped += 1
            continue
        result = {
            "vehicleId": row["vehicle_id"], "observedMs": row["observed_ms"],
            "dateId": row["date_id"], "line": row["line"], "latitude": row["latitude"],
            "longitude": row["longitude"], "tripId": row["trip_id"],
            "brigade": row["brigade"], "delayMs": row["delay_ms"],
        }
        if not compact:
            result["rawJson"] = row["raw_json"]
        selected.append(result)
        if len(selected) == LIMIT:
            break
    return {"records": selected, "dbConfigured": True, "limit": LIMIT}


class FirestorePositionsStore:
    def __init__(self, client, prefix):
        if not re.fullmatch(r"[a-z][a-z0-9_-]{0,39}", prefix):
            raise ValueError("Invalid collection prefix")
        self.client = client
        self.collection = f"{prefix}_vehicle_position_observations"

    def positions(self, vehicle, date_id, from_ms):
        # Import lazily so local logic tests do not require Google credentials.
        from google.cloud.firestore_v1.base_query import FieldFilter
        query = self.client.collection(self.collection)
        query = query.where(filter=FieldFilter("vehicle_id", "==", vehicle))
        query = query.where(filter=FieldFilter("date_id", "==", date_id))
        query = query.where(filter=FieldFilter("observed_ms", ">=", from_ms))
        query = query.order_by("observed_ms").limit(MAX_SCAN + 1)
        for item in query.stream():
            yield item.to_dict()
