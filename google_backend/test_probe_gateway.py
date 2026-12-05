import unittest
from unittest.mock import patch
from email.message import Message
import probe_gateway

class GatewayProbeTest(unittest.TestCase):
    def test_reject_invalid_host(self):
        with self.assertRaises(ValueError): probe_gateway.probe('https://not-example.test', 'test')
    @patch('probe_gateway.call')
    def test_probe_cors_valid_and_quota(self, call):
        headers = Message()
        headers['Access-Control-Allow-Origin'] = '*'
        headers['Access-Control-Allow-Headers'] = 'Content-Type, X-API-Key'
        call.side_effect = [(204, headers, b''), (200, headers, b'{"ok":true,"dbConfigured":true}'),
                            (429, headers, b'{"message":"quota exceeded"}')]
        probe_gateway.probe('https://test.gateway.dev', 'test')
        self.assertEqual(call.call_args.kwargs['headers']['Origin'], 'https://drytcha.github.io')
    @patch('probe_gateway.call')
    def test_reject_preflight_without_allowed_header(self, call):
        headers = Message()
        headers['Access-Control-Allow-Origin'] = '*'
        call.return_value = (204, headers, b'')
        with self.assertRaisesRegex(RuntimeError, 'CORS preflight'): probe_gateway.probe('https://test.gateway.dev', 'test')

if __name__ == '__main__': unittest.main()
