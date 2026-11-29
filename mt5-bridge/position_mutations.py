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
        request_id = str(UUID(payload['exitAuthorizationId'])) if payload.get('exitAuthorizationId') else str(uuid4())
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
