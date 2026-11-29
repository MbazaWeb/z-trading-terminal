import "server-only";
import {randomUUID} from "node:crypto";
import type {PrismaClient} from "@prisma/client";
type ExitScope={userId:string;accountId:string;server:string;positionId:string;ticket:string;symbol:string;volume:number;side:"buy"|"sell";instanceId:string;generation:bigint;revision:bigint;candleTime:number};
export async function reserveExit(db:PrismaClient,s:ExitScope){
 if(process.env.MT5_AUTO_EXIT_ENABLED!=="true"||process.env.MT5_DEMO_EXECUTION!=="true"||process.env.REAL_TRADING_ENABLED!=="false")return null;
 if(s.userId!==process.env.ZT_OWNER_USER_ID?.trim()||s.accountId!==process.env.MT5_LOGIN?.trim()||s.server!==process.env.MT5_SERVER?.trim()||!Number.isFinite(s.volume)||s.volume<=0||!Number.isSafeInteger(s.candleTime)||s.candleTime%60000!==0||!["buy","sell"].includes(s.side))return null;
 const id=randomUUID(), opposite=s.side==="buy"?"SELL":"BUY";
 const rows=await db.$queryRaw<{id:string}[]>`
 INSERT INTO private.position_exit_authorizations(id,user_id,account_id,broker_server,position_id,position_ticket,symbol,volume,worker_instance_id,worker_generation,controls_revision,candle_time,reason,expires_at)
 SELECT ${id}::uuid,c.user_id,${s.accountId},${s.server},${s.positionId},${s.ticket},${s.symbol},${s.volume}::numeric,l.instance_id,l.generation,c.revision,${BigInt(s.candleTime)},'Persistent opposing consensus',LEAST(l.expires_at,clock_timestamp()+interval '15 seconds')
 FROM private.ai_controls c JOIN private.worker_leases l ON l.user_id=c.user_id
 WHERE c.user_id=${s.userId}::uuid AND c.running AND NOT c.emergency_stop AND c.revision=${s.revision}
 AND c.enabled_agent_ids @> ARRAY['risk','stopLoss','stopWin']::text[]
 AND l.instance_id=${s.instanceId}::uuid AND l.generation=${s.generation} AND l.expires_at>clock_timestamp()
 AND ${BigInt(s.candleTime)} BETWEEN (extract(epoch FROM clock_timestamp())*1000)::bigint-120000 AND (extract(epoch FROM clock_timestamp())*1000)::bigint-60000
 AND (SELECT count(*) FROM private.position_exit_signals e WHERE e.user_id=c.user_id AND e.account_id=${s.accountId} AND e.position_id=${s.positionId} AND e.symbol=${s.symbol}
 AND e.candle_time IN (${BigInt(s.candleTime)},${BigInt(s.candleTime-60000)},${BigInt(s.candleTime-120000)})
 AND e.action=${opposite} AND e.confidence>=0.8 AND e.agreeing_strategies>=3 AND e.opposing_strategies=0)=3
 FOR UPDATE OF c,l ON CONFLICT DO NOTHING RETURNING id::text`;
 return rows[0]?.id??null;
}
export async function consumeExit(db:PrismaClient,userId:string,id:string){
 if(process.env.MT5_AUTO_EXIT_ENABLED!=="true"||process.env.MT5_DEMO_EXECUTION!=="true"||process.env.REAL_TRADING_ENABLED!=="false"||userId!==process.env.ZT_OWNER_USER_ID?.trim())return false;
 return (await db.$executeRaw`UPDATE private.position_exit_authorizations r SET status='submitting'
 FROM private.ai_controls c,private.worker_leases l
 WHERE r.id=${id}::uuid AND r.user_id=${userId}::uuid AND r.status='reserved' AND r.expires_at>clock_timestamp()
 AND c.user_id=r.user_id AND l.user_id=r.user_id AND c.running AND NOT c.emergency_stop AND c.revision=r.controls_revision
 AND c.enabled_agent_ids @> ARRAY['risk','stopLoss','stopWin']::text[]
 AND l.instance_id=r.worker_instance_id AND l.generation=r.worker_generation AND l.expires_at>clock_timestamp()`)===1;
}
