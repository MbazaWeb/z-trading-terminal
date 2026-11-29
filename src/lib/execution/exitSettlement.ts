import "server-only";
import type {PrismaClient} from "@prisma/client";
import {z} from "zod";
const evidence=z.object({status:z.literal("confirmed"),authorizationId:z.string().uuid(),login:z.string(),server:z.string(),positionId:z.string(),positionTicket:z.string(),symbol:z.string(),volume:z.number().finite().positive(),dealId:z.string().regex(/^[1-9][0-9]*$/),closingDealNet:z.number().finite(),currency:z.string().regex(/^[A-Z]{3,8}$/),settledAt:z.number().int().positive()});
export async function synchronizeExitSettlement(db:PrismaClient,userId:string,raw:unknown){
 const e=evidence.parse(raw);
 if(userId!==process.env.ZT_OWNER_USER_ID?.trim()||e.login!==process.env.MT5_LOGIN?.trim()||e.server!==process.env.MT5_SERVER?.trim()||e.settledAt>Date.now())throw new Error("Settlement scope mismatch");
 await db.$transaction(async tx=>{
 const rows=await tx.$queryRaw<{id:string}[]>`
 SELECT id::text FROM private.position_exit_authorizations
 WHERE id=${e.authorizationId}::uuid AND user_id=${userId}::uuid AND account_id=${e.login}
 AND broker_server=${e.server} AND position_id=${e.positionId} AND position_ticket=${e.positionTicket}
 AND symbol=${e.symbol} AND volume=${e.volume}::numeric AND status IN ('submitting','unknown','confirmed')
 AND (broker_deal_id IS NULL OR broker_deal_id=${e.dealId})
 AND created_at<=${new Date(e.settledAt)} FOR UPDATE`;
 if(rows.length!==1)throw new Error("Settlement authorization mismatch");
 const changed=await tx.$executeRaw`
 INSERT INTO private.exit_settlements(authorization_id,account_id,broker_server,broker_deal_id,closing_deal_net,currency,settled_at)
 VALUES(${e.authorizationId}::uuid,${e.login},${e.server},${e.dealId},${e.closingDealNet}::numeric,${e.currency},${new Date(e.settledAt)})
 ON CONFLICT(authorization_id) DO UPDATE SET authorization_id=EXCLUDED.authorization_id
 WHERE exit_settlements.broker_deal_id=EXCLUDED.broker_deal_id AND exit_settlements.account_id=EXCLUDED.account_id
 AND exit_settlements.broker_server=EXCLUDED.broker_server AND exit_settlements.closing_deal_net=EXCLUDED.closing_deal_net
 AND exit_settlements.currency=EXCLUDED.currency AND exit_settlements.settled_at=EXCLUDED.settled_at`;
 if(changed!==1)throw new Error("Conflicting settlement evidence");
 await tx.$executeRaw`UPDATE private.position_exit_authorizations SET status='confirmed',broker_deal_id=${e.dealId} WHERE id=${e.authorizationId}::uuid`;
 });
}
