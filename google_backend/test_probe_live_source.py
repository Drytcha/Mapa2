import unittest
from unittest.mock import patch
import probe_live_source

class ProbeTest(unittest.TestCase):
    @patch("probe_live_source.fetch_trip_ids", return_value={})
    @patch("probe_live_source.fetch_positions", return_value=[])
    def test_empty(self, positions, trips):
        probe_live_source.main()
        positions.assert_called_once()
        trips.assert_called_once()

if __name__ == "__main__": unittest.main()
