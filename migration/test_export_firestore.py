import importlib.util
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import import_firestore as imp
import export_firestore as exp

class Snapshot:
    def __init__(self, doc_id, data): self.id, self.data = doc_id, data
    def to_dict(self): return self.data

class Client:
    def __init__(self, docs): self.docs = docs
    def collection(self, name):
        class Collection:
            def stream(inner): return iter(self.docs.get(name, []))
        return Collection()

class ExportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "backup.sqlite"
        self.row = {"vehicle_id":"9", "observed_ms":123, "date_id":"2026-12-05", "line":"PRZ",
                    "latitude":50.0, "longitude":16.0, "trip_id":None, "brigade":"02", "delay_ms":0,
                    "raw_json":'{"x":1}'}
        self.id = imp.document(self.row, imp.expected_schema()["vehicle_position_observations"]["pk"])[0]
        self.docs = {"stage_vehicle_position_observations":[Snapshot(self.id, self.row)]}
    def tearDown(self): self.tmp.cleanup()
    def test_export_and_roundtrip_inventory(self):
        counts = exp.export(self.path, "project", "stage", lambda **kw: Client(self.docs))
        self.assertEqual(counts["vehicle_position_observations"], 1)
        self.assertEqual(imp.run(self.path), counts)
        verification = imp.run(self.path, "project", "stage", verify=True,
                               client_factory=lambda **kw: Client(self.docs))
        self.assertEqual(verification["vehicle_position_observations"]["matched"], 1)
        self.assertEqual(verification["vehicle_position_observations"]["different"], 0)
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute("select line, raw_json from vehicle_position_observations").fetchone(),
                             ("PRZ", '{"x":1}'))
        with self.assertRaises(FileExistsError): exp.export(self.path, "project", "stage", lambda **kw: Client(self.docs))
    def test_numeric_fingerprint_does_not_hide_real_differences(self):
        self.assertEqual(imp.fingerprint({"x": 0}), imp.fingerprint({"x": 0.0}))
        self.assertNotEqual(imp.fingerprint({"x": 0}), imp.fingerprint({"x": False}))
        self.assertNotEqual(imp.fingerprint({"x": 0}), imp.fingerprint({"x": 0.1}))
        self.assertNotEqual(imp.fingerprint({"x": 9007199254740993}), imp.fingerprint({"x": 9007199254740992.0}))
        self.assertNotEqual(imp.fingerprint({"x": "0"}), imp.fingerprint({"x": 0}))

    def test_mismatched_key_removes_incomplete_backup(self):
        self.docs["stage_vehicle_position_observations"] = [Snapshot("incorrect", self.row)]
        with self.assertRaises(ValueError): exp.export(self.path, "project", "stage", lambda **kw: Client(self.docs))
        self.assertFalse(self.path.exists())

if __name__ == "__main__": unittest.main()
