"""Durable fail-closed position mutation journal."""
import sqlite3
import json
from pathlib import Path
from contextlib import closing
from uuid import uuid4, UUID

def reserve(path, account, server, identifier, ticket, kind, payload):
    path = Path(path)
    if not path.is_absolute() or not path.parent.is_dir():
        raise ValueError("Absolute journal path required")
    with closing(sqlite3.connect(path, timeout=5)) as db:
        db.execute("PRAGMA synchronous=FULL")
        db.execute("""CREATE TABLE IF NOT EXISTS position_mutations (
          id TEXT PRIMARY KEY, account TEXT NOT NULL, server TEXT NOT NULL,
          identifier TEXT NOT NULL, ticket TEXT NOT NULL, kind TEXT NOT NULL,
          payload TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','confirmed')),
          evidence TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
        db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS pending_position_mutation
          ON position_mutations(account,server,identifier) WHERE status='pending'""")
        db.commit()
        db.execute("BEGIN IMMEDIATE")
        authorization_id = payload.get("exitAuthorizationId") or payload.get("protectionAuthorizationId")
        if payload.get("exitAuthorizationId") and payload.get("protectionAuthorizationId"):
            raise ValueError("Conflicting mutation authorizations")
        request_id = str(UUID(authorization_id)) if authorization_id else str(uuid4())
        db.execute("""INSERT INTO position_mutations
          (id,account,server,identifier,ticket,kind,payload,status)
          VALUES (?,?,?,?,?,?,?,'pending')""",
          (request_id,account,server,identifier,ticket,kind,json.dumps(payload,allow_nan=False)))
        db.commit()
        return request_id

def confirm(path, request_id, evidence):
    with closing(sqlite3.connect(path,timeout=5)) as db:
        db.execute("PRAGMA synchronous=FULL")
        db.execute("BEGIN IMMEDIATE")
        result=db.execute("UPDATE position_mutations SET status='confirmed',evidence=? WHERE id=? AND status='pending'",
                          (json.dumps(evidence,allow_nan=False),request_id))
        if result.rowcount != 1:
            raise ValueError("Mutation confirmation unavailable")
        db.commit()


def pending(path, account, server):
    path=Path(path)
    if not path.is_absolute() or not path.is_file():
        raise ValueError("Existing journal required")
    with closing(sqlite3.connect(path,timeout=5)) as db:
        exists=db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='position_mutations'").fetchone()
        if not exists:
            return []
        rows=db.execute("""SELECT id,identifier,ticket,kind,payload,created_at
            FROM position_mutations WHERE account=? AND server=? AND status='pending'
            ORDER BY created_at LIMIT 100""",(account,server)).fetchall()
        return [{"id":r[0],"identifier":r[1],"ticket":r[2],"kind":r[3],
                 "payload":json.loads(r[4]),"createdAt":r[5]} for r in rows]


def confirmed_exit(path, account, server, authorization_id):
    path=Path(path)
    if not path.is_absolute() or not path.is_file():
        raise ValueError("Existing journal required")
    authorization_id=str(UUID(str(authorization_id)))
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro",uri=True,timeout=5)) as db:
        row=db.execute("""SELECT identifier,ticket,payload,evidence FROM position_mutations
            WHERE id=? AND account=? AND server=? AND kind='close' AND status='confirmed'""",
            (authorization_id,account,server)).fetchone()
    if row is None:
        return None
    payload=json.loads(row[2])
    evidence=json.loads(row[3])
    if payload.get("exitAuthorizationId")!=authorization_id or payload.get("exitSource")!="automatic" or evidence.get("status")!="confirmed" or evidence.get("positionTicket")!=row[1]:
        raise ValueError("Conflicting exit evidence")
    deal=evidence.get("dealId")
    if not isinstance(deal,str) or not deal.isascii() or not deal.isdecimal() or int(deal)<=0:
        raise ValueError("Invalid deal evidence")
    return {"authorizationId":authorization_id,"identifier":row[0],"ticket":row[1],"payload":payload,"dealId":deal}


def confirmed_protection(path, account, server, authorization_id):
    path=Path(path)
    if not path.is_absolute() or not path.is_file():
        raise ValueError("Existing journal required")
    authorization_id=str(UUID(str(authorization_id)))
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro",uri=True,timeout=5)) as db:
        row=db.execute("""SELECT identifier,ticket,payload,evidence FROM position_mutations
            WHERE id=? AND account=? AND server=? AND kind='protect' AND status='confirmed'""",
            (authorization_id,account,server)).fetchone()
    if row is None:
        return None
    payload=json.loads(row[2])
    evidence=json.loads(row[3])
    if (payload.get("protectionAuthorizationId")!=authorization_id or
        evidence.get("status")!="confirmed" or evidence.get("positionTicket")!=row[1] or
        not isinstance(payload.get("sl"),(int,float)) or
        not isinstance(payload.get("tp"),(int,float)) or
        evidence.get("stopLoss")!=payload["sl"] or evidence.get("takeProfit")!=payload["tp"]):
        raise ValueError("Conflicting protection evidence")
    return {"authorizationId":authorization_id,"identifier":row[0],"ticket":row[1],
            "symbol":payload.get("symbol"),"stopLoss":payload["sl"],"takeProfit":payload["tp"]}
