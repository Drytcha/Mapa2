import sqlite3
import tempfile
import unittest
from pathlib import Path
import restore_d1_dump as restore

class RestoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.sql = self.root / 'snapshot.sql'
        self.output = self.root / 'snapshot.sqlite'
        source = sqlite3.connect(':memory:')
        source.executescript((Path(__file__).resolve().parent.parent / 'worker/schema.sql').read_text())
        source.execute('INSERT INTO vehicle_position_observations VALUES (?,?,?,?,?,?,?,?,?,?)',
                       ('9', 123, '2026-12-05', 'PRZ', 50., 16., None, '02', None, '{}'))
        self.sql.write_text('\n'.join(source.iterdump()))
        source.close()
    def tearDown(self): self.tmp.cleanup()
    def test_restore_and_dont_overwrite(self):
        counts = restore.restore(self.sql, self.output)
        self.assertEqual(counts['vehicle_position_observations'], 1)
        with sqlite3.connect(self.output) as db:
            self.assertEqual(db.execute('SELECT line FROM vehicle_position_observations').fetchone()[0], 'PRZ')
        with self.assertRaises(FileExistsError): restore.restore(self.sql, self.output)
    def test_reject_attach_and_delete_incomplete_output(self):
        self.sql.write_text("ATTACH DATABASE ':memory:' AS other;")
        with self.assertRaises(sqlite3.DatabaseError): restore.restore(self.sql, self.output)
        self.assertFalse(self.output.exists())
    def test_export_with_sqlite_sequence(self):
        original = self.sql.read_text()
        self.sql.write_text("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT);\n" +
                            "DELETE FROM sqlite_sequence;\n" + original)
        self.assertEqual(restore.restore(self.sql, self.output)['vehicle_position_observations'], 1)

    def test_reject_trigger(self):
        self.sql.write_text('CREATE TABLE t (x); CREATE TRIGGER t2 AFTER INSERT ON t BEGIN SELECT 1; END;')
        with self.assertRaises(sqlite3.DatabaseError): restore.restore(self.sql, self.output)
        self.assertFalse(self.output.exists())

if __name__ == '__main__': unittest.main()
