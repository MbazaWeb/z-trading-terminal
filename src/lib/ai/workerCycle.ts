import "server-only";
import type { PrismaClient } from "@prisma/client";
import type { SessionData } from "@/lib/auth/session";
import { getAIControls } from "./controlStore";
import { analyzeBrokerMarket } from "./brokerAnalysis";

export async function runWorkerCycle(db: PrismaClient, session: SessionData, symbols: readonly string[]) {
  if (session.userId !== process.env.ZT_OWNER_USER_ID?.trim() ||
      session.provider !== "metatrader" || session.accountType !== "demo" ||
      session.tradingMode !== "demo" || session.loginid !== process.env.MT5_LOGIN?.trim())
    throw new Error("Worker account not authorized");
  const markets = [...new Set(symbols)];
  if (!markets.length || markets.length > 10 || markets.some(s => !/^[A-Za-z0-9._-]{1,32}$/.test(s)))
    throw new Error("Invalid worker markets");
  const initial = await getAIControls(db, session.userId);
  const results: {symbol:string;status:string;reason:string}[] = [];
  if (!initial.running || initial.emergencyStop) return {status:"stopped",results};
  for (const symbol of markets) {
    const current = await getAIControls(db, session.userId);
    if (!current.running || current.emergencyStop || current.revision !== initial.revision)
      return {status:"stopped",results};
    try {
      const result = await analyzeBrokerMarket(db, session, symbol);
      results.push({symbol,status:"analyzed",reason:result.reason});
    } catch {
      results.push({symbol,status:"unavailable",reason:"Market or risk evidence unavailable"});
    }
  }
  return {status:"completed",results};
}
