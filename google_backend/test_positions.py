import unittest
from datetime import datetime, timezone
from positions import BadRequest, LIMIT, positions

NOW = int(datetime(2026, 12, 5, 11, tzinfo=timezone.utc).timestamp() * 1000)


def row(n, line="8"):
    return {"vehicle_id": "9", "observed_ms": NOW - 1000 + n, "date_id": "2026-12-05",
            "line": line, "latitude": 50.8, "longitude": 16.3, "trip_id": None,
            "brigade": "02", "delay_ms": 0, "raw_json": '{"delay":0}'}


class Store:
    def __init__(self, rows):
        self.rows = rows
    def positions(self, vehicle, date_id, from_ms):
        return (r for r in self.rows if r["vehicle_id"] == vehicle and r["date_id"] == date_id
                and r["observed_ms"] >= from_ms)


class PositionsTest(unittest.TestCase):
    def test_excludes_technical_before_offset_and_keeps_s1(self):
        store = Store([row(1, " PRZ "), row(2, "S1"), row(3, "WY"), row(4), row(5, "zj")])
        result = positions({"vehicle": "9", "date": "2026-12-05", "offset": "1"}, store, NOW)
        self.assertEqual([r["line"] for r in result["records"]], ["8"])
        self.assertEqual(result["records"][0]["rawJson"], '{"delay":0}')

    def test_compact_from_ms_and_limit(self):
        store = Store([row(i) for i in range(2100)])
        params = {"vehicle": "9", "date": "2026-12-05", "fromMs": str(NOW - 999), "compact": "1"}
        result = positions(params, store, NOW)
        self.assertEqual(len(result["records"]), LIMIT)
        self.assertNotIn("rawJson", result["records"][0])
        self.assertEqual(result["records"][0]["observedMs"], NOW - 999)

    def test_invalid_inputs(self):
        for params in [{"vehicle": "9", "date": "2026-02-30"},
                       {"vehicle": "", "date": "2026-12-05"},
                       {"vehicle": "9", "date": "2026-12-05", "offset": "9999999"},
                       {"vehicle": "9", "date": "2026-12-05", "fromMs": "nan"},
                       {"vehicle": "9", "date": "2026-01-01"}]:
            with self.assertRaises(BadRequest):
                positions(params, Store([]), NOW)


if __name__ == "__main__":
    unittest.main()
