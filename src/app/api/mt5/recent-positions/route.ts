import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { bridgeRequest, getBridgeAccount } from "@/lib/mt5BridgeServer";
import { z } from "zod";
export const dynamic="force-dynamic";
export async function GET(){
 const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 let s;try{s=await requireAuth();}catch{return reply({error:"Sign in to view your trades"},401);}
 const owner=process.env.ZT_OWNER_USER_ID?.trim();
 if(!owner||owner!==process.env.MT5_OWNER_USER_ID?.trim()||s.userId!==owner||s.provider!=="metatrader"||s.accountType!=="demo"||s.tradingMode!=="demo")return reply({error:"Select verified MT5 demo account"},403);
 try{
 const a=await getBridgeAccount();
 if(![a.login,"MT5-"+a.login].includes(s.loginid??""))return reply({error:"Account mismatch"},403);
 const data=z.object({login:z.literal(a.login),server:z.literal(a.server),currency:z.literal(a.currency),historyDays:z.literal(30),rows:z.array(z.object({id:z.string(),stopLoss:z.number().finite().nonnegative().optional(),takeProfit:z.number().finite().nonnegative().optional(),positionTicket:z.string().regex(/^[1-9][0-9]{0,19}$/).optional(),symbol:z.string(),side:z.enum(["buy","sell"]),volume:z.number().positive(),openedAt:z.number().int().positive(),closedAt:z.number().int().positive().nullable(),status:z.enum(["open","closed"]),pnl:z.number().finite()}).refine(r=>r.status==="open"?r.closedAt===null:r.closedAt!==null&&r.closedAt>=r.openedAt)).max(100)}).parse(await bridgeRequest<unknown>("/recent-positions"));
 return reply({...data,protectEnabled:process.env.MT5_MANUAL_PROTECTION_ENABLED==="true"&&process.env.MT5_DEMO_EXECUTION==="true"&&process.env.REAL_TRADING_ENABLED==="false",closeEnabled:process.env.MT5_MANUAL_CLOSE_ENABLED==='true'&&process.env.MT5_DEMO_EXECUTION==='true'&&process.env.REAL_TRADING_ENABLED==='false'});
 }catch{return reply({error:"Broker trade history unavailable"},503);}
}
