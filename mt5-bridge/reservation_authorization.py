"""Read-only reservation verification. No broker submission or state mutation."""
import json
import math
from uuid import UUID

QUERY = """
SELECT EXISTS (
 SELECT 1 FROM private.execution_reservations r
 JOIN private.worker_leases l ON l.user_id = r.user_id
 JOIN private.ai_controls c ON c.user_id = r.user_id
 WHERE r.id = %s::uuid AND r.user_id = %s::uuid
 AND r.provider = 'metatrader' AND r.account_id = %s
 AND r.status = 'submitting'
 AND r.order_payload = %s::jsonb
 AND r.authorization_expires_at > clock_timestamp()
 AND l.instance_id = r.worker_instance_id
 AND l.generation = r.worker_generation
 AND l.expires_at > clock_timestamp()
 AND c.revision = r.controls_revision
 AND c.running AND NOT c.emergency_stop
 AND c.enabled_agent_ids @> ARRAY['risk','stopLoss','stopWin']::text[]
)
"""

def verify_reservation(connection, request_id, owner_id, account_id, order):
    """Raise on invalid authorization or database failure; never fail open."""
    request_id = str(UUID(str(request_id)))
    owner_id = str(UUID(str(owner_id)))
    if not account_id or not order["symbol"] or order["side"] not in ("buy", "sell"):
        raise ValueError("Invalid reservation identity")
    payload = {key: order[key] for key in ("symbol", "side", "volume", "stopLoss", "takeProfit")}
    for key in ("volume", "stopLoss", "takeProfit"):
        value = payload[key]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
            raise ValueError("Invalid order parameters")
    with connection.cursor() as cursor:
        cursor.execute(QUERY, (request_id, owner_id, str(account_id), json.dumps(payload, allow_nan=False)))
        row = cursor.fetchone()
    if row is None or row[0] is not True:
        raise PermissionError("Reservation authorization unavailable or expired")
