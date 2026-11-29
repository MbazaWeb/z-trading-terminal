import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { bridgeRequest,getBridgeAccount } from "@/lib/mt5BridgeServer";
import { z } from "zod";
export const dynamic="force-dynamic";
export async function GET(){
 const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 let s;try{s=await requireAuth();}catch{return reply({error:"Sign in first"},401);}
 const owner=process.env.ZT_OWNER_USER_ID?.trim();
 if(!owner||owner!==process.env.MT5_OWNER_USER_ID?.trim()||s.userId!==owner||s.provider!=="metatrader"||s.accountType!=="demo"||s.tradingMode!=="demo")return reply({error:"Select verified MT5 demo account"},403);
 try{
 const a=await getBridgeAccount();
 if(![a.login,"MT5-"+a.login].includes(s.loginid??""))return reply({error:"Account mismatch"},403);
 const data=z.object({symbols:z.array(z.object({symbol:z.string().min(1),description:z.string(),minVolume:z.number().finite().nonnegative(),maxVolume:z.number().finite().nonnegative(),volumeStep:z.number().finite().nonnegative(),contractSize:z.number().finite().nonnegative(),tickSize:z.number().finite().nonnegative(),tradeMode:z.number().int()}))}).parse(await bridgeRequest<unknown>("/symbols"));
 const configured=new Set((process.env.ZT_WORKER_SYMBOLS??"").split(",").map(v=>v.trim()));
 return reply({server:a.server,symbols:data.symbols.map(v=>({...v,configuredForAnalysis:configured.has(v.symbol)}))});
 }catch{return reply({error:"Broker instrument discovery unavailable"},503);}
}
