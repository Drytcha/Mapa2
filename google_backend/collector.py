"""Pure prototype for translating fresh vehicle data into history mutations.

No network, scheduler or database writes occur here. A future writer MUST apply
conflict/update semantics atomically; see Mutation comments below.
"""
import json
import math
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

EXCLUDED = {"PRZ", "WY", "ZJ"}


def text(value):
    return str(value if value is not None else "").strip()


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def date_hour(ms):
    dt = datetime.fromtimestamp(ms / 1000, timezone.utc).astimezone(ZoneInfo("Europe/Warsaw"))
    return dt.strftime("%Y-%m-%d"), dt.hour


def js_round(value):
    return math.floor(value + 0.5)


def delay_minutes(value):
    return js_round(js_round(value / 1000) / 60)


def fresh(pos, now):
    vehicle = text((pos.get("vehicle") or {}).get("id"))
    line = text(pos.get("routeName"))
    timestamp = pos.get("timestamp")
    return bool(vehicle) and line.upper() not in EXCLUDED and finite(timestamp) and now - 120_000 <= timestamp <= now + 30_000


def valid_location(value):
    return (isinstance(value, list) and len(value) >= 2 and finite(value[0]) and finite(value[1])
            and -180 <= value[0] <= 180 and -90 <= value[1] <= 90
            and not (value[0] == 0 and value[1] == 0))


def usable_delay(pos):
    delay = pos.get("delay")
    return finite(delay) and (delay != 0 or text(pos.get("headsign")) or bool(pos.get("upcomingStops")))


