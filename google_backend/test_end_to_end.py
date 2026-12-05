"""Exercise HTTP -> collector -> Firestore client interface -> HTTP in memory.

This is not a replacement for a real Firestore emulator/integration test.
"""
import os
import unittest
from unittest.mock import patch
from google.cloud import firestore
from app import create_app

NOW = 1796468060000

class Snapshot:
    def __init__(self, reference, data):
        self.reference, self.id, self.data = reference, reference.id, data
        self.exists = data is not None
    def to_dict(self): return dict(self.data) if self.data is not None else None

class Reference:
    def __init__(self, store, collection, doc_id):
        self.store, self.collection, self.id = store, collection, doc_id
    def get(self, transaction=None):
        return Snapshot(self, self.store.get((self.collection, self.id)))
    def delete(self):
        self.store.pop((self.collection, self.id), None)

class Query:
    def __init__(self, store, name):
        self.store, self.name, self.filters, self.sort, self.cap, self.cursor = store, name, [], [], None, None
    def document(self, doc_id): return Reference(self.store, self.name, doc_id)
    def where(self, *, filter):
        self.filters.append(filter)
        return self
    def order_by(self, name, direction=None): self.sort.append((name, direction)); return self
    def start_after(self, cursor): self.cursor = cursor; return self
    def limit(self, value): self.cap = value; return self
    def stream(self):
        rows = [Snapshot(Reference(self.store, coll, doc), data)
                for (coll, doc), data in self.store.items() if coll == self.name]
        def matches(snapshot):
            data = snapshot.to_dict()
            for f in self.filters:
                val = data[f.field_path]
                if f.op_string == "==" and val != f.value: return False
                if f.op_string == ">=" and val < f.value: return False
                if f.op_string == "<=" and val > f.value: return False
            return True
        rows = list(filter(matches, rows))
        for field, direction in reversed(self.sort):
            rows.sort(key=lambda x: x.data[field], reverse=direction == "DESCENDING")
        if self.cursor:
            key = tuple(self.cursor[field] for field, _ in self.sort)
            keys = [tuple(row.data[field] for field, _ in self.sort) for row in rows]
            rows = rows[keys.index(key) + 1:]
        return iter(rows[:self.cap])

class Transaction:
    def set(self, reference, data): reference.store[(reference.collection, reference.id)] = dict(data)
    def delete(self, reference): reference.store.pop((reference.collection, reference.id), None)

class MemoryFirestore:
    def __init__(self): self.data = {}
    def collection(self, name): return Query(self.data, name)
    def transaction(self): return Transaction()
    def get_all(self, refs): return [ref.get() for ref in refs]

class EndToEndTest(unittest.TestCase):
    def test_collect_retry_and_history_read(self):
        client = MemoryFirestore()
        payload = [{"vehicle":{"id":"9"}, "routeName":"8", "brigade":"02", "timestamp":NOW,
                    "location":[16.27,50.81], "delay":60_000, "headsign":"Solicka",
                    "upcomingStops":[{"name":"Test", "sequence":1, "scheduledDeparture":NOW-60_000}]}]
        env = {"HISTORY_PREFIX":"stage", "COLLECTOR_ENABLED":"true", "SCHEDULER_AUDIENCE":"https://x",
               "SCHEDULER_SERVICE_ACCOUNT":"s@example.iam.gserviceaccount.com"}
        with patch.dict(os.environ, env), patch.object(firestore, "transactional", lambda f: f):
            app = create_app(client=client, clock=lambda: NOW, source=(lambda:payload, lambda:{"9":"trip"}),
                token_verifier=lambda token, audience: {"email":"s@example.iam.gserviceaccount.com", "email_verified":True})
            http = app.test_client()
            headers = {"Authorization":"Bearer token"}
            first = http.post("/internal/collect", headers=headers)
            self.assertEqual(first.status_code, 200)
            self.assertEqual(first.json["written"], 5)
            second = http.post("/internal/collect", headers=headers)
            self.assertEqual(second.json["written"], 0)
            self.assertEqual(len(client.data), 5)  # lease is released after each run
            positions = http.get("/api/history/positions?vehicle=9&date=2026-12-05")
            self.assertEqual(positions.status_code, 200)
            self.assertEqual(positions.json["records"][0]["tripId"], "trip")
            trips = http.get("/api/history/trips?days=1")
            self.assertEqual(trips.json["records"][0]["vehicleId"], "9")
            hours = http.get("/api/history/hours?days=1")
            self.assertEqual(hours.json["records"][0]["delayMin"], 1)
            stops = http.get("/api/history/stops?vehicle=9")
            self.assertEqual(stops.json["records"][0]["tripId"], "trip")

if __name__ == "__main__": unittest.main()
