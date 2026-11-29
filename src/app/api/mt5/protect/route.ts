import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import { getBridgeAccount } from "@/lib/mt5BridgeServer";

const ticket=z.string().regex(/^[1-9][0-9]{0,19}$/);
const schema=z.object({positionTicket:ticket,expectedIdentifier:ticket,stopLoss:z.number().finite().positive(),takeProfit:z.number().finite().positive(),confirmed:z.literal(true)}).strict();
export async function POST(request:Request){
 const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
 if(request.headers.get("origin")!==new URL(request.url).origin)return reply({error:"Invalid origin"},403);
 let session;
 try{session=await requireAdmin();}catch{return reply({error:"Access denied"},403);}
 if(session.provider!=="metatrader"||session.accountType!=="demo"||session.tradingMode!=="demo"||session.userId!==process.env.MT5_OWNER_USER_ID||process.env.MT5_MANUAL_PROTECTION_ENABLED!=="true"||process.env.MT5_DEMO_EXECUTION!=="true"||process.env.REAL_TRADING_ENABLED!=="false")return reply({error:"Manual protection modification disabled"},403);
 let input;
 try{const raw=await request.text();if(raw.length>2048)return reply({error:"Request too large"},413);input=schema.parse(JSON.parse(raw));}catch{return reply({error:"Invalid position confirmation"},400);}
 let sent=false;
 try{
 const account=await getBridgeAccount();
 if(!account.tradeAllowed||![account.login,"MT5-"+account.login].includes(session.loginid??""))return reply({error:"Broker account mismatch"},403);
 const base=new URL(process.env.MT5_BRIDGE_URL??"");
 const key=process.env.MT5_BRIDGE_KEY??"",execution=process.env.MT5_EXECUTION_KEY??"";
 if((base.protocol!=="https:"&&!(base.protocol==="http:"&&["localhost","127.0.0.1"].includes(base.hostname)))||key.length<32||execution.length<32||key===execution)throw new Error("Invalid bridge configuration");
 const url=new URL("/protect-demo",base);
 url.search=new URLSearchParams({positionTicket:input.positionTicket,expectedIdentifier:input.expectedIdentifier,stopLoss:String(input.stopLoss),takeProfit:String(input.takeProfit)}).toString();
 sent=true;
 const r=await fetch(url,{method:"POST",headers:{"X-Bridge-Key":key,"X-Execution-Key":execution},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!r.ok){if([400,401,403,409].includes(r.status))return reply({error:"Protection rejected; refresh position"},409);return reply({status:"unknown"},202);}
 const result=z.discriminatedUnion("status",[z.object({status:z.literal("confirmed"),positionTicket:z.literal(input.positionTicket),stopLoss:z.literal(input.stopLoss),takeProfit:z.literal(input.takeProfit)}),z.object({status:z.literal("unknown"),positionTicket:z.literal(input.positionTicket)})]).parse(await r.json());
 return reply(result,result.status==="confirmed"?200:202);
 }catch{return sent?reply({status:"unknown"},202):reply({error:"Broker unavailable"},503);}
}
