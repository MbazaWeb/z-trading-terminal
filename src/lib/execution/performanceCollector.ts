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

export async function collectBrokerHistory(db:PrismaClient,userId:string,account:string,server:string,signal:AbortSignal){
 if(userId!==process.env.ZT_OWNER_USER_ID?.trim()||account!==process.env.MT5_LOGIN?.trim()||server!==process.env.MT5_SERVER?.trim()||process.env.REAL_TRADING_ENABLED!=="false")throw new Error("History collection scope mismatch");
 const list=z.object({login:z.literal(account),server:z.literal(server),positionIds:z.array(z.string().regex(/^[1-9][0-9]{0,19}$/)).max(5000),truncated:z.boolean(),lookbackDays:z.literal(30)}).parse(await bridgeRequest<unknown>("/closed-position-identities"));
 const existing=await db.$queryRaw<{id:string}[]>`SELECT position_id AS id FROM private.position_performance WHERE user_id=${userId}::uuid AND account_id=${account} AND broker_server=${server} AND position_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(list.positionIds)}::jsonb))`;
 const known=new Set(existing.map(r=>r.id));
 const missing=[...new Set(list.positionIds)].filter(id=>!known.has(id));
 // Rotate the bounded batch so unsupported positions do not permanently starve later records.
 const offset=missing.length?Math.floor(Date.now()/45000)*20%missing.length:0;
 for(const id of [...missing.slice(offset),...missing.slice(0,offset)].slice(0,20)){
 if(signal.aborted)return;
 const raw=await bridgeRequest<unknown>("/position-settlement",id);
 const result=z.object({status:z.enum(["confirmed","unresolved"]),positionId:z.literal(id)}).parse(raw);
 if(result.status==="confirmed")await persistPositionPerformance(db,userId,raw);
 }
 if(list.truncated)console.warn("Broker history discovery truncated");
}
