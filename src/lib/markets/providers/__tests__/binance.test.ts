import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { clearMarketDataCache, getProviderBackoffMs } from "../../cache";
import { MarketDataError } from "../../errors";
import { getSymbol } from "../../registry";
import { binanceProvider } from "../binance";

afterEach(() => {
  vi.unstubAllGlobals();
  clearMarketDataCache();
});

describe("Binance provider", () => {
  it("maps documented kline arrays into normalized candles", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify([[1_700_000_000_000, "1", "3", "0.5", "2", "7"]]),
          { status: 200 },
        ),
      ),
    );
    const candles = await binanceProvider.fetchCandles(
      getSymbol("BTCUSDT"),
      "1m",
      100,
    );
    expect(candles).toEqual([
      {
        time: 1_700_000_000_000,
        open: 1,
        high: 3,
        low: 0.5,
        close: 2,
        volume: 7,
      },
    ]);
  });

  it("maps an empty result to NO_DATA", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify([]), { status: 200 })),
    );
    await expect(
      binanceProvider.fetchCandles(getSymbol("BTCUSDT"), "1m", 100),
    ).rejects.toMatchObject({ code: "NO_DATA" });
  });

  it("applies provider backoff after HTTP 429", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("", {
          status: 429,
          headers: { "Retry-After": "2" },
        }),
      ),
    );
    await expect(
      binanceProvider.fetchCandles(getSymbol("BTCUSDT"), "1m", 100),
    ).rejects.toMatchObject<Partial<MarketDataError>>({ code: "RATE_LIMITED" });
    expect(getProviderBackoffMs("binance")).toBe(5_000);
  });
});
