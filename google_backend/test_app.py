import os
import unittest
from unittest.mock import patch
from app import create_app

NOW = 1796468060000

class AppTest(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, {"HISTORY_PREFIX": "test1", "COLLECTOR_ENABLED": "true",
            "SCHEDULER_SERVICE_ACCOUNT": "scheduler@example.iam.gserviceaccount.com",
            "SCHEDULER_AUDIENCE": "https://example.run.app"}, clear=False)
        self.env.start()
        self.calls = []
        self.payload = []
        self.app = create_app(client=object(), clock=lambda: NOW,
            token_verifier=lambda token, audience: {"email": "scheduler@example.iam.gserviceaccount.com", "email_verified": token == "valid"},
            source=(lambda: self.payload, lambda: {}),
            lease_acquire=lambda client, prefix: ("ref", "owner"),
            lease_release=lambda client, ref, owner: self.calls.append("release"),
            collection_writer=lambda client, prefix, values: self.calls.append(values) or len(values))
        self.client = self.app.test_client()

    def tearDown(self): self.env.stop()

    def test_private_and_disabled(self):
        self.assertEqual(self.client.post("/internal/collect").status_code, 401)
        self.assertEqual(self.client.post("/internal/collect", headers={"Authorization":"Bearer wrong"}).status_code, 401)
        with patch.dict(os.environ, {"COLLECTOR_ENABLED":"false"}):
            self.assertEqual(self.client.post("/internal/collect", headers={"Authorization":"Bearer valid"}).status_code, 503)
        self.assertEqual(self.calls, [])

    def test_scheduler_probe_disabled_by_default_and_requires_oidc(self):
        with patch.dict(os.environ, {"SCHEDULER_PROBE_ENABLED": "false"}):
            self.assertEqual(self.client.post("/internal/scheduler-check").status_code, 404)
        with patch.dict(os.environ, {"SCHEDULER_PROBE_ENABLED": "true"}):
            self.assertEqual(self.client.post("/internal/scheduler-check").status_code, 401)
            self.assertEqual(self.client.post("/internal/scheduler-check", headers={"Authorization":"Bearer wrong"}).status_code, 401)
            self.assertEqual(self.client.post("/internal/scheduler-check", headers={"Authorization":"Bearer valid"}).status_code, 200)
        self.assertEqual(self.calls, [])

    def test_empty_feed_no_database_or_lease(self):
        result = self.client.post("/internal/collect", headers={"Authorization":"Bearer valid"})
        self.assertEqual(result.json["mutations"], 0)
        self.assertEqual(self.calls, [])

    def test_collect_fresh_and_release(self):
        self.payload.append({"vehicle":{"id":"9"}, "routeName":"8", "timestamp":NOW,
                             "location":[16.27,50.81], "delay":0, "upcomingStops":[]})
        result = self.client.post("/internal/collect", headers={"Authorization":"Bearer valid"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json["written"], 1)
        self.assertEqual(self.calls[-1], "release")

    def test_writer_failure_returns_503_and_releases(self):
        def fail(*args):
            raise RuntimeError("db failed")
        app = create_app(client=object(), clock=lambda: NOW,
            token_verifier=lambda token, aud: {"email": "scheduler@example.iam.gserviceaccount.com", "email_verified": True},
            source=(lambda: [{"vehicle":{"id":"9"}, "routeName":"8", "timestamp":NOW,
                              "location":[16.27,50.81], "delay":0}], lambda: {}),
            lease_acquire=lambda client, prefix: ("ref", "owner"),
            lease_release=lambda client, ref, owner: self.calls.append("release"), collection_writer=fail)
        result = app.test_client().post("/internal/collect", headers={"Authorization":"Bearer valid"})
        self.assertEqual(result.status_code, 503)
        self.assertEqual(self.calls, ["release"])

    def test_options_cors_and_unknown(self):
        result = self.client.options("/api/history/positions")
        self.assertEqual(result.status_code, 204)
        self.assertEqual(result.headers["Access-Control-Allow-Origin"], "*")
        self.assertIn("X-API-Key", result.headers["Access-Control-Allow-Headers"])
        self.assertEqual(self.client.get("/api/history/unknown").status_code, 404)

    def test_health_does_not_claim_automatic_retention(self):
        class Query:
            def limit(self, _): return self
            def stream(self): return iter(())
        class Client:
            def collection(self, _): return Query()
        result = create_app(client=Client()).test_client().get("/api/history/health")
        self.assertEqual(result.status_code, 200)
        self.assertIsNone(result.json["retentionDays"])
        self.assertFalse(result.json["automaticDeletionEnabled"])
        self.assertEqual(result.json["queryWindowDays"], 90)

    def test_missing_config_fails_closed(self):
        with patch.dict(os.environ, {"HISTORY_PREFIX":""}):
            with self.assertRaises(RuntimeError): create_app(client=object())

if __name__ == "__main__": unittest.main()
