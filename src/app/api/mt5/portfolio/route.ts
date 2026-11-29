import {NextResponse} from "next/server";
import {requireAuth} from "@/lib/auth/session";
import {getPortfolioMonitor} from "@/lib/mt5BridgeServer";
export const dynamic="force-dynamic";
export async function GET(){
 const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 try{
 const s=await requireAuth();
 if(!s.userId||s.userId!==process.env.ZT_OWNER_USER_ID?.trim()||s.userId!==process.env.MT5_OWNER_USER_ID?.trim()||s.provider!=="metatrader"||s.accountType!=="demo"||s.tradingMode!=="demo")return reply({error:"Verified demo account required"},403);
 const p=await getPortfolioMonitor();
 if(![p.login,"MT5-"+p.login].includes(s.loginid??""))return reply({error:"Account mismatch"},403);
 const daily=Number(process.env.AI_DAILY_LOSS_LIMIT_ACCOUNT_CURRENCY);
 const remaining=p.risk&&Number.isFinite(daily)&&daily>0?Math.max(0,Math.min(p.equity*0.02,daily+Math.min(0,p.risk.dailyRealizedPnl))-p.risk.openRisk):null;
 return reply({...p,remainingRiskBeforeCosts:remaining});
 }catch{return reply({error:"Portfolio monitoring unavailable"},503);}
}
