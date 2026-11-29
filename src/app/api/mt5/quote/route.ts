import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { bridgeRequest,getBridgeAccount } from "@/lib/mt5BridgeServer";
import { z } from "zod";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
 let s;try{s=await requireAuth();}catch{return reply({error:"Sign in first"},401);}
 const owner=process.env.ZT_OWNER_USER_ID?.trim();
 if(!owner||owner!==process.env.MT5_OWNER_USER_ID?.trim()||s.userId!==owner||s.provider!=="metatrader"||s.accountType!=="demo"||s.tradingMode!=="demo")return reply({error:"Select verified MT5 demo account"},403);
 const symbol=new URL(request.url).searchParams.get("symbol")??"";
 if(!/^[A-Za-z0-9._-]{1,32}$/.test(symbol))return reply({error:"Invalid symbol"},400);
 try{
 const a=await getBridgeAccount();
 if(![a.login,"MT5-"+a.login].includes(s.loginid??""))return reply({error:"Account mismatch"},403);
 const p=z.number().finite().positive();
 const q=z.object({symbol:z.literal(symbol),bid:p,ask:p,time:z.number().int().positive()}).parse(await bridgeRequest<unknown>("/tick",symbol));
 const observedAt=q.time*1000;
 if(q.ask<q.bid||observedAt>Date.now())throw new Error("Invalid quote");
 return reply({...q,observedAt,fresh:Date.now()-observedAt<=60000,executable:false});
 }catch{return reply({error:"Broker quote unavailable"},503);}
}
