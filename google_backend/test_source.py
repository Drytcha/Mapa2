import unittest
from google.transit import gtfs_realtime_pb2
from source import parse_trip_ids, fetch_positions

class SourceTest(unittest.TestCase):
    def test_trip_updates_and_vehicle_priority(self):
        feed = gtfs_realtime_pb2.FeedMessage()
        feed.header.gtfs_realtime_version = "2.0"
        update = feed.entity.add(); update.id = "u"
        update.trip_update.trip.trip_id = "old"
        update.trip_update.vehicle.id = "bus:9"
        vehicle = feed.entity.add(); vehicle.id = "v"
        vehicle.vehicle.trip.trip_id = "new"
        vehicle.vehicle.vehicle.label = "9"
        self.assertEqual(parse_trip_ids(feed.SerializeToString()), {"9":"new"})

    def test_invalid_positions_rejected(self):
        class Response:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def raise_for_status(self): pass
            def iter_content(self, chunk_size): return iter([b'{"positions":{}}'])
        class Session:
            def get(self, *args, **kwargs): return Response()
        with self.assertRaises(ValueError): fetch_positions(Session())

if __name__ == "__main__": unittest.main()
