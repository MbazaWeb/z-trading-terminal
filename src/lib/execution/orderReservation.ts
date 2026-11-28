import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";

type Scope = { userId: string; provider: "metatrader" | "deriv"; accountId: string };
export async function reserveOrder(db: PrismaClient, scope: Scope, signalKey: string) {
  if (!scope.accountId.trim() || !/^[a-f0-9]{64}$/.test(signalKey)) throw new Error("Invalid order identity");
  const id = randomUUID();
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<Array<{id:string}>>`INSERT INTO private.execution_reservations(id,user_id,provider,account_id,signal_key)
      VALUES (${id}::uuid,${scope.userId}::uuid,${scope.provider},${scope.accountId},${signalKey})
      ON CONFLICT DO NOTHING RETURNING id`;
    if (rows.length !== 1) throw new Error("Duplicate signal or unresolved account order");
    return id;
  });
}
type Status = "reserved" | "submitting" | "unknown" | "confirmed" | "rejected";
const transitions: Record<Status, readonly Status[]> = {
  reserved: ["submitting","rejected"], submitting: ["unknown","confirmed","rejected"],
  unknown: ["confirmed","rejected"], confirmed: [], rejected: []
};
// Only trusted execution/reconciliation code may call this function.
// Rejection after submission requires definitive broker evidence, never a timeout.
export async function transitionOrder(db: PrismaClient, scope: Scope, id: string, from: Status, to: Status, brokerOrderId?: string) {
  if (!transitions[from].includes(to) || (to === "confirmed" && !brokerOrderId?.trim())) throw new Error("Invalid execution transition");
  const count = await db.$executeRaw`UPDATE private.execution_reservations
    SET status=${to},broker_order_id=COALESCE(${brokerOrderId ?? null},broker_order_id),updated_at=now()
    WHERE id=${id}::uuid AND user_id=${scope.userId}::uuid AND provider=${scope.provider}
    AND account_id=${scope.accountId} AND status=${from}`;
  if (count !== 1) throw new Error("Order state changed or unavailable");
}

export async function reserveWorkerOrder(db: PrismaClient, scope: Scope, input: {
  signalKey:string; instanceId:string; generation:string; controlsRevision:string;
  order: {symbol:string;side:"buy"|"sell";volume:number;stopLoss:number;takeProfit:number};
}) {
  if (scope.provider !== "metatrader" || !scope.accountId.trim() ||
      !/^[a-f0-9]{64}$/.test(input.signalKey) ||
      !/^[1-9][0-9]{0,18}$/.test(input.generation) ||
      !/^[0-9]{1,18}$/.test(input.controlsRevision))
    throw new Error("Invalid worker reservation");
  const o = input.order;
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(o.symbol) || !["buy","sell"].includes(o.side) ||
      ![o.volume,o.stopLoss,o.takeProfit].every(v=>Number.isFinite(v)&&v>0)) throw new Error("Invalid order payload");
  const payload = JSON.stringify({symbol:o.symbol,side:o.side,volume:o.volume,stopLoss:o.stopLoss,takeProfit:o.takeProfit});
  const id = randomUUID();
  return db.$transaction(async tx => {
    const rows = await tx.$queryRaw<{id:string}[]>`
      INSERT INTO private.execution_reservations(id,user_id,provider,account_id,signal_key,worker_instance_id,worker_generation,controls_revision,order_payload,authorization_expires_at)
      SELECT ${id}::uuid,l.user_id,${scope.provider},${scope.accountId},${input.signalKey},l.instance_id,l.generation,c.revision,${payload}::jsonb,LEAST(l.expires_at,clock_timestamp()+interval '15 seconds')
      FROM private.worker_leases l
      JOIN private.ai_controls c ON c.user_id=l.user_id
      WHERE l.user_id=${scope.userId}::uuid AND l.instance_id=${input.instanceId}::uuid
        AND l.generation=${BigInt(input.generation)} AND l.expires_at>clock_timestamp()
        AND c.running AND NOT c.emergency_stop AND c.revision=${BigInt(input.controlsRevision)}
        AND c.enabled_agent_ids @> ARRAY['risk','stopLoss','stopWin']::text[]
      FOR UPDATE OF l,c
      ON CONFLICT DO NOTHING RETURNING id`;
    if (rows.length !== 1) throw new Error("Worker authorization lost or duplicate reservation");
    return rows[0].id;
  });
}
