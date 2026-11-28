import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reconciliation import verify_recovery_deal

REQUEST = "12345678-1234-4321-8765-123456789abc"

class FullFillRecoveryTests(unittest.TestCase):
    def deal(self, **overrides):
        fields = dict(comment=UUID(REQUEST).hex[:24], symbol="EURUSD",
                      type=0, entry=0, ticket=123, order=456, volume=0.01)
        fields.update(overrides)
        return SimpleNamespace(**fields)

    def verify(self, deals, volume=0.01):
        return verify_recovery_deal(REQUEST, deals, expected_symbol="EURUSD",
                                    expected_type=0, expected_volume=volume)

    def test_exact_fill(self):
        self.assertEqual(self.verify([self.deal()]),
                         {"status":"verified_candidate","dealId":"123","brokerOrderId":"456"})

    def test_missing_history(self):
        self.assertEqual(self.verify(None)["status"], "history_unavailable")

    def test_no_match(self):
        self.assertEqual(self.verify([self.deal(comment="other")])["status"], "unresolved")

    def test_duplicate_matches(self):
        self.assertEqual(self.verify([self.deal(), self.deal(ticket=124)])["status"], "ambiguous")

    def test_wrong_volume(self):
        for volume in (0.005, 0.02, float("nan"), None, True):
            with self.subTest(volume=volume):
                self.assertEqual(self.verify([self.deal(volume=volume)])["status"], "ambiguous")

    def test_invalid_order(self):
        for order in (0, -1, None, True, "456"):
            with self.subTest(order=order):
                self.assertEqual(self.verify([self.deal(order=order)])["status"], "ambiguous")

    def test_wrong_trade_identity(self):
        for fields in ({"symbol":"GBPUSD"}, {"type":1}, {"entry":1}, {"ticket":0}):
            with self.subTest(fields=fields):
                self.assertEqual(self.verify([self.deal(**fields)])["status"], "ambiguous")

    def test_invalid_expected_volume(self):
        for volume in (0, -1, float("inf"), float("nan"), True):
            with self.subTest(volume=volume):
                with self.assertRaises(ValueError):
                    self.verify([self.deal()], volume)

if __name__ == "__main__":
    unittest.main()
