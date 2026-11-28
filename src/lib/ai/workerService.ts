import "server-only";
import type { PrismaClient } from "@prisma/client";
import type { SessionData } from "@/lib/auth/session";
import { runWorkerCycle } from "./workerCycle";
import { runWorkerScheduler } from "./workerScheduler";

let active = false;

// Analysis only. A process-local guard is not a distributed worker lease.
export async function runWorkerService(options: {
  db: PrismaClient;
  session: SessionData;
  symbols: readonly string[];
  signal: AbortSignal;
  onStatus: (status: Awaited<ReturnType<typeof runWorkerCycle>>) => void;
  onError: (error: unknown) => void;
}) {
  if (process.env.ZT_WORKER_ENABLED !== "true") throw new Error("Worker disabled");
  if (active) throw new Error("Worker already active in this process");
  active = true;
  try {
    await runWorkerScheduler({
      signal: options.signal,
      intervalMs: 45000,
      onError: options.onError,
      cycle: async () => {
        const result = await runWorkerCycle(options.db, options.session, options.symbols);
        options.onStatus(result);
      }
    });
  } finally {
    active = false;
  }
}
