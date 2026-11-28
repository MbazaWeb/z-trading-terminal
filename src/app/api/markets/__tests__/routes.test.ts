import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { GET as getCandles } from "../candles/route";
import { GET as getSymbols } from "../symbols/route";
import { GET as getTicker } from "../ticker/route";

describe("market data routes", () => {
  it("rejects unsupported intervals before calling a provider", async () => {
    const response = await getCandles(
      new Request(
        "http://localhost/api/markets/candles?symbol=BTCUSDT&interval=3m",
      ),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_QUERY" });
  });

  it("returns public symbols without provider routing details", async () => {
    const response = await getSymbols(
      new Request("http://localhost/api/markets/symbols"),
    );
    const symbols = (await response.json()) as Array<Record<string, unknown>>;
    expect(symbols.some((symbol) => symbol.id === "AAPL")).toBe(true);
    expect(symbols.every((symbol) => !("provider" in symbol))).toBe(true);
    expect(symbols.every((symbol) => !("providerSymbol" in symbol))).toBe(true);
  });

  it("returns a consistent unknown-symbol response", async () => {
    const response = await getTicker(
      new Request("http://localhost/api/markets/ticker?symbol=NOT_REAL"),
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "UNKNOWN_SYMBOL" });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
