import { createHash } from "node:crypto";

export function signalIdentity(input: {
  userId: string; accountId: string; provider: "metatrader" | "deriv";
  symbol: string; candleTime: number;
}) {
  if (!input.userId.trim() || !input.accountId.trim() ||
      !["metatrader","deriv"].includes(input.provider) ||
      !/^[A-Za-z0-9._-]{1,32}$/.test(input.symbol) ||
      !Number.isSafeInteger(input.candleTime) || input.candleTime <= 0 ||
      input.candleTime + 60000 > Date.now())
    throw new Error("Invalid closed candle signal identity");
  return createHash("sha256").update(JSON.stringify([
    "m1-v1",input.userId,input.provider,input.accountId,input.symbol,input.candleTime
  ])).digest("hex");
}
