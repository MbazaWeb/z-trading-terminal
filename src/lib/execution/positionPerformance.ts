import "server-only";
import type {PrismaClient} from "@prisma/client";
import {z} from "zod";
const id=z.string().regex(/^[1-9][0-9]{0,19}$/);
const money=z.number().finite();
const schema=z.object({status:z.literal("confirmed"),completePosition:z.literal(true),account:z.string(),server:z.string(),positionId:id,symbol:z.string().min(1),currency:z.string().min(1),entryDealId:id,dealId:id,exitDealIds:z.array(id).min(1),netPnl:money,amounts:z.object({profit:money,commission:money,swap:money,fee:money}),openedAt:z.number().int().positive(),settledAt:z.number().int().positive(),durationMs:z.number().int().nonnegative(),brokerExitReason:z.number().int()});
export async function persistPositionPerformance(db:PrismaClient,userId:string,raw:unknown){
 const e=schema.parse(raw);
 if(userId!==process.env.ZT_OWNER_USER_ID?.trim()||e.account!==process.env.MT5_LOGIN?.trim()||e.server!==process.env.MT5_SERVER?.trim()||process.env.REAL_TRADING_ENABLED!=="false")throw new Error("Performance scope mismatch");
 if(e.settledAt> Date.now()||e.settledAt-e.openedAt!==e.durationMs||e.exitDealIds.at(-1)!==e.dealId||new Set(e.exitDealIds).size!==e.exitDealIds.length||e.exitDealIds.includes(e.entryDealId)||Math.abs(Object.values(e.amounts).reduce((a,b)=>a+b,0)-e.netPnl)>1e-8)throw new Error("Inconsistent settlement evidence");
 const n=await db.$executeRaw`
 INSERT INTO private.position_performance(user_id,account_id,broker_server,position_id,symbol,entry_deal_id,exit_deal_id,currency,net_pnl,opened_at,settled_at,evidence)
 VALUES(${userId}::uuid,${e.account},${e.server},${e.positionId},${e.symbol},${e.entryDealId},${e.dealId},${e.currency},${e.netPnl}::numeric,${new Date(e.openedAt)},${new Date(e.settledAt)},${JSON.stringify(e)}::jsonb)
 ON CONFLICT(account_id,broker_server,position_id) DO UPDATE SET recorded_at=position_performance.recorded_at
 WHERE position_performance.user_id=EXCLUDED.user_id AND position_performance.evidence=EXCLUDED.evidence`;
 if(n!==1)throw new Error("Conflicting position settlement");
}
