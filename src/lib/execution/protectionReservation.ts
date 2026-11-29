import "server-only";
import {randomUUID} from "node:crypto";
import type {PrismaClient} from "@prisma/client";
type Scope={userId:string;accountId:string;server:string;positionId:string;ticket:string;symbol:string;volume:number;side:"buy"|"sell";previousSL:number;targetSL:number;takeProfit:number;instanceId:string;generation:bigint;revision:bigint};
function enabled(userId:string){return process.env.MT5_AUTO_PROTECTION_ENABLED==="true"&&process.env.MT5_DEMO_EXECUTION==="true"&&process.env.REAL_TRADING_ENABLED==="false"&&userId===process.env.ZT_OWNER_USER_ID?.trim();}
export async function reserveProtection(db:PrismaClient,s:Scope){
 if(!enabled(s.userId)||s.accountId!==process.env.MT5_LOGIN?.trim()||s.server!==process.env.MT5_SERVER?.trim()||!s.symbol||![s.positionId,s.ticket].every(v=>/^[1-9][0-9]{0,19}$/.test(v)&&BigInt(v)<BigInt(2)**BigInt(64))||![s.volume,s.previousSL,s.targetSL,s.takeProfit].every(v=>Number.isFinite(v)&&v>0)||!((s.side==="buy"&&s.targetSL>s.previousSL)||(s.side==="sell"&&s.targetSL<s.previousSL)))return null;
 const id=randomUUID();
 const rows=await db.$queryRaw<{id:string}[]>`
 INSERT INTO private.position_protection_authorizations(id,user_id,account_id,broker_server,position_id,position_ticket,symbol,volume,side,previous_sl,target_sl,take_profit,worker_instance_id,worker_generation,controls_revision,expires_at)
 SELECT ${id}::uuid,c.user_id,${s.accountId},${s.server},${s.positionId},${s.ticket},${s.symbol},${s.volume}::numeric,${s.side},${s.previousSL}::numeric,${s.targetSL}::numeric,${s.takeProfit}::numeric,l.instance_id,l.generation,c.revision,LEAST(l.expires_at,clock_timestamp()+interval '15 seconds')
 FROM private.ai_controls c JOIN private.worker_leases l ON l.user_id=c.user_id
 WHERE c.user_id=${s.userId}::uuid AND c.running AND NOT c.emergency_stop AND c.revision=${s.revision}
 AND c.enabled_agent_ids @> ARRAY['risk','stopLoss','stopWin']::text[]
 AND l.instance_id=${s.instanceId}::uuid AND l.generation=${s.generation} AND l.expires_at>clock_timestamp()
 FOR UPDATE OF c,l ON CONFLICT DO NOTHING RETURNING id::text`;
 return rows[0]?.id??null;
}
export async function consumeProtection(db:PrismaClient,userId:string,id:string){
 if(!enabled(userId))return false;
 return await db.$executeRaw`UPDATE private.position_protection_authorizations r SET status='submitting'
 FROM private.ai_controls c,private.worker_leases l
 WHERE r.id=${id}::uuid AND r.user_id=${userId}::uuid AND r.account_id=${process.env.MT5_LOGIN?.trim()??""} AND r.broker_server=${process.env.MT5_SERVER?.trim()??""}
 AND r.status='reserved' AND r.expires_at>clock_timestamp()
 AND c.user_id=r.user_id AND l.user_id=r.user_id AND c.running AND NOT c.emergency_stop AND c.revision=r.controls_revision
 AND c.enabled_agent_ids @> ARRAY['risk','stopLoss','stopWin']::text[]
 AND l.instance_id=r.worker_instance_id AND l.generation=r.worker_generation AND l.expires_at>clock_timestamp()`===1;
}
