import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getBridgeAccount, getBridgeMarket, checkBridgeOrder } from "@/lib/mt5BridgeServer";
import { nativeRiskPlan } from "@/lib/execution/nativeRiskPlan";
import { nativeConsensus } from "@/lib/agents/nativeConsensus";
import { advisoryConsensus } from "@/lib/agents/advisoryConsensus";
import { scanAdvisors } from "@/lib/agents/scanAdvisors";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const reply = (body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
  let session;
  try { session=await requireAuth(); } catch { return reply({error:"Sign in required"},401); }
  const owner=process.env.ZT_OWNER_USER_ID?.trim();
  if(!owner || owner!==process.env.MT5_OWNER_USER_ID?.trim() || session.userId!==owner || session.provider!=="metatrader" || session.accountType!=="demo" || session.tradingMode!=="demo") return reply({error:"Verified owner demo account required"},403);
  const params=new URL(request.url).searchParams;
  const symbol=params.get("symbol")??"", side=params.get("side");
  if(!/^[A-Za-z0-9._-]{1,32}$/.test(symbol) || (side!=="buy" && side!=="sell")) return reply({error:"Unsupported symbol or direction"},400);
  try {
    const account=await getBridgeAccount();
    if(account.accountType!=="demo" || account.login!==process.env.MT5_LOGIN?.trim() || ![account.login,"MT5-"+account.login].includes(session.loginid??"")) return reply({error:"Broker identity mismatch"},403);
    const market=await getBridgeMarket(symbol);
    const native={provider:"mt5" as const,symbol:market.symbol,observedAt:market.observedAt,candles:market.candles,volumeType:market.volumeType,quote:{kind:"bid_ask" as const,bid:market.bid,ask:market.ask}};
    const advisors=await scanAdvisors(native);
    const fresh=await getBridgeMarket(symbol);
    const quote={bid:fresh.bid,ask:fresh.ask,observedAt:fresh.observedAt};
    const evidence={...native,observedAt:fresh.observedAt,candles:fresh.candles,quote:{kind:"bid_ask" as const,bid:fresh.bid,ask:fresh.ask}};
    const local=nativeConsensus(native,["momentum","reverter","breakout","strategy","risk","stopLoss","stopWin"]);
    const consensus=advisoryConsensus(local.candidates,advisors.dayTrader.action,advisors.kronos.status==="ready"?advisors.kronos.action as "BUY"|"SELL"|"HOLD":null);
    const base={symbol,side,quote,consensus,inputLastTimestamp:market.candles.at(-1)?.time,analysisTimeframe:"1m",balance:account.balance,equity:account.equity,currency:account.currency,advisors,executable:false};
    if(fresh.candles.at(-1)?.time!==market.candles.at(-1)?.time) return reply({error:"New candle arrived; refresh analysis",executable:false},409);
    if(!(process.env.ZT_WORKER_SYMBOLS??"").split(",").map(s=>s.trim()).includes(symbol)) return reply({...base,reason:"Analysis only; instrument not enabled for execution"});
    try {
      const plan=await nativeRiskPlan(evidence,side);
      if(!plan.allowed) return reply({...base,plan,reason:plan.reason});
      const checked=await checkBridgeOrder({symbol,side,volume:plan.volume,stopLoss:plan.stopLoss,takeProfit:plan.takeProfit});
      const manualEnabled=process.env.MT5_MANUAL_EXECUTION_ENABLED==="true"&&process.env.MT5_DEMO_EXECUTION==="true"&&process.env.REAL_TRADING_ENABLED==="false";
      return reply({...base,plan,checked,manualEnabled,reason:manualEnabled?"Review and confirm demo order":"Manual execution disabled"});
    } catch { return reply({...base,reason:"Broker risk evidence or configuration unavailable"}); }
  } catch { return reply({error:"Fresh broker market or analysis unavailable",executable:false},503); }
}
