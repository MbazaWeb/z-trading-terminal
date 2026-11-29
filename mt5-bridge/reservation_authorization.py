"""Read-only reservation verification. No broker submission or state mutation."""
import json
import math
import os
from uuid import UUID

QUERY = """
SELECT EXISTS (
 SELECT 1 FROM private.execution_reservations r
 LEFT JOIN private.worker_leases l ON l.user_id = r.user_id
 JOIN private.ai_controls c ON c.user_id = r.user_id
 WHERE r.id = %s::uuid AND r.user_id = %s::uuid
 AND r.provider = 'metatrader' AND r.account_id = %s
 AND r.status = 'submitting'
 AND r.order_payload = %s::jsonb
 AND r.authorization_expires_at > clock_timestamp()
 AND NOT c.emergency_stop
 AND c.revision = r.controls_revision
 AND ((r.authorization_kind = 'manual' AND %s::boolean AND r.worker_instance_id IS NULL AND r.worker_generation IS NULL)
 OR (r.authorization_kind = 'worker' AND %s::boolean
 AND l.instance_id = r.worker_instance_id
 AND l.generation = r.worker_generation
 AND l.expires_at > clock_timestamp()
 AND c.revision = r.controls_revision
 AND c.running AND NOT c.emergency_stop
 AND c.enabled_agent_ids @> ARRAY['risk','stopLoss','stopWin']::text[]))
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
        cursor.execute(QUERY, (request_id, owner_id, str(account_id), json.dumps(payload, allow_nan=False), os.getenv('MT5_MANUAL_EXECUTION_ENABLED') == 'true', os.getenv('ZT_WORKER_EXECUTION_ENABLED') == 'true'))
        row = cursor.fetchone()
    if row is None or row[0] is not True:
        raise PermissionError("Reservation authorization unavailable or expired")


def load_recovery_reservation(connection, request_id, owner_id, account_id):
    """Read original recovery evidence without granting submission authority."""
    request_id = str(UUID(str(request_id)))
    owner_id = str(UUID(str(owner_id)))
    if not isinstance(account_id, str) or not account_id.strip():
        raise ValueError("Invalid account identity")
    with connection.cursor() as cursor:
        cursor.execute("""
            SELECT order_payload, status, broker_order_id, created_at
            FROM private.execution_reservations
            WHERE id = %s::uuid AND user_id = %s::uuid
              AND provider = 'metatrader' AND account_id = %s
              AND status IN ('submitting','unknown','confirmed')
        """, (request_id, owner_id, account_id))
        row = cursor.fetchone()
    if row is None:
        raise PermissionError("Recovery reservation unavailable")
    payload, status, broker_id, created_at = row
    if not isinstance(payload, dict) or set(payload) != {"symbol","side","volume","stopLoss","takeProfit"}:
        raise ValueError("Invalid persisted order payload")
    if not isinstance(payload["symbol"], str) or not payload["symbol"].strip() or payload["side"] not in ("buy","sell"):
        raise ValueError("Invalid persisted trade identity")
    for key in ("volume","stopLoss","takeProfit"):
        value = payload[key]
        if isinstance(value, bool) or not isinstance(value, (int,float)) or not math.isfinite(value) or value <= 0:
            raise ValueError("Invalid persisted order parameters")
    if status == "confirmed":
        if not isinstance(broker_id, str) or not broker_id.isascii() or not broker_id.isdecimal() or int(broker_id) <= 0:
            raise ValueError("Invalid confirmed broker identity")
    elif broker_id is not None:
        raise ValueError("Conflicting recovery state")
    if created_at is None or created_at.tzinfo is None:
        raise ValueError("Missing reservation timestamp")
    return {"requestId": request_id, "order": payload, "status": status,
            "brokerOrderId": broker_id, "createdAt": created_at}
