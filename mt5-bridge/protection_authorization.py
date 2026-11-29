"""Read-only verification of a consumed protection authorization."""
from decimal import Decimal
from uuid import UUID

QUERY = """
SELECT EXISTS (
 SELECT 1 FROM private.position_protection_authorizations r
 JOIN private.worker_leases l ON l.user_id=r.user_id
 JOIN private.ai_controls c ON c.user_id=r.user_id
 WHERE r.id=%s::uuid AND r.user_id=%s::uuid
 AND r.account_id=%s AND r.broker_server=%s
 AND r.position_id=%s AND r.position_ticket=%s AND r.symbol=%s
 AND r.volume=%s AND r.side=%s AND r.previous_sl=%s
 AND r.target_sl=%s AND r.take_profit=%s
 AND r.status='submitting' AND r.expires_at>clock_timestamp()
 AND l.instance_id=r.worker_instance_id AND l.generation=r.worker_generation
 AND l.expires_at>clock_timestamp()
 AND c.revision=r.controls_revision AND c.running AND NOT c.emergency_stop
 AND c.enabled_agent_ids @> ARRAY['risk','stopLoss','stopWin']::text[]
)
"""

def verify_protection(connection, authorization_id, owner_id, account, server,
                      position_id, ticket, symbol, volume, side, previous_sl,
                      target_sl, take_profit):
    if not all(isinstance(v,str) and v for v in (account,server,position_id,ticket,symbol)):
        raise ValueError("Invalid protection identity")
    if not all(v.isascii() and v.isdecimal() and 0<int(v)<2**64 for v in (position_id,ticket)):
        raise ValueError("Invalid position identity")
    values=tuple(Decimal(str(v)) for v in (volume,previous_sl,target_sl,take_profit))
    if not all(v.is_finite() and v>0 for v in values):
        raise ValueError("Invalid protection values")
    amount,old,new,tp=values
    if not ((side=="buy" and new>old) or (side=="sell" and new<old)):
        raise PermissionError("Protection must tighten stop loss")
    with connection.cursor() as cursor:
        cursor.execute(QUERY,(str(UUID(str(authorization_id))),str(UUID(str(owner_id))),
                              account,server,position_id,ticket,symbol,amount,side,old,new,tp))
        row=cursor.fetchone()
    if row is None or row[0] is not True:
        raise PermissionError("Protection authorization denied or expired")
