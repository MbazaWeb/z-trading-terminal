import type { PrismaClient } from "@prisma/client";

// Requires a private worker_leases table; callers must stop on lease loss.
// Lease ownership alone is not authorization to submit broker orders.
export async function claimWorkerLease(db: PrismaClient, userId: string, instanceId: string) {
  const rows = await db.$queryRaw<{generation:bigint}[]>`
    INSERT INTO private.worker_leases(user_id, instance_id, expires_at, heartbeat_at)
    VALUES (${userId}::uuid, ${instanceId}::uuid, now() + interval '120 seconds', now())
    ON CONFLICT (user_id) DO UPDATE SET instance_id=EXCLUDED.instance_id,
      expires_at=EXCLUDED.expires_at, heartbeat_at=now(),
      generation=private.worker_leases.generation+1
    WHERE private.worker_leases.expires_at <= now()
    RETURNING generation`;
  return rows[0]?.generation.toString() ?? null;
}
export async function renewWorkerLease(db: PrismaClient,userId:string,instanceId:string,generation:string) {
  return (await db.$executeRaw`
    UPDATE private.worker_leases SET expires_at=now()+interval '120 seconds', heartbeat_at=now()
    WHERE user_id=${userId}::uuid AND instance_id=${instanceId}::uuid
      AND generation=${BigInt(generation)} AND expires_at>now()`) === 1;
}
export async function releaseWorkerLease(db: PrismaClient,userId:string,instanceId:string,generation:string) {
  await db.$executeRaw`UPDATE private.worker_leases SET expires_at=now()
    WHERE user_id=${userId}::uuid AND instance_id=${instanceId}::uuid AND generation=${BigInt(generation)}`;
}

export async function assertWorkerLease(db: PrismaClient, userId: string, instanceId: string, generation: string) {
  if (!/^[1-9][0-9]{0,18}$/.test(generation)) throw new Error("Invalid worker generation");
  const rows = await db.$queryRaw<{owned:boolean}[]>`
    SELECT EXISTS (
      SELECT 1 FROM private.worker_leases
      WHERE user_id=${userId}::uuid AND instance_id=${instanceId}::uuid
      AND generation=${BigInt(generation)} AND expires_at>clock_timestamp()
    ) AS owned`;
  if (rows[0]?.owned !== true) throw new Error("Worker ownership lost");
}
