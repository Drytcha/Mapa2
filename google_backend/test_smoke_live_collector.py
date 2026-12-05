import unittest
from unittest.mock import patch
import smoke_live_collector as smoke

class CollectorProbeTest(unittest.TestCase):
    @patch("smoke_live_collector.time.time", return_value=1800000000)
    def test_empty_feed_rejected_before_database_access(self, clock):
        with self.assertRaisesRegex(RuntimeError, "No fresh"):
            smoke.smoke(None, source=lambda: [], trip_source=lambda: {})

    @patch("smoke_live_collector.time.time", return_value=1800000000)
    def test_fresh_without_location_rejected(self, clock):
        pos = {"timestamp": 1800000000000, "vehicle": {"id": "1"}, "routeName": "8"}
        with self.assertRaisesRegex(RuntimeError, "No usable"):
            smoke.smoke(None, source=lambda: [pos], trip_source=lambda: {})

if __name__ == "__main__": unittest.main()
