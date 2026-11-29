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
  prepareAuthorization?: (fence:{instanceId:string;generation:string;signal:AbortSignal}) => Promise<void>;
  onStatus: (status: Awaited<ReturnType<typeof runWorkerCycle>>) => void | Promise<void>;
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
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let pending: Promise<void> | undefined;
  try {
    generation = await claimWorkerLease(options.db, options.session.userId, instance);
    if (!generation) throw new Error("Worker lease unavailable");
    const epoch = generation;
    heartbeat = setInterval(() => {
      if (pending || abort.signal.aborted) return;
      pending = (async () => {
        try {
          if (!await renewWorkerLease(options.db, options.session.userId, instance, epoch))
            throw new Error("Worker heartbeat lost");
        } catch (error) {
          abort.abort();
          options.onError(error);
        }
      })().finally(() => { pending = undefined; });
    }, 30000);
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
        if (options.prepareAuthorization) await options.prepareAuthorization({instanceId:instance,generation:epoch,signal:abort.signal});
        if (abort.signal.aborted) return;
        const result = await runWorkerCycle(options.db, options.session, options.symbols, {instanceId:instance,generation:epoch,signal:abort.signal});
        if (!abort.signal.aborted) await options.onStatus(result);
      }
    });
  } finally {
    abort.abort();
    if (heartbeat) clearInterval(heartbeat);
    options.signal.removeEventListener("abort", stop);
    try {
      await pending;
      if (generation) await releaseWorkerLease(options.db, options.session.userId, instance, generation);
    } finally {
      active = false;
    }
  }
}
