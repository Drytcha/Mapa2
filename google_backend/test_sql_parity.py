"""Compare prototype transformations with SQLite for representative fixtures."""
import random
import sqlite3
import unittest
from pathlib import Path
from history import trips, hours, stops, STOP_KEY

NOW = 1796468060000
ROOT = Path(__file__).resolve().parent.parent

class SQLiteStore:
    def __init__(self, db): self.db = db
    def history(self, table, start, end, line, vehicle, limit):
        sql = f'SELECT * FROM "{table}" WHERE date_id >= ? AND date_id <= ?'
        values = [start, end]
        if line: sql += ' AND line = ?'; values.append(line)
        if vehicle: sql += ' AND vehicle_id = ?'; values.append(vehicle)
        return (dict(row) for row in self.db.execute(sql + ' LIMIT ?', (*values, limit)))
    def stop_details(self, rows):
        details = self.db.execute('SELECT * FROM stop_observation_details').fetchall()
        return {tuple(r[k] for k in STOP_KEY): dict(r) for r in details}

class ParityTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.db.row_factory = sqlite3.Row
        self.db.executescript((ROOT / 'worker/schema.sql').read_text())
        rng = random.Random(124)
        for i in range(100):
            line = rng.choice(['8', 'S1', ' PRZ ', 'WY', 'ZJ'])
            date = rng.choice(['2026-12-05', '2026-12-04'])
            hour = rng.randrange(24)
            vehicle = str(i)
            seen = 1796400000000 + rng.randrange(1000)
            self.db.execute('INSERT INTO trip_observations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                            (str(i), date, hour, line, '02', vehicle, 'End', 'Start', 'End', None, seen,
                             None, seen, 1, 2, 3, seen, seen))
            self.db.execute('INSERT INTO hourly_observations VALUES (?,?,?,?,?,?)',
                            (date, hour, line, vehicle, 2, seen))
            self.db.execute('INSERT INTO stop_observations VALUES (?,?,?,?,?,?,?,?,?,?)',
                            (date, hour, line, vehicle, 'End', 'Test', 1, 12345+i, seen, 2))
            self.db.execute('INSERT INTO stop_observation_details VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
                            (line, vehicle, 'Test', 1, 12345+i, date, 'trip', '02', 50., 16., 120000, seen))
        self.store = SQLiteStore(self.db)
    def tearDown(self): self.db.close()
    def test_trip_sql_sort_pagination(self):
        result = trips({'days':'2', 'limit':'10', 'offset':'5'}, self.store, NOW)['records']
        sql = '''SELECT id FROM trip_observations WHERE date_id >= '2026-12-04' AND date_id <= '2026-12-05'
                 AND UPPER(TRIM(line)) NOT IN ('PRZ','WY','ZJ') ORDER BY first_seen_ms DESC, id DESC LIMIT 10 OFFSET 5'''
        self.assertEqual([r['id'] for r in result], [r['id'] for r in self.db.execute(sql)])
    def test_hours_sql_order(self):
        result = hours({'days':'2'}, self.store, NOW)['records']
        sql = '''SELECT vehicle_id FROM hourly_observations WHERE date_id >= '2026-12-04'
                 AND UPPER(TRIM(line)) NOT IN ('PRZ','WY','ZJ') ORDER BY date_id DESC, hour DESC, line, vehicle_id'''
        self.assertEqual([r['vehicleId'] for r in result], [r['vehicle_id'] for r in self.db.execute(sql)])
    def test_stop_join(self):
        result = stops({'line':'8'}, self.store, NOW)['records']
        sql = '''SELECT s.vehicle_id, d.trip_id FROM stop_observations s LEFT JOIN stop_observation_details d
                 ON s.line=d.line AND s.vehicle_id=d.vehicle_id AND s.stop_name=d.stop_name
                 AND s.stop_sequence=d.stop_sequence AND s.scheduled_ms=d.scheduled_ms AND s.observed_ms=d.observed_ms
                 WHERE s.line='8' ORDER BY s.date_id DESC, s.observed_ms DESC, s.line, s.vehicle_id,
                 s.stop_name, s.stop_sequence, s.scheduled_ms'''
        self.assertEqual([(r['vehicleId'],r['tripId']) for r in result],
                         [(r['vehicle_id'],r['trip_id']) for r in self.db.execute(sql)])

if __name__ == '__main__': unittest.main()
