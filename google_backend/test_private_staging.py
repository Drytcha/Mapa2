import unittest
from deploy_private_staging import names, deploy
from unittest.mock import patch
from smoke_private_run import check

class Response:
    def __init__(self, code, body=None): self.status_code, self.body = code, body or {}
    def raise_for_status(self):
        if self.status_code >= 400: raise ValueError("HTTP error")
    def json(self): return self.body

class PrivateTest(unittest.TestCase):
    def test_names_are_isolated(self):
        self.assertEqual(names('smoke12345678'), ('m2stage-12345678', 'm2stage-12345678'))
        with self.assertRaises(ValueError): names('production')
    def test_deploy_uses_private_readonly_config(self):
        calls = []
        def fake_run(args, *, capture=False):
            calls.append(args)
            if args[1:4] == ["run", "services", "list"]: return "[]"
            if args[1:3] == ["auth", "list"]: return "owner@example.com"
            if args[1:4] == ["run", "services", "describe"]: return "https://stage.example.run.app"
        with patch("deploy_private_staging.run", side_effect=fake_run):
            self.assertEqual(deploy("test-project", "smoke12345678"), "https://stage.example.run.app")
        command = next(c for c in calls if c[1:3] == ["run", "deploy"])
        self.assertIn("--no-allow-unauthenticated", command)
        self.assertIn("HISTORY_PREFIX=smoke12345678,COLLECTOR_ENABLED=false", command)
        self.assertTrue(any("roles/datastore.viewer" in c for c in calls))
        self.assertFalse(any("roles/datastore.user" in c for c in calls))
        self.assertFalse(any("scheduler" in c for c in calls))

    def test_rejects_public_service(self):
        with self.assertRaisesRegex(RuntimeError, 'Private'):
            check('https://example.test', get=lambda *a, **kw: Response(200), token_getter=lambda: 'secret')
    def test_passes_authenticated_service(self):
        calls = []
        def get(url, **kwargs):
            calls.append((url, kwargs))
            if not kwargs.get('headers'): return Response(403)
            return Response(200, {'ok': True, 'dbConfigured': True})
        check('https://example.test', get=get, token_getter=lambda: 'secret')
        self.assertEqual(len(calls), 3)
        self.assertNotIn('secret', calls[0][0])

if __name__ == '__main__': unittest.main()
