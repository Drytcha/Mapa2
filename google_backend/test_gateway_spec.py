import unittest
from gateway_spec import ENDPOINTS, generate

class GatewaySpecTest(unittest.TestCase):
    def test_only_history_gets_have_key_and_quota(self):
        spec = generate('https://staging-example.run.app')
        self.assertEqual(set(spec['paths']), {f'/api/history/{p}' for p in ENDPOINTS})
        for endpoint, weight in ENDPOINTS.items():
            path = spec['paths'][f'/api/history/{endpoint}']
            self.assertEqual(path['get']['security'], [{'api_key': []}])
            self.assertEqual(path['get']['x-google-quota']['metricCosts']['history_units'], weight)
            self.assertEqual(path['options']['security'], [])
        self.assertEqual(spec['x-google-backend']['jwt_audience'], 'https://staging-example.run.app')
    def test_bad_backends_and_quotas(self):
        for url in ('http://foo.run.app', 'https://evil.com', 'https://foo.run.app/path',
                    'https://foo.run.app.evil.com', 'https://user@foo.run.app'):
            with self.assertRaises(ValueError): generate(url)
        for quota in (0, -1, 100001, True):
            with self.assertRaises(ValueError): generate('https://foo.run.app', quota)

if __name__ == '__main__': unittest.main()
