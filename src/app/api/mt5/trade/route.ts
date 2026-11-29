import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { getBridgeAccount,getBridgeMarket,checkBridgeOrder,submitBridgeDemoOrder,warmBridgeAuthorization } from "@/lib/mt5BridgeServer";
import { nativeConsensus } from "@/lib/agents/nativeConsensus";
import { advisoryConsensus } from "@/lib/agents/advisoryConsensus";
import { scanAdvisors } from "@/lib/agents/scanAdvisors";
import { nativeRiskPlan } from "@/lib/execution/nativeRiskPlan";
import { reserveManualOrder } from "@/lib/execution/manualReservation";
import { transitionOrder } from "@/lib/execution/orderReservation";

const positive=z.number().finite().positive();
const schema=z.object({confirmationId:z.uuid(),symbol:z.string().regex(/^[A-Za-z0-9._-]{1,32}$/),side:z.enum(["buy","sell"]),volume:positive,stopLoss:positive,takeProfit:positive,confirmed:z.literal(true)}).strict();
export async function POST(request:Request){
 const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 if(request.headers.get("origin")!==new URL(request.url).origin)return reply({error:"Invalid origin"},403);
 let session;
 try{session=await requireAdmin();}catch{return reply({error:"Access denied"},403);}
 if(session.provider!=="metatrader"||session.accountType!=="demo"||session.tradingMode!=="demo"||session.userId!==process.env.MT5_OWNER_USER_ID||process.env.MT5_MANUAL_EXECUTION_ENABLED!=="true"||process.env.MT5_DEMO_EXECUTION!=="true"||process.env.REAL_TRADING_ENABLED!=="false")return reply({error:"Manual demo execution disabled"},403);
 let parsed;
 try{const raw=await request.text();if(raw.length>4096)return reply({error:"Request too large"},413);parsed=schema.parse(JSON.parse(raw));}catch{return reply({error:"Invalid confirmation"},400);}
 const {confirmationId,symbol,side,volume,stopLoss,takeProfit}=parsed;
 if(!(process.env.ZT_WORKER_SYMBOLS??"").split(",").map(s=>s.trim()).includes(symbol))return reply({error:"Instrument not enabled for execution"},403);
 const order={symbol,side,volume,stopLoss,takeProfit};
 let id:string|undefined;
 const scope={userId:session.userId,provider:"metatrader" as const,accountId:process.env.MT5_LOGIN??""};
 try{
 const account=await getBridgeAccount();
 if(!account.tradeAllowed||account.login!==scope.accountId||![account.login,"MT5-"+account.login].includes(session.loginid??""))return reply({error:"Broker identity or trading permission unavailable"},403);
 await warmBridgeAuthorization();
 const initial=await getBridgeMarket(symbol);
 const native={provider:"mt5" as const,symbol,observedAt:initial.observedAt,candles:initial.candles,volumeType:initial.volumeType,quote:{kind:"bid_ask" as const,bid:initial.bid,ask:initial.ask}};
 const advisors=await scanAdvisors(native);
 const local=nativeConsensus(native,["momentum","reverter","breakout","strategy","risk","stopLoss","stopWin"]);
 const consensus=advisoryConsensus(local.candidates,advisors.dayTrader.action,advisors.kronos.status==="ready"?advisors.kronos.action as "BUY"|"SELL"|"HOLD":null);
 if(consensus.action!==side.toUpperCase())return reply({error:"Server consensus does not support this direction",consensus},409);
 const market=await getBridgeMarket(symbol);
 if(JSON.stringify(market.candles)!==JSON.stringify(initial.candles))return reply({error:"Market candles changed; refresh analysis"},409);
 const plan=await nativeRiskPlan({provider:"mt5",symbol,observedAt:market.observedAt,candles:market.candles,volumeType:market.volumeType,quote:{kind:"bid_ask",bid:market.bid,ask:market.ask}},side);
 if(!plan.allowed||plan.volume!==volume||plan.stopLoss!==stopLoss||plan.takeProfit!==takeProfit)return reply({error:"Risk plan changed; refresh and confirm again"},409);
 await checkBridgeOrder(order);
 id=await reserveManualOrder(db,scope,confirmationId,order);
 const result=await submitBridgeDemoOrder({...order,requestId:id});
 if(result.status==="confirmed"){
 await transitionOrder(db,scope,id,"submitting","confirmed",result.brokerOrderId);
 return reply({status:"confirmed",id,brokerOrderId:result.brokerOrderId});
 }
 await transitionOrder(db,scope,id,"submitting","unknown");
 return reply({status:"unknown",id},202);
 }catch{
 if(id){try{await transitionOrder(db,scope,id,"submitting","unknown");}catch{/* Preserve unresolved reservation for recovery. */}return reply({status:"unknown",id},202);}
 return reply({error:"Order not authorized; refresh broker setup or check unresolved orders"},409);
 }
}
