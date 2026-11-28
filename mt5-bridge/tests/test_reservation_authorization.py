import sys
from pathlib import Path
import unittest
from unittest.mock import MagicMock
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reservation_authorization import verify_reservation

class ReservationTests(unittest.TestCase):
    def setUp(self):
        self.conn = MagicMock()
        self.cursor = self.conn.cursor.return_value.__enter__.return_value
        self.request = uuid4()
        self.owner = uuid4()
        self.order = dict(symbol="EURUSD", side="buy", volume=0.01, stopLoss=1.0, takeProfit=1.2)

    def verify(self):
        verify_reservation(self.conn, self.request, self.owner, "123", self.order)

    def test_valid(self):
        self.cursor.fetchone.return_value = (True,)
        self.verify()
        self.cursor.execute.assert_called_once()

    def test_denied(self):
        self.cursor.fetchone.return_value = (False,)
        with self.assertRaises(PermissionError):
            self.verify()

    def test_missing_result(self):
        self.cursor.fetchone.return_value = None
        with self.assertRaises(PermissionError):
            self.verify()

    def test_database_failure(self):
        self.cursor.execute.side_effect = RuntimeError("unavailable")
        with self.assertRaises(RuntimeError):
            self.verify()

    def test_invalid_volume(self):
        self.order["volume"] = float("nan")
        with self.assertRaises(ValueError):
            self.verify()
        self.cursor.execute.assert_not_called()

    def test_invalid_id(self):
        self.request = "invalid"
        with self.assertRaises(ValueError):
            self.verify()
        self.cursor.execute.assert_not_called()

if __name__ == "__main__":
    unittest.main()
