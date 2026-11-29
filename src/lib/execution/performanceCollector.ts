import "server-only";
import type {PrismaClient} from "@prisma/client";
import {bridgeRequest} from "@/lib/mt5BridgeServer";
import {persistPositionPerformance} from "./positionPerformance";
import {z} from "zod";
export async function collectPositionPerformance(db:PrismaClient,userId:string,account:string,server:string,signal:AbortSignal){
 if(userId!==process.env.ZT_OWNER_USER_ID?.trim()||account!==process.env.MT5_LOGIN?.trim()||server!==process.env.MT5_SERVER?.trim()||process.env.REAL_TRADING_ENABLED!=="false")throw new Error("Performance collection scope mismatch");
 const rows=await db.$queryRaw<{positionId:string;dealId:string}[]>`
 SELECT DISTINCT r.position_id AS "positionId",s.broker_deal_id AS "dealId"
 FROM private.position_exit_authorizations r JOIN private.exit_settlements s ON s.authorization_id=r.id
 LEFT JOIN private.position_performance p ON p.account_id=r.account_id AND p.broker_server=r.broker_server AND p.position_id=r.position_id
 WHERE r.user_id=${userId}::uuid AND r.account_id=${account} AND r.broker_server=${server} AND r.status='confirmed' AND p.position_id IS NULL
 ORDER BY r.position_id LIMIT 20`;
 for(const row of rows){
 if(signal.aborted)return;
 const raw=await bridgeRequest<unknown>("/position-settlement",row.positionId);
 const result=z.discriminatedUnion("status",[z.object({status:z.literal("unresolved"),positionId:z.literal(row.positionId)}),z.object({status:z.literal("confirmed"),positionId:z.literal(row.positionId),exitDealIds:z.array(z.string())})]).parse(raw);
 if(result.status==="confirmed"){
 if(!result.exitDealIds.includes(row.dealId))throw new Error("Position settlement lacks authorized exit deal");
 await persistPositionPerformance(db,userId,raw);
 }
 }
}
