import "server-only";
import type { PrismaClient } from "@prisma/client";
import type { SessionData } from "@/lib/auth/session";
import { getAIControls } from "./controlStore";
import { assertWorkerLease } from "./workerLease";
import { authorizeWorkerCandidate } from "@/lib/execution/workerAuthorization";
import { executeReservedNativeDemo } from "@/lib/execution/submissionEngine";
import { confirmRecoveredOrder, retireAbandonedReservations } from "@/lib/execution/orderReservation";
import { reconcileBridgeDemoOrder } from "@/lib/mt5BridgeServer";
import { analyzeBrokerMarket } from "./brokerAnalysis";

export async function runWorkerCycle(db: PrismaClient, session: SessionData, symbols: readonly string[], ownership?: {instanceId:string;generation:string;signal:AbortSignal}) {
  if (session.userId !== process.env.ZT_OWNER_USER_ID?.trim() ||
      session.provider !== "metatrader" || session.accountType !== "demo" ||
      session.tradingMode !== "demo" || session.loginid !== process.env.MT5_LOGIN?.trim())
    throw new Error("Worker account not authorized");
  const markets = [...new Set(symbols)];
  if (!markets.length || markets.length > 10 || markets.some(s => !/^[A-Za-z0-9._-]{1,32}$/.test(s)))
    throw new Error("Invalid worker markets");
  const assertOwnership = async () => {
    if (!ownership) throw new Error("Worker ownership required");
    if (ownership.signal.aborted) throw new Error("Worker stopped");
    await assertWorkerLease(db,session.userId,ownership.instanceId,ownership.generation);
    if (ownership.signal.aborted) throw new Error("Worker stopped");
  };
  await assertOwnership();
  const initial = await getAIControls(db, session.userId);
  const results: {symbol:string;status:string;reason:string;advisors?:unknown}[] = [];
  const accountId = session.loginid;
  if (!accountId) throw new Error("Worker account unavailable");
  const scope = {userId:session.userId,provider:"metatrader" as const,accountId};
  if (!ownership) throw new Error("Worker ownership required");
  await retireAbandonedReservations(db,scope,ownership);
  await assertOwnership();
  const pending = await db.$queryRaw<{id:string;status:string}[]>`
    SELECT id,status FROM private.execution_reservations
    WHERE user_id=${scope.userId}::uuid AND provider=${scope.provider}
      AND account_id=${scope.accountId} AND status IN ('reserved','submitting','unknown')
    ORDER BY created_at LIMIT 2`;
  if (pending.length > 1 || pending.some(row => row.status === "reserved"))
    return {status:"reconciliation_required",results};
  for (const row of pending) {
    try {
      await assertOwnership();
      const recovered = await reconcileBridgeDemoOrder(row.id);
      await assertOwnership();
      if (recovered.status !== "confirmed")
        return {status:"reconciliation_required",results};
      await confirmRecoveredOrder(db,scope,row.id,recovered.brokerOrderId);
    } catch {
      return {status:"reconciliation_required",results};
    }
  }
  if (!initial.running || initial.emergencyStop) return {status:"stopped",results};
  for (const symbol of markets) {
    await assertOwnership();
    const current = await getAIControls(db, session.userId);
    if (!current.running || current.emergencyStop || current.revision !== initial.revision)
      return {status:"stopped",results};
    try {
      const result = await analyzeBrokerMarket(db, session, symbol);
      await assertOwnership();
      const advisors = "advisors" in result ? result.advisors : undefined;
      if ("candidate" in result && result.candidate && ownership && session.loginid &&
          process.env.ZT_WORKER_EXECUTION_ENABLED === "true") {
        const candidate = result.candidate;
        const accountId = session.loginid;
        const authorize = () => authorizeWorkerCandidate(db,{
          userId:session.userId,accountId,
          instanceId:ownership.instanceId,generation:ownership.generation,signal:ownership.signal,
          controlsRevision:String(candidate.controlsRevision),signalKey:candidate.signalKey,
          symbol:candidate.order.symbol,candleTime:candidate.candleTime
        });
        if (process.env.MT5_DEMO_EXECUTION !== "true" ||
            process.env.MT5_SUBMISSION_ENDPOINT_ENABLED !== "true") {
          results.push({symbol,status:"analyzed",reason:"Execution release disabled",advisors});
          continue;
        }
        const outcome = await executeReservedNativeDemo(db,
          {userId:session.userId,provider:"metatrader",accountId},
          candidate.signalKey,candidate.order,authorize,
          {instanceId:ownership.instanceId,generation:ownership.generation,
           controlsRevision:String(candidate.controlsRevision),order:candidate.order,decisionEvidence:{version:1,strategy:"NATIVE_EXPANDED_CONSENSUS",candleTime:candidate.candleTime,server:process.env.MT5_SERVER,consensus:result.consensus,advisors,plan:result.plan,checked:result.checked}});
        results.push({symbol,status:outcome.status,
          reason:outcome.status === "confirmed" ? "Broker confirmed order" : "Order requires reconciliation",advisors});
        if (outcome.status === "unknown") return {status:"completed",results};
      } else {
        results.push({symbol,status:"analyzed",reason:result.reason,advisors});
      }
    } catch {
      results.push({symbol,status:"unavailable",reason:"Market or risk evidence unavailable"});
      if (process.env.ZT_WORKER_EXECUTION_ENABLED === "true") return {status:"completed",results};
    }
  }
  return {status:"completed",results};
}
