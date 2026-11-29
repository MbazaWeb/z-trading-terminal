import { describe, expect, it } from "vitest";
import { calculateProtectionTarget, type ProtectionInput } from "./protectionPlan";

const position: ProtectionInput = {
  ticket: "123",
  identifier: "456",
  symbol: "EURUSD",
  side: "buy",
  entry: 1.1,
  bid: 1.1051,
  ask: 1.1052,
  stopLoss: 1.09,
  takeProfit: 1.12,
  initialRiskDistance: 0.005,
  tickSize: 0.0001,
  minStopDistance: 0.0002,
  quoteAgeMs: 200,
};

describe("calculateProtectionTarget", () => {
  it("moves a qualifying position to break-even plus costs on a tick boundary", () => {
    expect(calculateProtectionTarget(position, 0.0002)).toBeCloseTo(1.1002, 10);
  });

  it("trails a position after it reaches two times initial risk", () => {
    expect(
      calculateProtectionTarget({ ...position, bid: 1.1111, ask: 1.1112 }, 0.0002),
    ).toBeCloseTo(1.1061, 10);
  });

  it("does not plan when quotes are stale or the risk threshold is unmet", () => {
    expect(calculateProtectionTarget({ ...position, quoteAgeMs: 5001 }, 0)).toBeNull();
    expect(calculateProtectionTarget({ ...position, bid: 1.104 }, 0)).toBeNull();
  });

  it("does not loosen protection or cross break-even", () => {
    expect(
      calculateProtectionTarget({ ...position, stopLoss: 1.101 }, 0.0002),
    ).toBeNull();
    expect(calculateProtectionTarget(position, 0.02)).toBeNull();
  });
});
