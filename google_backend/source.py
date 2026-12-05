"""Bounded access to the official live positions and GTFS-RT feeds."""
import requests

BASE = "https://api.zbiorkom.live/api6-open/walbrzych"
POSITIONS_URL = BASE + "/positions/16.00,50.55,16.60,50.95"
GTFS_RT_URL = BASE + "/gtfsRealtime/default/vehiclePositions,tripUpdates"
HEADERS = {"User-Agent": "Mapa2-Walbrzych-Collector/1.1"}
MAX_BYTES = 8 * 1024 * 1024


def read_limited(response):
    response.raise_for_status()
    data = bytearray()
    for chunk in response.iter_content(chunk_size=65536):
        data.extend(chunk)
        if len(data) > MAX_BYTES:
            raise ValueError("Upstream response too large")
    return bytes(data)


def fetch_positions(session=requests):
    import json
    with session.get(POSITIONS_URL, headers={**HEADERS, "Accept": "application/json"},
                     timeout=(5, 15), stream=True) as response:
        data = json.loads(read_limited(response))
    if not isinstance(data, dict) or not isinstance(data.get("positions"), list):
        raise ValueError("Invalid positions payload")
    if not all(isinstance(item, dict) for item in data["positions"]):
        raise ValueError("Invalid position entry")
    return data["positions"]


def parse_trip_ids(data):
    from google.transit import gtfs_realtime_pb2
    feed = gtfs_realtime_pb2.FeedMessage()
    feed.ParseFromString(data)
    result = {}
    for entity in feed.entity:
        for kind in ("trip_update", "vehicle"):
            if not entity.HasField(kind):
                continue
            body = getattr(entity, kind)
            trip_id = body.trip.trip_id
            descriptor = body.vehicle
            label = (descriptor.label or descriptor.id.split(":")[-1]).strip()
            if label and trip_id and (kind == "vehicle" or label not in result):
                result[label] = trip_id
    return result


def fetch_trip_ids(session=requests):
    try:
        with session.get(GTFS_RT_URL, headers={**HEADERS, "Accept": "application/x-protobuf"},
                         timeout=(5, 15), stream=True) as response:
            return parse_trip_ids(read_limited(response))
    except Exception:
        # Same fallback as the current Worker: GPS remains available without RT trip IDs.
        return {}
