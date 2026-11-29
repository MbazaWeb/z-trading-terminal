"""Read-only verification; consumption must be enforced by the mutation journal."""
from uuid import UUID
from decimal import Decimal

QUERY = """
SELECT EXISTS (
 SELECT 1 FROM private.position_exit_authorizations r
 JOIN private.worker_leases l ON l.user_id=r.user_id
 JOIN private.ai_controls c ON c.user_id=r.user_id
 WHERE r.id=%s::uuid AND r.user_id=%s::uuid
 AND r.account_id=%s AND r.broker_server=%s
 AND r.position_id=%s AND r.position_ticket=%s
 AND r.symbol=%s AND r.volume=%s
 AND r.status='submitting' AND r.expires_at>clock_timestamp()
 AND l.instance_id=r.worker_instance_id AND l.generation=r.worker_generation
 AND l.expires_at>clock_timestamp()
 AND c.revision=r.controls_revision AND c.running AND NOT c.emergency_stop
 AND c.enabled_agent_ids @> ARRAY['risk','stopLoss','stopWin']::text[]
 AND r.candle_time BETWEEN
   (extract(epoch FROM clock_timestamp())*1000)::bigint-240000
   AND (extract(epoch FROM clock_timestamp())*1000)::bigint-60000
)
"""

def verify_exit(connection, authorization_id, owner_id, account, server, position_id, ticket, symbol, volume):
    amount=Decimal(str(volume))
    if not amount.is_finite() or amount<=0 or not all(isinstance(v,str) and v for v in (account,server,position_id,ticket,symbol)):
        raise ValueError("Invalid exit identity")
    if not all(v.isascii() and v.isdecimal() and 0<int(v)<2**64 for v in (position_id,ticket)):
        raise ValueError("Invalid position identity")
    with connection.cursor() as cursor:
        cursor.execute(QUERY,(str(UUID(str(authorization_id))),str(UUID(str(owner_id))),account,server,position_id,ticket,symbol,amount))
        row=cursor.fetchone()
    if row is None or row[0] is not True:
        raise PermissionError("Exit authorization denied or expired")
