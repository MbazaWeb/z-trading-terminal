import "server-only";
import type { PrismaClient } from "@prisma/client";
import { getAIControls } from "@/lib/ai/controlStore";
import { reserveWorkerOrder, transitionOrder } from "./orderReservation";

type Scope = { userId: string; provider: "metatrader"; accountId: string };
type OrderPayload = {symbol:string;side:"buy"|"sell";volume:number;stopLoss:number;takeProfit:number};
type WorkerFence = {decisionEvidence?:unknown;instanceId:string;generation:string;controlsRevision:string;order:OrderPayload};
type BrokerOutcome = { status: "confirmed"; brokerOrderId: string } | { status: "unknown" };
// Transport must independently enforce demo account binding, protective orders,
// fresh broker preflight, durable request identity and aggregate risk checks.
export async function submitReservedDemoOrder(
  db: PrismaClient, scope: Scope, signalKey: string,
  transport: (reservationId: string) => Promise<BrokerOutcome>,
  authorize?: () => Promise<void>,
  fence?: WorkerFence
) {
  if (process.env.REAL_TRADING_ENABLED !== "false" ||
      process.env.MT5_DEMO_EXECUTION !== "true" ||
      process.env.ZT_OWNER_USER_ID !== scope.userId ||
      process.env.MT5_LOGIN !== scope.accountId) throw new Error("Demo execution disabled");
  const initial = await getAIControls(db, scope.userId);
  if (!initial.running || initial.emergencyStop) throw new Error("Strategy controller stopped");
  if (!authorize || !fence) throw new Error("Execution authorization required");
  await authorize();
  if (String(initial.revision) !== fence.controlsRevision) throw new Error("Candidate controls changed");
  const id = await reserveWorkerOrder(db, scope, {...fence,signalKey});
  const current = await getAIControls(db, scope.userId);
  if (!current.running || current.emergencyStop || current.revision !== initial.revision) {
    await transitionOrder(db, scope, id, "reserved", "rejected");
    throw new Error("Strategy controls changed");
  }
  await transitionOrder(db, scope, id, "reserved", "submitting");
  let outcome: BrokerOutcome;
  try {
    const final = await getAIControls(db, scope.userId);
    if (!final.running || final.emergencyStop || final.revision !== initial.revision) {
      throw new Error("Strategy controls changed before transport");
    }
    await authorize();
    outcome = await transport(id);
  } catch {
    outcome = { status: "unknown" };
  }
  if (outcome.status === "confirmed" && outcome.brokerOrderId?.trim()) {
    await transitionOrder(db, scope, id, "submitting", "confirmed", outcome.brokerOrderId);
    return { id, status: "confirmed" as const, brokerOrderId: outcome.brokerOrderId };
  }
  await transitionOrder(db, scope, id, "submitting", "unknown");
  return { id, status: "unknown" as const };
}


export async function executeReservedNativeDemo(
  db: PrismaClient, scope: Scope, signalKey: string,
  order: {symbol:string;side:"buy"|"sell";volume:number;stopLoss:number;takeProfit:number},
  authorize?: () => Promise<void>,
  fence?: WorkerFence
) {
  const {getBridgeAccount, checkBridgeOrder, submitBridgeDemoOrder} = await import("@/lib/mt5BridgeServer");
  const account = await getBridgeAccount();
  if (account.login !== scope.accountId || !account.tradeAllowed)
    throw new Error("Broker account unavailable");
  await checkBridgeOrder(order);
  return submitReservedDemoOrder(db, scope, signalKey, async requestId => {
    return submitBridgeDemoOrder({...order, requestId});
  }, authorize, fence ? {...fence,order} : undefined);
}
