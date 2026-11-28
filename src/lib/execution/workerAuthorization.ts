import "server-only";
import type { PrismaClient } from "@prisma/client";
import { assertWorkerLease } from "@/lib/ai/workerLease";
import { getAIControls } from "@/lib/ai/controlStore";
import { signalIdentity } from "./signalIdentity";

export async function authorizeWorkerCandidate(db: PrismaClient, input: {
 userId:string; accountId:string; instanceId:string; generation:string;
 signal:AbortSignal; controlsRevision:string; signalKey:string; symbol:string; candleTime:number;
}) {
 if (process.env.REAL_TRADING_ENABLED !== "false" ||
     process.env.MT5_DEMO_EXECUTION !== "true" ||
     input.userId !== process.env.ZT_OWNER_USER_ID?.trim() ||
     input.accountId !== process.env.MT5_LOGIN?.trim()) throw new Error("Execution disabled");
 const checkFreshness = () => {
   if (input.signal.aborted || Date.now()-input.candleTime>180000 ||
       signalIdentity({...input,provider:"metatrader"})!==input.signalKey)
     throw new Error("Candidate expired or invalid");
 };
 checkFreshness();
 await assertWorkerLease(db,input.userId,input.instanceId,input.generation);
 const controls = await getAIControls(db,input.userId);
 if (!controls.running || controls.emergencyStop || String(controls.revision)!==input.controlsRevision ||
     !["risk","stopLoss","stopWin"].every(id=>controls.enabledAgentIds.includes(id)))
   throw new Error("Execution controls changed");
 await assertWorkerLease(db,input.userId,input.instanceId,input.generation);
 checkFreshness();
 // Advisory authorization only: reservation and broker-side fencing are separate.
}
