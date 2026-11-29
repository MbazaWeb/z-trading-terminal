import "server-only";
import type { PrismaClient } from "@prisma/client";
import {
  getPositionProtectionInputs,
  getPositionProtectionSettlement,
  getPortfolioMonitor,
  autoProtectPosition,
} from "@/lib/mt5BridgeServer";
import { getAIControls } from "./controlStore";
import { reserveProtection, consumeProtection } from "@/lib/execution/protectionReservation";
import { calculateProtectionTarget } from "@/lib/execution/protectionPlan";

type WorkerFence = { instanceId: string; generation: string; signal: AbortSignal };

export async function recoverProtectionAuthorizations(
  db: PrismaClient,
  userId: string,
  accountId: string,
  server: string,
  signal: AbortSignal,
) {
  await db.$executeRaw`
    UPDATE private.position_protection_authorizations SET status='rejected'
    WHERE user_id=${userId}::uuid AND account_id=${accountId} AND broker_server=${server}
    AND status='reserved' AND expires_at<=clock_timestamp()`;
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id::text FROM private.position_protection_authorizations
    WHERE user_id=${userId}::uuid AND account_id=${accountId} AND broker_server=${server}
    AND status IN ('submitting','unknown')
    ORDER BY created_at LIMIT 100`;
  for (const row of rows) {
    if (signal.aborted) throw new Error("Protection recovery stopped");
    const result = await getPositionProtectionSettlement(row.id);
    if (result.status === "confirmed") {
      const updated = await db.$executeRaw`
        UPDATE private.position_protection_authorizations SET status='confirmed'
        WHERE id=${row.id}::uuid AND user_id=${userId}::uuid AND status IN ('submitting','unknown')`;
      if (updated !== 1) throw new Error("Protection settlement persistence failed");
    }
  }
  const pending = await db.$queryRaw<{ blocked: boolean }[]>`
    SELECT EXISTS(
      SELECT 1 FROM private.position_protection_authorizations
      WHERE user_id=${userId}::uuid AND account_id=${accountId} AND broker_server=${server}
      AND status IN ('reserved','submitting','unknown')
    ) AS blocked`;
  if (pending[0]?.blocked !== false) {
    throw new Error("Unresolved protection authorization; new worker orders paused");
  }
}

export async function collectAutomaticProtection(
  db: PrismaClient,
  userId: string,
  accountId: string,
  server: string,
  fence: WorkerFence,
) {
  if (
    process.env.MT5_AUTO_PROTECTION_ENABLED !== "true" ||
    process.env.MT5_DEMO_EXECUTION !== "true" ||
    process.env.REAL_TRADING_ENABLED !== "false"
  ) {
    return;
  }
  const [controls, inputs, portfolio] = await Promise.all([
    getAIControls(db, userId),
    getPositionProtectionInputs(),
    getPortfolioMonitor(),
  ]);
  if (
    !controls.running ||
    controls.emergencyStop ||
    !["risk", "stopLoss", "stopWin"].every((id) => controls.enabledAgentIds.includes(id)) ||
    inputs.login !== accountId ||
    inputs.server !== server ||
    portfolio.login !== accountId ||
    portfolio.server !== server
  ) {
    return;
  }
  const costDistance = Number(process.env.MT5_BREAK_EVEN_COST_DISTANCE);
  for (const input of inputs.positions) {
    if (fence.signal.aborted) return;
    const position = portfolio.positions.find(
      (candidate) =>
        candidate.identifier === input.identifier &&
        candidate.ticket === input.ticket &&
        candidate.symbol === input.symbol &&
        candidate.side === input.side &&
        candidate.volume > 0 &&
        candidate.stopLoss === input.stopLoss &&
        candidate.takeProfit === input.takeProfit,
    );
    if (!position || !position.quoteFresh) continue;
    const targetSL = calculateProtectionTarget(input, costDistance);
    if (targetSL === null) continue;
    const authorizationId = await reserveProtection(db, {
      userId,
      accountId,
      server,
      positionId: input.identifier,
      ticket: input.ticket,
      symbol: input.symbol,
      volume: position.volume,
      side: input.side,
      previousSL: input.stopLoss,
      targetSL,
      takeProfit: input.takeProfit,
      instanceId: fence.instanceId,
      generation: BigInt(fence.generation),
      revision: BigInt(controls.revision),
    });
    if (!authorizationId) continue;
    if (fence.signal.aborted || !(await consumeProtection(db, userId, authorizationId))) {
      await db.$executeRaw`
        UPDATE private.position_protection_authorizations SET status='rejected'
        WHERE id=${authorizationId}::uuid AND user_id=${userId}::uuid AND status='reserved'`;
      continue;
    }

    try {
      if (fence.signal.aborted) throw new Error("Protection worker stopped");
      const outcome = await autoProtectPosition(input.ticket, input.identifier, authorizationId);
      if (outcome.status === "hold") {
        const updated = await db.$executeRaw`
          UPDATE private.position_protection_authorizations SET status='rejected'
          WHERE id=${authorizationId}::uuid AND user_id=${userId}::uuid AND status='submitting'`;
        if (updated !== 1) throw new Error("Protection hold persistence failed");
        continue;
      }
      if (outcome.status !== "confirmed") throw new Error("Protection outcome unknown");
      if (
        Math.abs(outcome.stopLoss - targetSL) > input.tickSize * 1e-8 ||
        outcome.takeProfit !== input.takeProfit
      ) {
        throw new Error("Broker protection confirmation did not match authorization");
      }
      const updated = await db.$executeRaw`
        UPDATE private.position_protection_authorizations SET status='confirmed'
        WHERE id=${authorizationId}::uuid AND user_id=${userId}::uuid AND status='submitting'`;
      if (updated !== 1) throw new Error("Protection confirmation persistence failed");
      console.log(JSON.stringify({ event: "protection-confirmed", symbol: input.symbol, ticket: input.ticket }));
    } catch (error) {
      await db.$executeRaw`
        UPDATE private.position_protection_authorizations SET status='unknown'
        WHERE id=${authorizationId}::uuid AND user_id=${userId}::uuid AND status='submitting'`;
      throw error;
    }
  }
}
