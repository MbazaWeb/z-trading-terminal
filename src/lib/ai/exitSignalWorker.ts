import "server-only";
import type {PrismaClient} from "@prisma/client";
import {getBridgeMarket,getPortfolioMonitor} from "@/lib/mt5BridgeServer";
import {nativeConsensus} from "@/lib/agents/nativeConsensus";
import {scanAdvisors} from "@/lib/agents/scanAdvisors";
import {advisoryConsensus} from "@/lib/agents/advisoryConsensus";
import {evaluatePositionExit,type ExitSignal} from "@/lib/agents/positionExit";
import {getAIControls} from "./controlStore";
export async function collectExitSignals(db:PrismaClient,userId:string,accountId:string,signal:AbortSignal){
 const portfolio=await getPortfolioMonitor();
 if(portfolio.login!==accountId)throw new Error("Exit account mismatch");
 const controls=await getAIControls(db,userId);
 const daily=Number(process.env.AI_DAILY_LOSS_LIMIT_ACCOUNT_CURRENCY);
 for(const p of portfolio.positions){
 if(signal.aborted)return;
 try{
 const m=await getBridgeMarket(p.symbol);
 const native={provider:"mt5" as const,symbol:m.symbol,observedAt:m.observedAt,candles:m.candles,volumeType:m.volumeType,quote:{kind:"bid_ask" as const,bid:m.bid,ask:m.ask}};
 const base=nativeConsensus(native,controls.enabledAgentIds);
 const scans=await scanAdvisors(native);
 const expanded=advisoryConsensus(base.candidates,scans.dayTrader.action,scans.kronos.status==="ready"?scans.kronos.action:null);
 const fresh=await getBridgeMarket(p.symbol);
 if(JSON.stringify(m.candles)!==JSON.stringify(fresh.candles)||signal.aborted)continue;
 const latest=await getAIControls(db,userId);
 if(latest.revision!==controls.revision)continue;
 const action=base.action===expanded.action?expanded.action:"HOLD";
 const agreeing=action==="BUY"?expanded.buys:action==="SELL"?expanded.sells:expanded.holds;
 const opposing=action==="BUY"?expanded.sells:action==="SELL"?expanded.buys:expanded.buys+expanded.sells;
 const confidence=expanded.votes.length?agreeing/expanded.votes.length:0;
 const candleTime=m.candles[m.candles.length-1].time;
 await db.$executeRaw`INSERT INTO private.position_exit_signals(user_id,account_id,position_id,symbol,candle_time,action,confidence,agreeing_strategies,opposing_strategies)
 VALUES (${userId}::uuid,${accountId},${p.identifier},${p.symbol},${BigInt(candleTime)},${action},${confidence},${agreeing},${opposing}) ON CONFLICT DO NOTHING`;
 const rows=await db.$queryRaw<(Omit<ExitSignal,"candleTime">&{candleTime:bigint})[]>`SELECT candle_time AS "candleTime",action,confidence,agreeing_strategies AS "agreeingStrategies",opposing_strategies AS "opposingStrategies" FROM private.position_exit_signals WHERE user_id=${userId}::uuid AND account_id=${accountId} AND position_id=${p.identifier} AND symbol=${p.symbol} ORDER BY candle_time DESC LIMIT 3`;
 const remaining=portfolio.risk&&daily>0?Math.min(portfolio.equity*.02,daily+Math.min(0,portfolio.risk.dailyRealizedPnl))-portfolio.risk.openRisk:NaN;
 // Position direction must come from broker evidence, never inferred from votes.
 const decision=evaluatePositionExit({side:p.side,now:Date.now(),quoteAgeMs:Date.now()-fresh.observedAt,signals:rows.reverse().map(r=>({...r,candleTime:Number(r.candleTime)})),riskAvailable:!!portfolio.risk,remainingRisk:remaining,protected:p.protected});
 console.log(JSON.stringify({event:"exit-advisory",symbol:p.symbol,position:p.identifier,decision}));
 }catch{console.error(JSON.stringify({event:"exit-evidence-unavailable",symbol:p.symbol}));}
 }
}
