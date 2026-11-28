import { describe, expect, it } from "vitest";
import { formatMarketPrice, marketPriceDecimals } from "@/lib/format";

describe("market price formatting", () => {
  it("uses configured tick precision", () => {
    expect(marketPriceDecimals(1.1, { id: "EURUSD", assetClass: "forex", tickSize: 0.00001 })).toBe(5);
    expect(formatMarketPrice(1.1, { id: "EURUSD", assetClass: "forex", tickSize: 0.00001 })).toBe("1.10000");
  });

  it("uses three decimals for JPY forex pairs without tick metadata", () => {
    expect(formatMarketPrice(150.2, { id: "USDJPY", assetClass: "forex" })).toBe("150.200");
  });
});
