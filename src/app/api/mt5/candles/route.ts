import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getBridgeAccount,getBridgeCandles } from "@/lib/mt5BridgeServer";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
 let s;try{s=await requireAuth();}catch{return reply({error:"Sign in first"},401);}
 const owner=process.env.ZT_OWNER_USER_ID?.trim();
 if(!owner||owner!==process.env.MT5_OWNER_USER_ID?.trim()||s.userId!==owner||s.provider!=="metatrader"||s.accountType!=="demo"||s.tradingMode!=="demo")return reply({error:"Select verified MT5 demo account"},403);
 const q=new URL(request.url).searchParams;
 const symbol=q.get("symbol")??"",interval=(q.get("interval")??"1m").toLowerCase(),limit=Number(q.get("limit")??150);
 if(!/^[A-Za-z0-9._-]{1,32}$/.test(symbol)||!["1m","5m","15m","30m","1h","4h","1d","1w"].includes(interval)||!Number.isInteger(limit)||limit<1||limit>1000)return reply({error:"Unsupported chart request"},400);
 try{
 const a=await getBridgeAccount();
 if(![a.login,"MT5-"+a.login].includes(s.loginid??""))return reply({error:"Account mismatch"},403);
 return reply(await getBridgeCandles(symbol,interval,limit));
 }catch{return reply({error:"Broker historical candles unavailable"},503);}
}
