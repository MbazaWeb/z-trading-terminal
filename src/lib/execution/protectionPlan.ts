export interface ProtectionInput {
  ticket: string;
  identifier: string;
  symbol: string;
  side: "buy" | "sell";
  entry: number;
  bid: number;
  ask: number;
  stopLoss: number;
  takeProfit: number;
  initialRiskDistance: number;
  tickSize: number;
  minStopDistance: number;
  quoteAgeMs: number;
}

export function calculateProtectionTarget(
  input: ProtectionInput,
  breakEvenCostDistance: number,
): number | null {
  const values = [
    input.entry,
    input.bid,
    input.ask,
    input.stopLoss,
    input.takeProfit,
    input.initialRiskDistance,
    input.tickSize,
    input.minStopDistance,
    input.quoteAgeMs,
    breakEvenCostDistance,
  ];
  if (
    values.some((value) => !Number.isFinite(value)) ||
    input.entry <= 0 ||
    input.bid <= 0 ||
    input.ask < input.bid ||
    input.stopLoss <= 0 ||
    input.takeProfit <= 0 ||
    input.initialRiskDistance <= 0 ||
    input.tickSize <= 0 ||
    input.minStopDistance < 0 ||
    input.quoteAgeMs < 0 ||
    input.quoteAgeMs > 5000 ||
    breakEvenCostDistance < 0
  ) {
    return null;
  }

  const sign = input.side === "buy" ? 1 : -1;
  const price = sign === 1 ? input.bid : input.ask;
  const gain = sign * (price - input.entry);
  if (gain < input.initialRiskDistance) return null;

  const breakEven = input.entry + sign * breakEvenCostDistance;
  const desired =
    gain < 2 * input.initialRiskDistance
      ? breakEven
      : sign === 1
        ? Math.max(breakEven, price - input.initialRiskDistance)
        : Math.min(breakEven, price + input.initialRiskDistance);
  const distance = Math.max(input.minStopDistance + input.tickSize, input.tickSize);
  const bounded =
    sign === 1 ? Math.min(desired, price - distance) : Math.max(desired, price + distance);
  const target =
    (sign === 1 ? Math.floor(bounded / input.tickSize) : Math.ceil(bounded / input.tickSize)) *
    input.tickSize;

  if (
    sign * (target - input.stopLoss) < input.tickSize * 0.999999 ||
    sign * (target - breakEven) < -input.tickSize * 1e-8
  ) {
    return null;
  }
  return target;
}
