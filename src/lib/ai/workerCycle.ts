import "server-only";
import type { PrismaClient } from "@prisma/client";
import type { SessionData } from "@/lib/auth/session";
import { getAIControls } from "./controlStore";
import { assertWorkerLease } from "./workerLease";
import { authorizeWorkerCandidate } from "@/lib/execution/workerAuthorization";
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
  const results: {symbol:string;status:string;reason:string}[] = [];
  if (!initial.running || initial.emergencyStop) return {status:"stopped",results};
  for (const symbol of markets) {
    await assertOwnership();
    const current = await getAIControls(db, session.userId);
    if (!current.running || current.emergencyStop || current.revision !== initial.revision)
      return {status:"stopped",results};
    try {
      const result = await analyzeBrokerMarket(db, session, symbol);
      await assertOwnership();
      if ("candidate" in result && result.candidate && ownership && session.loginid &&
          process.env.ZT_WORKER_EXECUTION_ENABLED === "true") {
        const candidate = result.candidate;
        await authorizeWorkerCandidate(db,{
          userId:session.userId,accountId:session.loginid,
          instanceId:ownership.instanceId,generation:ownership.generation,signal:ownership.signal,
          controlsRevision:String(candidate.controlsRevision),signalKey:candidate.signalKey,
          symbol:candidate.order.symbol,candleTime:candidate.candleTime
        });
        results.push({symbol,status:"authorized",reason:"Candidate authorized; broker fencing release pending"});
      } else {
        results.push({symbol,status:"analyzed",reason:result.reason});
      }
    } catch {
      results.push({symbol,status:"unavailable",reason:"Market or risk evidence unavailable"});
    }
  }
  return {status:"completed",results};
}
