import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { clearMarketDataCache, getProviderBackoffMs } from "../../cache";
import { getSymbol } from "../../registry";
import { twelveDataProvider } from "../twelvedata";

const originalApiKey = process.env.TWELVE_DATA_API_KEY;

beforeEach(() => {
  process.env.TWELVE_DATA_API_KEY = "test-key";
});

afterEach(() => {
  if (originalApiKey === undefined) delete process.env.TWELVE_DATA_API_KEY;
  else process.env.TWELVE_DATA_API_KEY = originalApiKey;
  vi.unstubAllGlobals();
  clearMarketDataCache();
});

describe("Twelve Data provider", () => {
  it("maps documented time-series values and reverses them to chronological order", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            status: "ok",
            values: [
              {
                datetime: "2025-01-02 10:00:00",
                open: "3",
                high: "4",
                low: "2",
                close: "3.5",
                volume: "10",
              },
              {
                datetime: "2025-01-02 09:00:00",
                open: "2",
                high: "3",
                low: "1",
                close: "2.5",
                volume: "8",
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    );

    const candles = await twelveDataProvider.fetchCandles(
      getSymbol("AAPL"),
      "1h",
      2,
    );
    expect(candles[0]).toMatchObject({ open: 2, close: 2.5, volume: 8 });
    expect(candles[1]).toMatchObject({ open: 3, close: 3.5, volume: 10 });
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain(
      "interval=1h",
    );
  });

  it("maps an empty result to NO_DATA", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ status: "ok", values: [] }), {
          status: 200,
        }),
      ),
    );
    await expect(
      twelveDataProvider.fetchCandles(getSymbol("AAPL"), "1h", 50),
    ).rejects.toMatchObject({ code: "NO_DATA" });
  });

  it("applies provider backoff after HTTP 429", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status: 429 })),
    );
    await expect(
      twelveDataProvider.fetchCandles(getSymbol("AAPL"), "1h", 50),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(getProviderBackoffMs("twelvedata")).toBeGreaterThan(0);
  });

  it("applies backoff when Twelve Data reports exhausted credits in JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            status: "error",
            code: 429,
            message: "API credits exhausted",
          }),
          { status: 200 },
        ),
      ),
    );
    await expect(
      twelveDataProvider.fetchTicker(getSymbol("AAPL")),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(getProviderBackoffMs("twelvedata")).toBeGreaterThan(0);
  });
});
