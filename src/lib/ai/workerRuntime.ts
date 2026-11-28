import { PrismaClient } from "@prisma/client";
import { getBridgeAccount, warmBridgeAuthorization } from "@/lib/mt5BridgeServer";
import { runWorkerService } from "./workerService";

export async function startWorker(signal: AbortSignal) {
  if (process.env.ZT_WORKER_ENABLED !== "true" ||
      process.env.REAL_TRADING_ENABLED !== "false" ||
      process.env.MT5_DEMO_EXECUTION === "true")
    throw new Error("Analysis-only worker configuration required");
  const userId = process.env.ZT_OWNER_USER_ID?.trim();
  const loginid = process.env.MT5_LOGIN?.trim();
  if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId) || !loginid)
    throw new Error("Owner and broker identity required");
  const symbols = [...new Set((process.env.ZT_WORKER_SYMBOLS ?? "").split(",").map(s=>s.trim()).filter(Boolean))];
  if (!symbols.length || symbols.length > 10 || symbols.some(s=>! /^[A-Za-z0-9._-]{1,32}$/.test(s)))
    throw new Error("Configure one to ten broker symbols");
  const account = await getBridgeAccount();
  if (account.login !== loginid) throw new Error("Broker identity mismatch");
  const db = new PrismaClient();
  try {
    await runWorkerService({
      db, signal, symbols,
      prepareAuthorization: async () => { await warmBridgeAuthorization(); },
      session: {userId,loginid,provider:"metatrader",accountType:"demo",tradingMode:"demo",issuedAt:new Date().toISOString()},
      onStatus: status => console.log(JSON.stringify({event:"worker-cycle",status})),
      onError: (error) => {
        const message = error instanceof Error ? error.message : "Unknown error";
        const safe = message.replace(/(?:postgres(?:ql)?|https?):\/\/[^\s"'<>]+/gi, "[redacted URL]");
        console.error(JSON.stringify({event:"worker-cycle-error",name:error instanceof Error ? error.name : "Error",message:safe.slice(0,500)}));
      }
    });
  } finally { await db.$disconnect(); }
}