def prepare(positions, trip_ids, now):
    """Generate source-compatible mutations, without accessing any database.

    Each mutation is (table, mode, row). Modes specify required atomic behavior:
    insert_only, newer_hour, merge_trip. They MUST NOT be implemented with blind
    Firestore set: retries and overlapping scheduler invocations must be safe.
    """
    mutations = []
    today, hour = date_hour(now)
    for pos in positions:
        if not fresh(pos, now):
            continue
        vehicle = text((pos.get("vehicle") or {}).get("id"))
        line = text(pos.get("routeName"))
        observed = pos["timestamp"]
        obs_date, obs_hour = date_hour(observed)
        trip_id = trip_ids.get(vehicle) or None
        brigade = text(pos.get("brigade")) or None
        location = pos.get("location")
        delay = pos.get("delay")
        stops = pos.get("upcomingStops") if isinstance(pos.get("upcomingStops"), list) else []
        if valid_location(location):
            mutations.append(("vehicle_position_observations", "insert_only", {
                "vehicle_id": vehicle, "observed_ms": observed, "date_id": obs_date, "line": line,
                "latitude": location[1], "longitude": location[0], "trip_id": trip_id,
                "brigade": brigade, "delay_ms": delay if finite(delay) else None,
                "raw_json": json.dumps(pos, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
            }))
        if line and usable_delay(pos):
            delay_min = delay_minutes(delay)
            mutations.append(("hourly_observations", "newer_hour", {
                "date_id": obs_date, "hour": obs_hour, "line": line, "vehicle_id": vehicle,
                "delay_min": delay_min, "observed_ms": observed,
            }))
            first = stops[0] if stops else {}
            last = stops[-1] if stops else {}
            first_departure = first.get("scheduledDeparture")
            slot = math.floor(first_departure / 1_800_000) if first_departure else math.floor(now / 2_700_000)
            destination = text(pos.get("headsign")) or "—"
            trip_key = trip_id or f'{line or "X"}_{text(pos.get("headsign")) or "dest"}_{slot}'
            mutations.append(("trip_observations", "merge_trip", {
                "id": f"{today}|{vehicle}|{trip_key}", "date_id": today, "hour": hour,
                "line": line, "brigade": brigade or "—", "vehicle_id": vehicle,
                "destination": destination, "first_stop": first.get("name") or "—",
                "last_stop": last.get("name") or destination,
                "scheduled_start_ms": first_departure, "actual_start_ms": now,
                "scheduled_end_ms": last.get("scheduledDeparture"), "actual_end_ms": now,
                "first_delay_min": delay_min, "last_delay_min": delay_min, "max_delay_min": delay_min,
                "first_seen_ms": now, "last_seen_ms": now,
            }))
        if line and stops and isinstance(stops[0], dict):
            stop = stops[0]
            name = text(stop.get("name"))
            sequence = stop.get("sequence")
            scheduled = stop.get("scheduledDeparture")
            if scheduled is None:
                scheduled = stop.get("scheduledArrival")
            if (name and len(name) <= 200 and finite(sequence) and int(sequence) == sequence and sequence >= 0
                    and finite(scheduled) and scheduled > 0 and finite(delay) and abs(delay) <= 10_800_000
                    and abs(observed - (scheduled + delay)) <= 300_000):
                base = {"date_id": obs_date, "hour": obs_hour, "line": line, "vehicle_id": vehicle,
                        "destination": text(pos.get("headsign"))[:200], "stop_name": name,
                        "stop_sequence": sequence, "scheduled_ms": scheduled, "observed_ms": observed,
                        "delay_min": delay_minutes(delay)}
                mutations.append(("stop_observations", "insert_only", base))
                # Source's stop details accept (0, 0) if finite and in range.
                valid_detail = (isinstance(location, list) and len(location) >= 2 and finite(location[0])
                                and finite(location[1]) and -180 <= location[0] <= 180 and -90 <= location[1] <= 90)
                mutations.append(("stop_observation_details", "insert_only", {
                    "line": line, "vehicle_id": vehicle, "stop_name": name, "stop_sequence": sequence,
                    "scheduled_ms": scheduled, "date_id": obs_date, "trip_id": trip_id, "brigade": brigade,
                    "latitude": location[1] if valid_detail else None,
                    "longitude": location[0] if valid_detail else None,
                    "delay_ms": delay, "observed_ms": observed,
                }))
    return mutations


PRIMARY_KEYS = {
    "vehicle_position_observations": ("vehicle_id", "observed_ms"),
    "hourly_observations": ("date_id", "hour", "line", "vehicle_id"),
    "trip_observations": ("id",),
    "stop_observations": ("line", "vehicle_id", "stop_name", "stop_sequence", "scheduled_ms"),
    "stop_observation_details": ("line", "vehicle_id", "stop_name", "stop_sequence", "scheduled_ms"),
}


def normalize_key_number(value):
    # SQLite INTEGER affinity stores 4.0 as integer 4. Use the same identity
    # for equivalent integral numbers from the live JSON feed and snapshots.
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return int(value)
    return value


def document_id(table, row):
    import hashlib
    values = [normalize_key_number(row[key]) for key in PRIMARY_KEYS[table]]
    if any(value is None for value in values):
        raise ValueError("NULL primary key")
    encoded = json.dumps(values, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def resolve(existing, mode, row):
    """Return replacement, or None for a no-op. Used inside a transaction."""
    if mode not in {"insert_only", "newer_hour", "merge_trip"}:
        raise ValueError("Invalid mutation mode")
    if existing is None:
        return dict(row)
    if mode == "insert_only":
        return None
    if mode == "newer_hour":
        return dict(row) if row["observed_ms"] > existing["observed_ms"] else None
    # A delayed scheduler execution must not rewind a newer trip update.
    if row["last_seen_ms"] <= existing["last_seen_ms"]:
        return None
    result = dict(existing)
    for name in ("last_stop", "actual_end_ms", "last_delay_min", "last_seen_ms"):
        result[name] = row[name]
    if row["scheduled_end_ms"] is not None:
        result["scheduled_end_ms"] = row["scheduled_end_ms"]
    result["max_delay_min"] = max(existing["max_delay_min"], row["max_delay_min"])
    return result


def write_mutations(client, prefix, mutations):
    """Apply each mutation transactionally. Not yet wired to a scheduler.

    The caller must handle failures: previous transactions may have committed.
    Retrying the same batch is safe; this is not atomic across all records.
    """
    import re
    from google.cloud import firestore
    if not re.fullmatch(r"[a-z][a-z0-9_-]{0,39}", prefix):
        raise ValueError("Invalid collection prefix")

    @firestore.transactional
    def apply(transaction, reference, mode, row):
        snapshot = reference.get(transaction=transaction)
        replacement = resolve(snapshot.to_dict() if snapshot.exists else None, mode, row)
        if replacement is None:
            return False
        transaction.set(reference, replacement)
        return True

    # Preserve order for repeated mutations of the same document, while allowing
    # unrelated documents to commit concurrently within the scheduler window.
    from concurrent.futures import ThreadPoolExecutor
    grouped = {}
    for table, mode, row in mutations:
        key = (table, document_id(table, row))
        grouped.setdefault(key, []).append((mode, row))

    def apply_group(item):
        (table, key), entries = item
        reference = client.collection(f"{prefix}_{table}").document(key)
        return sum(int(apply(client.transaction(), reference, mode, row)) for mode, row in entries)

    with ThreadPoolExecutor(max_workers=4) as executor:
        return sum(executor.map(apply_group, grouped.items()))
