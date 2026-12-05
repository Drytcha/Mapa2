import importlib.util
import sqlite3
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("migrate", HERE / "import_firestore.py")
migrate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migrate)


class FakeBatch:
    def __init__(self, client):
        self.client = client
        self.items = []

    def set(self, ref, data):
        self.items.append((ref, data))

    def commit(self):
        self.client.commits += 1
        self.client.documents.update(self.items)


class FakeClient:
    def __init__(self, project):
        self.project = project
        self.documents = {}
        self.commits = 0

    def collection(self, name):
        class Collection:
            def document(self, doc_id):
                return name + "/" + doc_id
            def stream(self):
                class Snapshot:
                    def __init__(self, doc_id, data):
                        self.id, self.data = doc_id, data
                    def to_dict(self):
                        return self.data
                return [Snapshot(key[len(name) + 1:], data)
                        for key, data in client.documents.items() if key.startswith(name + "/")]
        client = self
        return Collection()

    def batch(self):
        return FakeBatch(self)


class MigrationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "history.db"
        with sqlite3.connect(self.path) as db:
            db.executescript((migrate.ROOT / "worker/schema.sql").read_text())
            db.execute("INSERT INTO vehicle_position_observations VALUES (?,?,?,?,?,?,?,?,?,?)",
                       ("352", 123, "2026-12-05", "PRZ", 50.0, 16.0, None, None, None, '{"x":1}'))

    def tearDown(self):
        self.temp.cleanup()

    def test_dry_run_and_idempotent_staging(self):
        counts = migrate.run(self.path)
        self.assertEqual(counts["vehicle_position_observations"], 1)
        client = FakeClient("example")
        factory = lambda **kwargs: client
        for _ in range(2):
            self.assertEqual(migrate.run(self.path, "example", "staging1", True, factory), counts)
        self.assertEqual(len(client.documents), 1)
        data = next(iter(client.documents.values()))
        self.assertEqual(data["line"], "PRZ")  # Historical data is never filtered on import.
        self.assertIsNone(data["trip_id"])
        self.assertEqual(data["raw_json"], '{"x":1}')

    def test_verification_detects_changed_missing_and_extra(self):
        client = FakeClient("example")
        factory = lambda **kwargs: client
        migrate.run(self.path, "example", "staging1", True, factory)
        result = migrate.run(self.path, "example", "staging1", client_factory=factory, verify=True)
        self.assertEqual(result["vehicle_position_observations"]["matched"], 1)
        key = next(iter(client.documents))
        client.documents[key] = {**client.documents[key], "line": "8"}
        client.documents["staging1_hourly_observations/extra"] = {"x": 1}
        result = migrate.run(self.path, "example", "staging1", client_factory=factory, verify=True)
        self.assertEqual(result["vehicle_position_observations"]["different"], 1)
        self.assertEqual(result["hourly_observations"]["extra"], 1)
        del client.documents[key]
        result = migrate.run(self.path, "example", "staging1", client_factory=factory, verify=True)
        self.assertEqual(result["vehicle_position_observations"]["missing"], 1)

    def test_mismatched_trip_date_stops_before_writes(self):
        with sqlite3.connect(self.path) as db:
            db.execute("INSERT INTO trip_observations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                ("x", "2026-12-05", 1, "8", "02", "9", "end", "start", "end",
                 None, None, None, None, 0, 0, 0, 1, 1))
        client = FakeClient("example")
        with self.assertRaisesRegex(ValueError, "date_id"):
            migrate.run(self.path, "example", "staging1", True, lambda **kwargs: client)
        self.assertEqual(client.commits, 0)

    def test_missing_table_fails_before_write(self):
        with sqlite3.connect(self.path) as db:
            db.execute("DROP TABLE stop_observations")
        client = FakeClient("example")
        with self.assertRaises(ValueError):
            migrate.run(self.path, "example", "staging1", True, lambda **kwargs: client)
        self.assertEqual(client.commits, 0)

    def test_oversize_fails_before_write(self):
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE vehicle_position_observations SET raw_json = ?", ("x" * 700_001,))
        client = FakeClient("example")
        with self.assertRaises(ValueError):
            migrate.run(self.path, "example", "staging1", True, lambda **kwargs: client)
        self.assertEqual(client.commits, 0)

    def test_key_unambiguous_and_required(self):
        a = migrate.document({"a": "x|y", "b": "z"}, ["a", "b"])[0]
        b = migrate.document({"a": "x", "b": "y|z"}, ["a", "b"])[0]
        self.assertNotEqual(a, b)
        with self.assertRaises(ValueError):
            migrate.document({"a": None}, ["a"])

    def test_invalid_prefix_or_missing_project_does_not_connect(self):
        for project, prefix in [(None, "staging"), ("project", "../bad")]:
            with self.assertRaises(ValueError):
                migrate.run(self.path, project, prefix, True)


if __name__ == "__main__":
    unittest.main()
