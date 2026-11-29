import sys
import sqlite3
import tempfile
import unittest
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from position_mutations import reserve, confirm, pending, confirmed_protection

class PositionMutationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "ledger.sqlite"
        self.payload = {"symbol":"XAUUSD","volume":0.01}

    def add(self, account="1", server="Demo", identifier="10", kind="close"):
        return reserve(self.path,account,server,identifier,"20",kind,self.payload)

    def test_persists_across_connections(self):
        rid=self.add()
        rows=pending(self.path,"1","Demo")
        self.assertEqual(rows[0]["id"],rid)
        self.assertEqual(rows[0]["payload"],self.payload)

    def test_conflicting_mutations_blocked(self):
        self.add()
        with self.assertRaises(sqlite3.IntegrityError):
            self.add(kind="protect")

    def test_account_and_server_isolation(self):
        self.add()
        self.add(account="2")
        self.add(server="Other")
        self.assertEqual(len(pending(self.path,"1","Demo")),1)
        self.assertEqual(pending(self.path,"3","Demo"),[])

    def test_confirmation_releases_position(self):
        rid=self.add()
        confirm(self.path,rid,{"dealId":"99"})
        self.assertEqual(pending(self.path,"1","Demo"),[])
        self.assertNotEqual(self.add(kind="protect"),rid)

    def test_unknown_confirmation_rejected(self):
        rid=self.add()
        with self.assertRaises(ValueError):
            confirm(self.path,"missing",{})
        self.assertEqual(pending(self.path,"1","Demo")[0]["id"],rid)

    def test_double_confirmation_rejected(self):
        rid=self.add()
        confirm(self.path,rid,{"dealId":"99"})
        with self.assertRaises(ValueError):
            confirm(self.path,rid,{"dealId":"100"})

    def test_relative_path_rejected(self):
        with self.assertRaises(ValueError):
            reserve("relative.sqlite","1","Demo","10","20","close",self.payload)

    def test_confirmed_protection_settlement_requires_matching_evidence(self):
        from uuid import uuid4
        authorization_id=str(uuid4())
        payload={"protectionAuthorizationId":authorization_id,"symbol":"XAUUSD","sl":2300.5,"tp":2400.0}
        mutation=reserve(self.path,"1","Demo","10","20","protect",payload)
        self.assertEqual(mutation,authorization_id)
        confirm(self.path,mutation,{"status":"confirmed","positionTicket":"20","stopLoss":2300.5,"takeProfit":2400.0})
        result=confirmed_protection(self.path,"1","Demo",authorization_id)
        self.assertEqual(result["identifier"],"10")
        self.assertEqual(result["stopLoss"],2300.5)

    def test_protection_settlement_rejects_conflicting_evidence(self):
        from uuid import uuid4
        authorization_id=str(uuid4())
        payload={"protectionAuthorizationId":authorization_id,"symbol":"XAUUSD","sl":2300.5,"tp":2400.0}
        reserve(self.path,"1","Demo","10","20","protect",payload)
        confirm(self.path,authorization_id,{"status":"confirmed","positionTicket":"20","stopLoss":2301.0,"takeProfit":2400.0})
        with self.assertRaises(ValueError):
            confirmed_protection(self.path,"1","Demo",authorization_id)

    def test_concurrent_reservations(self):
        self.add(identifier="other")
        def attempt(_):
            try:
                self.add()
                return True
            except sqlite3.IntegrityError:
                return False
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sum(pool.map(attempt,range(8))),1)

if __name__=="__main__":
    unittest.main()
