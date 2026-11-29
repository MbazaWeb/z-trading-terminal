import "server-only";
import type {PrismaClient} from "@prisma/client";
import {z} from "zod";
const id=z.string().regex(/^[1-9][0-9]{0,19}$/);
const money=z.number().finite();
const schema=z.object({status:z.literal("confirmed"),completePosition:z.literal(true),account:z.string(),server:z.string(),positionId:id,symbol:z.string().min(1),currency:z.string().min(1),entryDealId:id,entryOrderId:id,entrySide:z.enum(['buy','sell']),entryVolume:z.number().positive().finite(),dealId:id,exitDealIds:z.array(id).min(1),netPnl:money,amounts:z.object({profit:money,commission:money,swap:money,fee:money}),openedAt:z.number().int().positive(),settledAt:z.number().int().positive(),durationMs:z.number().int().nonnegative(),brokerExitReason:z.number().int()});
export async function persistPositionPerformance(db:PrismaClient,userId:string,raw:unknown){
 const e=schema.parse(raw);
 if(userId!==process.env.ZT_OWNER_USER_ID?.trim()||e.account!==process.env.MT5_LOGIN?.trim()||e.server!==process.env.MT5_SERVER?.trim()||process.env.REAL_TRADING_ENABLED!=="false")throw new Error("Performance scope mismatch");
 if(e.settledAt> Date.now()||e.settledAt-e.openedAt!==e.durationMs||e.exitDealIds.at(-1)!==e.dealId||new Set(e.exitDealIds).size!==e.exitDealIds.length||e.exitDealIds.includes(e.entryDealId)||Math.abs(Object.values(e.amounts).reduce((a,b)=>a+b,0)-e.netPnl)>1e-8)throw new Error("Inconsistent settlement evidence");
 const matches=await db.$queryRaw<{id:string;decision:unknown}[]>`
 SELECT id::text,decision_evidence AS decision FROM private.execution_reservations
 WHERE user_id=${userId}::uuid AND provider='metatrader' AND account_id=${e.account}
 AND status='confirmed' AND broker_order_id=${e.entryOrderId}
 AND decision_evidence->>'server'=${e.server}
 AND order_payload->>'symbol'=${e.symbol} AND order_payload->>'side'=${e.entrySide}
 AND order_payload->'volume'=to_jsonb(${e.entryVolume}::numeric)
 AND created_at<=${new Date(e.openedAt)}
 LIMIT 2`;
 const decisionSchema=z.object({version:z.literal(1),strategy:z.literal("NATIVE_EXPANDED_CONSENSUS")});
 const parsed=decisionSchema.safeParse(matches.length===1?matches[0].decision:null);
 const strategy=parsed.success?parsed.data.strategy:"UNATTRIBUTED";
 const n=await db.$executeRaw`
 INSERT INTO private.position_performance(user_id,account_id,broker_server,position_id,symbol,entry_deal_id,exit_deal_id,currency,net_pnl,opened_at,settled_at,evidence,strategy)
 VALUES(${userId}::uuid,${e.account},${e.server},${e.positionId},${e.symbol},${e.entryDealId},${e.dealId},${e.currency},${e.netPnl}::numeric,${new Date(e.openedAt)},${new Date(e.settledAt)},${JSON.stringify(e)}::jsonb,${strategy})
 ON CONFLICT(account_id,broker_server,position_id) DO UPDATE SET strategy=CASE WHEN position_performance.strategy='UNATTRIBUTED' THEN EXCLUDED.strategy ELSE position_performance.strategy END
 WHERE position_performance.user_id=EXCLUDED.user_id AND position_performance.evidence=EXCLUDED.evidence`;
 if(n!==1)throw new Error("Conflicting position settlement");
}
