import "server-only";
import type { PrismaClient } from "@prisma/client";
import type { SessionData } from "@/lib/auth/session";
import { getBrokerSnapshot } from "./brokerRouter";
import { getAIControls } from "./controlStore";
import { nativeRiskPlan } from "@/lib/execution/nativeRiskPlan";
import { checkBridgeOrder, getBridgeAccountRisk, getBridgeMarket } from "@/lib/mt5BridgeServer";
import { validateBrokerEstimate } from "@/lib/execution/riskEngine";
import { signalIdentity } from "@/lib/execution/signalIdentity";
import { advisoryConsensus } from "@/lib/agents/advisoryConsensus";
import { scanAdvisors } from "@/lib/agents/scanAdvisors";
import { nativeConsensus } from "@/lib/agents/nativeConsensus";

// Native strategies use closed prices without fabricated volume statistics.
export async function analyzeBrokerMarket(db: PrismaClient, session: SessionData, symbol: string) {
  const controls = await getAIControls(db, session.userId);
  if (!controls.running || controls.emergencyStop) {
    return { action: "HOLD" as const, reason: "AI stopped", executable: false as const };
  }
  const { market } = await getBrokerSnapshot(session, symbol);
  const current = await getAIControls(db, session.userId);
  if (!current.running || current.emergencyStop || current.revision !== controls.revision) {
    return { action: "HOLD" as const, reason: "AI controls changed", executable: false as const };
  }
  const native = {provider:"mt5" as const,symbol:market.symbol,observedAt:market.observedAt,
    candles:market.candles,volumeType:market.volumeType,quote:{kind:"bid_ask" as const,bid:market.bid,ask:market.ask}};
  const scans = await scanAdvisors(native);
  const afterAdvisors = await getAIControls(db, session.userId);
  if (!afterAdvisors.running || afterAdvisors.emergencyStop || afterAdvisors.revision !== current.revision) {
    return { action: "HOLD" as const, reason: "AI controls changed", executable: false as const };
  }
  const consensus = nativeConsensus(native,current.enabledAgentIds);
  const advisors = {...scans, consensus: advisoryConsensus(consensus.candidates, scans.dayTrader.action, scans.kronos.status === "ready" ? scans.kronos.action as "BUY" | "SELL" | "HOLD" : null)};
  if(consensus.action==="HOLD") return {action:"HOLD" as const,reason:consensus.reason,consensus,advisors,executable:false as const};
  if(advisors.consensus.action!==consensus.action)
    return {action:"HOLD" as const,reason:"Expanded advisor consensus does not confirm native signal",consensus,advisors,executable:false as const};
  const fresh=await getBridgeMarket(symbol);
  if(JSON.stringify(fresh.candles)!==JSON.stringify(market.candles))
    return {action:"HOLD" as const,reason:"Market candles changed during analysis",consensus,advisors,executable:false as const};
  const side=consensus.action==="BUY"?"buy":"sell";
  const plan=await nativeRiskPlan({...native,observedAt:fresh.observedAt,candles:fresh.candles,quote:{kind:"bid_ask",bid:fresh.bid,ask:fresh.ask}},side);
  if(!plan.allowed)return {action:"HOLD" as const,reason:plan.reason,consensus,advisors,executable:false as const};
  const checked=await checkBridgeOrder({symbol,side,volume:plan.volume,stopLoss:plan.stopLoss,takeProfit:plan.takeProfit});
  const risk=await getBridgeAccountRisk();
  const costs=Number(process.env.AI_ESTIMATED_COSTS_PER_LOT)*plan.volume;
  if(checked.currency!==risk.currency||checked.entry!==plan.entry||!validateBrokerEstimate({margin:checked.margin,loss:checked.estimatedStopLoss,freeMargin:risk.freeMargin,riskBudget:Math.min(plan.riskBudget,risk.equity*0.02-risk.openRisk,Number(process.env.AI_DAILY_LOSS_LIMIT_ACCOUNT_CURRENCY)+Math.min(0,risk.dailyRealizedPnl)-risk.openRisk),costs})) return {action:"HOLD" as const,reason:"Broker risk changed",executable:false as const};
  const latest=await getAIControls(db,session.userId);
  if(!latest.running||latest.emergencyStop||latest.revision!==current.revision)return {action:"HOLD" as const,reason:"AI controls changed",executable:false as const};
  if (!session.loginid || session.provider !== "metatrader") throw new Error("Broker identity missing");
  const candleTime = market.candles[market.candles.length - 1].time;
  const signalKey = signalIdentity({userId:session.userId,accountId:session.loginid,provider:"metatrader",symbol,candleTime});
  const candidate = {signalKey,candleTime,controlsRevision:latest.revision,order:{symbol,side:side as "buy"|"sell",volume:plan.volume,stopLoss:plan.stopLoss,takeProfit:plan.takeProfit}};
  // Native bridge is demo-only. Never spend API credits.
  return { action: "HOLD" as const, advisoryAction: consensus.action,
    reason: "Native and expanded advisor consensus confirmed; subject to execution authorization",
    analysisSource: "local" as const, consensus, advisors, plan, checked, candidate, executable: false as const };
}
