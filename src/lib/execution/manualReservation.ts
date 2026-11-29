import "server-only";
import type { PrismaClient } from "@prisma/client";
import { randomUUID, createHash } from "node:crypto";

export async function reserveManualOrder(db: PrismaClient, scope:{userId:string;accountId:string}, confirmationId:string, order:{symbol:string;side:"buy"|"sell";volume:number;stopLoss:number;takeProfit:number}) {
 if(process.env.REAL_TRADING_ENABLED!=="false" || process.env.MT5_DEMO_EXECUTION!=="true" || process.env.MT5_MANUAL_EXECUTION_ENABLED!=="true" || process.env.ZT_OWNER_USER_ID!==scope.userId || process.env.MT5_LOGIN!==scope.accountId) throw new Error("Manual demo execution disabled");
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(confirmationId)||!/^[A-Za-z0-9._-]{1,32}$/.test(order.symbol)||!["buy","sell"].includes(order.side)||![order.volume,order.stopLoss,order.takeProfit].every(n=>Number.isFinite(n)&&n>0)) throw new Error("Invalid manual confirmation");
 const id=randomUUID(), signal=createHash("sha256").update("manual:"+confirmationId).digest("hex");
 const payload=JSON.stringify({symbol:order.symbol,side:order.side,volume:order.volume,stopLoss:order.stopLoss,takeProfit:order.takeProfit});
 return db.$transaction(async tx=>{
 const rows=await tx.$queryRaw<{id:string}[]>`
 INSERT INTO private.execution_reservations(id,user_id,provider,account_id,signal_key,status,authorization_kind,controls_revision,order_payload,authorization_expires_at)
 SELECT ${id}::uuid,c.user_id,'metatrader',${scope.accountId},${signal},'submitting','manual',c.revision,${payload}::jsonb,clock_timestamp()+interval '15 seconds'
 FROM private.ai_controls c WHERE c.user_id=${scope.userId}::uuid AND NOT c.emergency_stop
 FOR UPDATE OF c ON CONFLICT DO NOTHING RETURNING id`;
 if(rows.length!==1)throw new Error("Duplicate confirmation, unresolved order or emergency stop");
 return rows[0].id;
 });
}
