import { describe, expect, it } from "vitest";
import { MarketDataError, marketDataErrorResponse } from "../errors";

describe("market data error mapping", () => {
  it("maps registry and provider failures to consistent HTTP responses", () => {
    expect(
      marketDataErrorResponse(new MarketDataError("UNKNOWN_SYMBOL", "Unknown")),
    ).toMatchObject({
      status: 404,
      body: { code: "UNKNOWN_SYMBOL", error: "Unknown" },
    });
    expect(
      marketDataErrorResponse(
        new MarketDataError("PROVIDER_UNAVAILABLE", "Provider offline"),
      ),
    ).toMatchObject({
      status: 503,
      body: { code: "PROVIDER_UNAVAILABLE", error: "Provider offline" },
    });
  });

  it("does not expose raw non-market errors as successful responses", () => {
    expect(marketDataErrorResponse(new Error("network down"))).toMatchObject({
      status: 503,
      body: { code: "PROVIDER_UNAVAILABLE", error: "network down" },
    });
  });
});
