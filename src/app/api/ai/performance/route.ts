import {NextResponse} from "next/server";
import {requireAuth} from "@/lib/auth/session";
import {db} from "@/lib/db";
import {getBridgeAccount} from "@/lib/mt5BridgeServer";
import {buildPerformanceFeedback} from "@/lib/agents/performanceFeedback";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 try{
 const s=await requireAuth();
 if(!s.userId||s.userId!==process.env.ZT_OWNER_USER_ID?.trim()||s.userId!==process.env.MT5_OWNER_USER_ID?.trim()||s.provider!=="metatrader"||s.accountType!=="demo"||s.tradingMode!=="demo")return reply({error:"Verified owner demo required"},403);
 const a=await getBridgeAccount();
 if(![a.login,"MT5-"+a.login].includes(s.loginid??""))return reply({error:"Account mismatch"},403);
 const rows=await db.$queryRaw<{id:string;strategy:string;currency:string;net:string;settledAt:Date}[]>`
 SELECT position_id AS id,strategy,currency,net_pnl::text AS net,settled_at AS "settledAt"
 FROM private.position_performance WHERE user_id=${s.userId}::uuid AND account_id=${a.login} AND broker_server=${a.server}
 ORDER BY settled_at DESC,position_id DESC LIMIT 1001`;
 const trades=rows.slice(0,1000).map(r=>({id:r.id,strategy:r.strategy,currency:r.currency,netPnl:Number(r.net),settledAt:r.settledAt.getTime()}));
 if(new URL(request.url).searchParams.get("format")==="csv"){
 const cell=(v:unknown)=>{let t=String(v??"");if(/^[\s]*[=+@-]|^[\t\r\n]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"';};
 const csv=[["Position","Strategy","Currency","Net P&L","Settlement UTC"],...rows.slice(0,1000).map(r=>[r.id,r.strategy,r.currency,r.net,r.settledAt.toISOString()])].map(r=>r.map(cell).join(",")).join("\r\n");
 return new Response("\uFEFF"+csv,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":"attachment; filename=verified-performance.csv","Cache-Control":"no-store","X-Report-Truncated":String(rows.length>1000)}});
 }
 return reply({feedback:buildPerformanceFeedback({trades,agentOutcomes:[],losses:[]}),sampleSize:trades.length,truncated:rows.length>1000,agentEvidenceAvailable:false,lossEvidenceAvailable:false});
 }catch{return reply({error:"Verified performance unavailable"},503);}
}
