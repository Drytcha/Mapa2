import unittest
from collector import prepare, delay_minutes, resolve, document_id

NOW = 1796468060000

def sample(**changes):
    pos = {"vehicle": {"id": "9"}, "routeName": "8", "brigade": "02",
           "timestamp": NOW, "location": [16.27, 50.81], "delay": 0,
           "headsign": None, "upcomingStops": []}
    return {**pos, **changes}

class CollectorTest(unittest.TestCase):
    def test_no_fresh_vehicles_no_writes(self):
        self.assertEqual(prepare([], {}, NOW), [])
        self.assertEqual(prepare([sample(timestamp=NOW - 120_001), sample(routeName=" PRZ "),
                                  sample(routeName="WY"), sample(routeName="zj")], {}, NOW), [])

    def test_unknown_zero_only_position(self):
        result = prepare([sample()], {}, NOW)
        self.assertEqual([(table, mode) for table, mode, _ in result],
                         [("vehicle_position_observations", "insert_only")])
        self.assertIsNone(result[0][2]["trip_id"])

    def test_complete_sample_and_trip_identity(self):
        stop = {"sequence": 4, "name": " Test ", "scheduledDeparture": NOW - 60_000}
        pos = sample(routeName="S1", delay=60_000, headsign="Solicka", upcomingStops=[stop])
        result = prepare([pos], {"9": "trip-123"}, NOW)
        self.assertEqual([r[0] for r in result], ["vehicle_position_observations", "hourly_observations",
                         "trip_observations", "stop_observations", "stop_observation_details"])
        trip = result[2][2]
        self.assertEqual(trip["id"], "2026-12-05|9|trip-123")
        self.assertEqual(trip["first_delay_min"], 1)
        self.assertEqual(result[3][2]["stop_name"], "Test")

    def test_empty_line_position_recorded_and_zero_coords_not_recorded(self):
        result = prepare([sample(routeName=""), sample(location=[0, 0])], {}, NOW)
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0][2]["line"], "")

    def test_conflict_resolution_and_duplicate(self):
        trip = next(row for table, _, row in prepare([sample(delay=60_000)], {}, NOW)
                    if table == "trip_observations")
        self.assertIsNone(resolve(trip, "merge_trip", trip))
        new = {**trip, "last_seen_ms": NOW + 1000, "last_delay_min": -1, "max_delay_min": -1,
               "last_stop": "Next", "scheduled_end_ms": None}
        original = {**trip, "scheduled_end_ms": 123}
        updated = resolve(original, "merge_trip", new)
        self.assertEqual(updated["scheduled_end_ms"], 123)
        self.assertEqual(updated["first_seen_ms"], trip["first_seen_ms"])
        self.assertEqual(updated["max_delay_min"], 1)
        self.assertEqual(updated["last_stop"], "Next")
        self.assertIsNone(resolve(updated, "merge_trip", trip))
        self.assertIsNone(resolve({"observed_ms": 10}, "newer_hour", {"observed_ms": 10}))
        self.assertEqual(resolve({"observed_ms": 10}, "newer_hour", {"observed_ms": 11})["observed_ms"], 11)
        self.assertIsNone(resolve({}, "insert_only", {}))

    def test_key_matches_importer(self):
        import importlib.util
        from pathlib import Path
        path = Path(__file__).resolve().parent.parent / "migration/import_firestore.py"
        spec = importlib.util.spec_from_file_location("importer", path)
        importer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(importer)
        for table, _, row in prepare([sample(delay=60_000)], {}, NOW):
            self.assertEqual(document_id(table, row), importer.document(row, importer.expected_schema()[table]["pk"])[0])

    def test_js_round_negative(self):
        self.assertEqual(delay_minutes(-30_000), 0)
        self.assertEqual(delay_minutes(-31_000), -1)

if __name__ == "__main__": unittest.main()
