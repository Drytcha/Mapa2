import unittest
from paged_history import page, SORTS
from positions import BadRequest

class Store:
    def __init__(self, data): self.data = data; self.calls = []
    def ordered_day(self, table, day, line, vehicle, after, limit):
        self.calls.append(limit)
        rows = [r for r in self.data.get(table, []) if r['date_id'] == day and
                (not line or r['line'] == line) and (not vehicle or r['vehicle_id'] == vehicle)]
        for field, direction in reversed(SORTS[table]):
            rows.sort(key=lambda r:r[field], reverse=direction == 'DESCENDING')
        if after:
            keys = [tuple(row[field] for field, _ in SORTS[table]) for row in rows]
            index = keys.index(tuple(after[field] for field, _ in SORTS[table]))
            rows = rows[index + 1:]
        return rows[:limit]

class PaginationTest(unittest.TestCase):
    def test_multiple_days_exclusions_cursor_and_no_repeated_scan(self):
        rows = [{"date_id":"2026-12-05", "line":"PRZ" if i == 3 else "8", "id":str(i), "first_seen_ms":i}
                for i in range(10)] + [{"date_id":"2026-12-04", "line":"S1", "id":"previous", "first_seen_ms":0}]
        store = Store({"trip_observations":rows})
        result, cursor = [], None
        for _ in range(10):
            params = {"cursor":cursor} if cursor else {}
            found, cursor = page(store, 'trip_observations', '2026-12-04', '2026-12-05', params, limit=3)
            result.extend(x['id'] for x in found)
            if cursor is None: break
        self.assertEqual(result, ['9','8','7','6','5','4','2','1','0','previous'])
        self.assertTrue(all(1 <= n <= 3 for n in store.calls))

    def test_cursor_cannot_be_reused_for_another_query(self):
        store = Store({'trip_observations':[{'date_id':'2026-12-05','line':'8','id':'x','first_seen_ms':1}]})
        _, cursor = page(store, 'trip_observations', '2026-12-05','2026-12-05',{}, limit=1)
        with self.assertRaises(BadRequest):
            page(store, 'trip_observations', '2026-12-04','2026-12-05',{'cursor':cursor},limit=1)
        with self.assertRaises(BadRequest):
            page(store, 'trip_observations', '2026-12-05','2026-12-05',{'cursor':'not-a-cursor'},limit=1)

    def test_offset_bounded(self):
        with self.assertRaises(BadRequest):
            page(Store({}), 'trip_observations', '2026-12-05','2026-12-05',{'offset':'10001'})

if __name__ == '__main__': unittest.main()
