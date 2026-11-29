import {NextResponse} from "next/server";
import {requireAuth} from "@/lib/auth/session";
import {db} from "@/lib/db";
import {getBridgeAccount} from "@/lib/mt5BridgeServer";
import {buildPerformanceFeedback} from "@/lib/agents/performanceFeedback";
import {z} from "zod";
import type {AgentOutcome} from "@/lib/agents/agentPerformance";
import type {LossEvidence} from "@/lib/agents/lossAnalysis";
import {reportSheets,xlsx,pdf} from "@/lib/reports/performanceReport";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 try{
 const s=await requireAuth();
 if(!s.userId||s.userId!==process.env.ZT_OWNER_USER_ID?.trim()||s.userId!==process.env.MT5_OWNER_USER_ID?.trim()||s.provider!=="metatrader"||s.accountType!=="demo"||s.tradingMode!=="demo")return reply({error:"Verified owner demo required"},403);
 const a=await getBridgeAccount();
 if(![a.login,"MT5-"+a.login].includes(s.loginid??""))return reply({error:"Account mismatch"},403);
 const rows=await db.$queryRaw<{id:string;strategy:string;currency:string;net:string;settledAt:Date;evidence:unknown;decision:unknown}[]>`
 SELECT p.position_id AS id,p.strategy,p.currency,p.net_pnl::text AS net,p.settled_at AS "settledAt",p.evidence,
 (SELECT CASE WHEN count(*)=1 THEN (jsonb_agg(r.decision_evidence)->0) ELSE NULL END FROM private.execution_reservations r
 WHERE r.user_id=p.user_id AND r.account_id=p.account_id AND r.provider='metatrader' AND r.status='confirmed'
 AND r.broker_order_id=p.evidence->>'entryOrderId' AND r.decision_evidence->>'server'=p.broker_server
 AND r.order_payload->>'symbol'=p.symbol AND r.order_payload->>'side'=p.evidence->>'entrySide'
 AND r.order_payload->'volume'=p.evidence->'entryVolume' AND r.created_at<=p.opened_at) AS decision
 FROM private.position_performance p WHERE p.user_id=${s.userId}::uuid AND account_id=${a.login} AND broker_server=${a.server}
 ORDER BY settled_at DESC,position_id DESC LIMIT 1001`;
 const trades=rows.slice(0,1000).map(r=>({id:r.id,strategy:r.strategy,currency:r.currency,netPnl:Number(r.net),settledAt:r.settledAt.getTime()}));
 if(new URL(request.url).searchParams.get("format")==="csv"){
 const cell=(v:unknown)=>{let t=String(v??"");if(/^[\s]*[=+@-]|^[\t\r\n]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"';};
 const csv=[["Position","Strategy","Currency","Net P&L","Settlement UTC"],...rows.slice(0,1000).map(r=>[r.id,r.strategy,r.currency,r.net,r.settledAt.toISOString()])].map(r=>r.map(cell).join(",")).join("\r\n");
 return new Response("\uFEFF"+csv,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":"attachment; filename=verified-performance.csv","Cache-Control":"no-store","X-Report-Truncated":String(rows.length>1000)}});
 }
 const agentOutcomes:AgentOutcome[]=[],losses:{positionKey:string;evidence:LossEvidence}[]=[];
 const settlement=z.object({status:z.literal("confirmed"),completePosition:z.literal(true),entrySide:z.enum(["buy","sell"]).optional(),amounts:z.object({profit:z.number().finite(),commission:z.number().finite(),swap:z.number().finite(),fee:z.number().finite()}),brokerExitReason:z.number().int()});
 const decision=z.object({version:z.literal(1),strategy:z.literal("NATIVE_EXPANDED_CONSENSUS"),advisors:z.object({consensus:z.object({votes:z.array(z.object({strategy:z.string().min(1),action:z.enum(["BUY","SELL","HOLD"])})).min(1)})}),checked:z.object({estimatedStopLoss:z.number().positive().finite(),currency:z.string()})});
 for(const r of rows.slice(0,1000)){
 const e=settlement.safeParse(r.evidence);if(!e.success)continue;
 const d=decision.safeParse(r.decision),side=e.data.entrySide==="buy"?"BUY":e.data.entrySide==="sell"?"SELL":null;
 const votes=d.success&&r.strategy===d.data.strategy&&side?d.data.advisors.consensus.votes:[];
 const unique=new Set(votes.map(v=>v.strategy)).size===votes.length;
 const risk=d.success&&votes.length&&d.data.checked.currency===r.currency?d.data.checked.estimatedStopLoss:null;
 if(side&&unique)for(const v of votes)agentOutcomes.push({agent:v.strategy,positionKey:r.id,currency:r.currency,vote:v.action,executedSide:side,netPnl:Number(r.net),initialRisk:risk,confirmed:true,attributed:true});
 const amounts=e.data.amounts;
 losses.push({positionKey:r.id,evidence:{confirmed:true,completePosition:true,netPnl:Number(r.net),grossProfit:amounts.profit,commission:amounts.commission,swap:amounts.swap,fee:amounts.fee,exitReason:e.data.brokerExitReason===4?"STOP_LOSS":e.data.brokerExitReason===5?"TAKE_PROFIT":"OTHER",...(risk!==null?{initialRisk:risk}:{}),...(votes.length&&unique?{consensus:votes.filter(v=>v.action===side).length/votes.length,opposingVotes:votes.filter(v=>v.action!=="HOLD"&&v.action!==side).length}:{})}});
 }
 const feedback=buildPerformanceFeedback({trades,agentOutcomes,losses});
 const format=new URL(request.url).searchParams.get("format");
 if(format==="xlsx"||format==="pdf"){
 const sheets=reportSheets(trades,feedback,rows.length>1000);
 const bytes=format==="xlsx"?xlsx(sheets):pdf(sheets);
 return new Response(new Uint8Array(bytes),{headers:{"Content-Type":format==="xlsx"?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"application/pdf","Content-Disposition":"attachment; filename=verified-performance."+format,"Cache-Control":"no-store"}});
 }
 return reply({feedback,sampleSize:trades.length,truncated:rows.length>1000,agentEvidenceAvailable:agentOutcomes.length>0,lossEvidenceAvailable:losses.length>0});
 }catch{return reply({error:"Verified performance unavailable"},503);}
}
