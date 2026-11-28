import "server-only";
import type { PrismaClient } from "@prisma/client";
import type { SessionData } from "@/lib/auth/session";
import { runWorkerCycle } from "./workerCycle";
import { runWorkerScheduler } from "./workerScheduler";

import { randomUUID } from "node:crypto";
import { claimWorkerLease, renewWorkerLease, releaseWorkerLease } from "./workerLease";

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
  if (!options.session.userId || options.session.userId !== process.env.ZT_OWNER_USER_ID?.trim())
    throw new Error("Worker owner not authorized");
  active = true;
  const instance = randomUUID();
  const abort = new AbortController();
  const stop = () => abort.abort();
  options.signal.addEventListener("abort", stop, {once:true});
  if (options.signal.aborted) stop();
  let generation: string | null = null;
  try {
    generation = await claimWorkerLease(options.db, options.session.userId, instance);
    if (!generation) throw new Error("Worker lease unavailable");
    const epoch = generation;
    await runWorkerScheduler({
      signal: abort.signal,
      intervalMs: 45000,
      onError: options.onError,
      cycle: async () => {
        try {
          if (!await renewWorkerLease(options.db, options.session.userId, instance, epoch))
            throw new Error("Worker lease lost");
        } catch (error) {
          abort.abort();
          throw error;
        }
        const result = await runWorkerCycle(options.db, options.session, options.symbols);
        options.onStatus(result);
      }
    });
  } finally {
    options.signal.removeEventListener("abort", stop);
    try {
      if (generation) await releaseWorkerLease(options.db, options.session.userId, instance, generation);
    } finally {
      active = false;
    }
  }
}
