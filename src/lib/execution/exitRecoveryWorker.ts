import "server-only";
import type {PrismaClient} from "@prisma/client";
import {bridgeRequest} from "@/lib/mt5BridgeServer";
import {synchronizeExitSettlement} from "./exitSettlement";
import {z} from "zod";
export async function recoverExitSettlements(db:PrismaClient,userId:string,accountId:string,server:string,signal:AbortSignal){
 if(userId!==process.env.ZT_OWNER_USER_ID?.trim()||accountId!==process.env.MT5_LOGIN?.trim()||server!==process.env.MT5_SERVER?.trim()||process.env.REAL_TRADING_ENABLED!=="false")throw new Error("Recovery scope mismatch");
 // A reserved authorization has not been consumed for transport.
 // Atomic status predicate prevents retirement of a concurrently consumed row.
 await db.$executeRaw`
 UPDATE private.position_exit_authorizations SET status='rejected'
 WHERE user_id=${userId}::uuid AND account_id=${accountId} AND broker_server=${server}
 AND status='reserved' AND broker_deal_id IS NULL AND expires_at<=clock_timestamp()`;
 const rows=await db.$queryRaw<{id:string;status:string}[]>`
 SELECT r.id::text,r.status FROM private.position_exit_authorizations r
 LEFT JOIN private.exit_settlements s ON s.authorization_id=r.id
 WHERE r.user_id=${userId}::uuid AND r.account_id=${accountId} AND r.broker_server=${server}
 AND r.status IN ('submitting','unknown','confirmed') AND s.authorization_id IS NULL
 ORDER BY r.created_at LIMIT 20`;
 for(const row of rows){
 if(signal.aborted)throw new Error("Recovery stopped");
 const raw=await bridgeRequest<unknown>("/exit-settlement",row.id);
 const result=z.object({authorizationId:z.literal(row.id),status:z.enum(["confirmed","unresolved"])}).parse(raw);
 if(result.status==="confirmed")await synchronizeExitSettlement(db,userId,raw);
 }
 const pending=await db.$queryRaw<{blocked:boolean}[]>`SELECT EXISTS(SELECT 1 FROM private.position_exit_authorizations WHERE user_id=${userId}::uuid AND account_id=${accountId} AND broker_server=${server} AND status IN ('reserved','submitting','unknown')) AS blocked`;
 if(pending[0]?.blocked!==false)throw new Error("Unresolved exit authorization; new worker orders paused");
}
