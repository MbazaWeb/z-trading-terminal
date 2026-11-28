import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
import main


class SubmissionEndpointTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.key = "b" * 32
        self.execution = "e" * 32
        self.flags = {
            "REAL_TRADING_ENABLED": "false",
            "MT5_DEMO_EXECUTION": "true",
            "MT5_SUBMISSION_ENDPOINT_ENABLED": "true",
            "ZT_WORKER_EXECUTION_ENABLED": "true",
            "MT5_EXECUTION_KEY": self.execution,
        }
        self.payload = {"requestId": "12345678-1234-4234-8234-123456789abc",
                        "symbol": "EURUSD", "side": "buy", "volume": 0.01,
                        "stopLoss": 1.0, "takeProfit": 2.0}

    def request(self, overrides=None, headers=None, payload=None):
        with patch.dict(os.environ, {**self.flags, **(overrides or {})}), patch.object(main, "KEY", self.key):
            with patch.object(main, "submit_demo_order", return_value={"status": "unknown"}) as transport:
                response = self.client.post("/submit-demo",
                    json=self.payload if payload is None else payload,
                    headers=headers if headers is not None else
                    {"X-Bridge-Key": self.key, "X-Execution-Key": self.execution})
                return response, transport.call_count

    def test_missing_credentials(self):
        response, calls = self.request(headers={})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(calls, 0)

    def test_missing_execution_key(self):
        response, calls = self.request(headers={"X-Bridge-Key": self.key})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(calls, 0)

    def test_shared_credentials_denied(self):
        response, calls = self.request({"MT5_EXECUTION_KEY": self.key})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(calls, 0)

    def test_each_release_flag_blocks_transport(self):
        for name in ("MT5_DEMO_EXECUTION", "MT5_SUBMISSION_ENDPOINT_ENABLED", "ZT_WORKER_EXECUTION_ENABLED"):
            with self.subTest(flag=name):
                response, calls = self.request({name: "false"})
                self.assertEqual(response.status_code, 403)
                self.assertEqual(calls, 0)

    def test_real_execution_denied(self):
        response, calls = self.request({"REAL_TRADING_ENABLED": "true"})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(calls, 0)

    def test_invalid_request_denied(self):
        response, calls = self.request(payload={**self.payload, "requestId": "invalid"})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(calls, 0)

    def test_authorized_route_calls_transport_once(self):
        response, calls = self.request()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "unknown"})
        self.assertEqual(calls, 1)


if __name__ == "__main__":
    unittest.main()
