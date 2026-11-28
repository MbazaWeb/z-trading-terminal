import { describe, expect, it } from "vitest";
import { isMarketOpen } from "../hours";

describe("market hours", () => {
  it("keeps crypto open all week", () => {
    expect(isMarketOpen("crypto", new Date("2026-03-08T03:00:00Z"))).toBe(true);
  });

  it("closes forex over the weekend and opens Sunday evening ET", () => {
    expect(isMarketOpen("forex", new Date("2026-03-07T17:00:00Z"))).toBe(false);
    expect(isMarketOpen("forex", new Date("2026-03-08T22:00:00Z"))).toBe(true);
  });

  it("applies NYSE weekday session hours", () => {
    expect(isMarketOpen("stock", new Date("2026-03-09T14:00:00Z"))).toBe(true);
    expect(isMarketOpen("stock", new Date("2026-03-09T22:00:00Z"))).toBe(false);
  });
});
