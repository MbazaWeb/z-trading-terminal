import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { getBridgeAccount } from "@/lib/mt5BridgeServer";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 try{
 const s=await requireAuth();
 if(!s.userId||s.userId!==process.env.ZT_OWNER_USER_ID?.trim()||s.userId!==process.env.MT5_OWNER_USER_ID?.trim()||s.provider!=="metatrader"||s.accountType!=="demo"||s.tradingMode!=="demo")return reply({error:"Verified owner demo required"},403);
 const a=await getBridgeAccount();
 if(![a.login,"MT5-"+a.login].includes(s.loginid??""))return reply({error:"Account mismatch"},403);
 const rows=await db.$queryRaw<{id:string;symbol:string;status:string;reason:string;evidence:unknown;createdAt:Date}[]>`
 SELECT id::text,symbol,status,reason,evidence,created_at AS "createdAt"
 FROM private.ai_decision_events WHERE user_id=${s.userId}::uuid AND account_id=${a.login}
 ORDER BY created_at DESC,id DESC LIMIT 500`;
 if(new URL(request.url).searchParams.get("format")==="csv"){
 const cell=(v:unknown)=>{let t=String(v??"");if(/^[\s]*[=+@-]|^[\t\r\n]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"';};
 const csv=[["Time","Market","Status","Reason","Advisor evidence"],...rows.map(r=>[r.createdAt.toISOString(),r.symbol,r.status,r.reason,JSON.stringify(r.evidence)])].map(r=>r.map(cell).join(",")).join("\r\n");
 return new Response(csv,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":"attachment; filename=ai-decisions.csv","Cache-Control":"no-store"}});
 }
 return reply({rows,limit:500});
 }catch{return reply({error:"Decision history unavailable"},503);}
}
