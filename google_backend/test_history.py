import unittest
from datetime import datetime, timezone
from history import trips, hours, stops, STOP_KEY, FirestoreHistoryStore
from positions import BadRequest

NOW = int(datetime(2026, 12, 5, 11, tzinfo=timezone.utc).timestamp() * 1000)

class Store:
    def __init__(self, tables): self.tables = tables
    def history(self, table, start, end, line, vehicle, limit):
        rows = (r for r in self.tables.get(table, []) if start <= r["date_id"] <= end
                and (not line or r["line"] == line) and (not vehicle or r["vehicle_id"] == vehicle))
        return iter(list(rows)[:limit])
    def stop_details(self, rows):
        return {tuple(r[k] for k in STOP_KEY): r for r in self.tables.get("stop_observation_details", [])}


def trip(identifier, line, timestamp):
    return {"id": identifier, "date_id": "2026-12-05", "hour": 11, "line": line, "brigade": "02",
            "vehicle_id": "9", "destination": "", "first_stop": "", "last_stop": "",
            "scheduled_start_ms": None, "actual_start_ms": None, "scheduled_end_ms": None,
            "actual_end_ms": None, "first_delay_min": 1, "last_delay_min": 1, "max_delay_min": 1,
            "first_seen_ms": timestamp, "last_seen_ms": timestamp}


def stop(line, observed):
    return {"date_id": "2026-12-05", "hour": 11, "line": line, "vehicle_id": "9",
            "destination": "Solicka", "stop_name": "Test", "stop_sequence": 3,
            "scheduled_ms": 100, "observed_ms": observed, "delay_min": 1}


class HistoryTest(unittest.TestCase):
    def test_trip_order_filters_and_pagination(self):
        store = Store({"trip_observations": [trip("a", "S1", 3), trip("b", " PRZ ", 5), trip("c", "8", 3)]})
        result = trips({"days": "1", "limit": "1", "offset": "1"}, store, NOW)
        self.assertEqual(result["records"][0]["id"], "a")
        self.assertEqual(result["records"][0]["line"], "S1")

    def test_hours_order(self):
        def r(line, hour):
            return {"date_id":"2026-12-05", "hour":hour, "line":line, "vehicle_id":"9", "delay_min":1, "observed_ms":1}
        store = Store({"hourly_observations": [r("S2", 9), r("WY", 12), r("8", 11)]})
        self.assertEqual([r["line"] for r in hours({}, store, NOW)["records"]], ["8", "S2"])

    def test_stop_join_requires_matching_observed_timestamp(self):
        record = stop("8", 1000)
        detail = {**record, "observed_ms": 999, "trip_id":"x", "brigade":"8/02", "latitude":1,
                  "longitude":2, "delay_ms":3}
        store = Store({"stop_observations": [record], "stop_observation_details": [detail]})
        result = stops({"vehicle":"9"}, store, NOW)
        self.assertIsNone(result["records"][0]["tripId"])
        detail["observed_ms"] = 1000
        self.assertEqual(stops({"vehicle":"9"}, store, NOW)["records"][0]["tripId"], "x")
        with self.assertRaises(BadRequest): stops({}, store, NOW)

    def test_firestore_details_use_importer_document_id_and_observed_time(self):
        import hashlib, json
        sample = stop("8", 1000)
        detail = {**sample, "trip_id": "x", "brigade": "8/02", "latitude": 1,
                  "longitude": 2, "delay_ms": 3}
        expected = hashlib.sha256(json.dumps([sample[k] for k in STOP_KEY[:-1]],
            ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()).hexdigest()
        class Snapshot:
            exists = True
            def to_dict(self): return detail
        class Collection:
            def document(self, key):
                self_key.append(key)
                return key
        class Client:
            def collection(self, name):
                self.assert_name = name
                return Collection()
            def get_all(self, refs):
                self.requested = refs
                return [Snapshot()]
        self_key = []
        client = Client()
        store = FirestoreHistoryStore(client, "staging1")
        result = store.stop_details([sample])
        self.assertEqual(self_key, [expected])
        self.assertEqual(client.assert_name, "staging1_stop_observation_details")
        self.assertEqual(result[tuple(sample[k] for k in STOP_KEY)]["trip_id"], "x")

    def test_invalid_date(self):
        with self.assertRaises(BadRequest):
            trips({"from":"2026-02-30"}, Store({}), NOW)

if __name__ == "__main__": unittest.main()
