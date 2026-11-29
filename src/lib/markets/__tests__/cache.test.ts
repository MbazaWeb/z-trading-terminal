import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cachedMarketData,
  candleCacheKey,
  candleTtlMs,
  clearMarketDataCache,
  getProviderBackoffMs,
  recordProviderRateLimit,
  tickerCacheKey,
  tickerTtlMs,
  withProviderConcurrency,
} from "../cache";

afterEach(() => {
  vi.useRealTimers();
  clearMarketDataCache();
});

describe("market data cache", () => {
  it("expires candle values according to the interval TTL", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => ["candle"]);
    const key = candleCacheKey("test", "BTCUSDT", "1m", 100);

    await cachedMarketData(key, candleTtlMs("1m"), fetcher);
    await cachedMarketData(key, candleTtlMs("1m"), fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(candleTtlMs("1m"));
    await cachedMarketData(key, candleTtlMs("1m"), fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("uses a longer cache TTL for Twelve Data ticker calls", () => {
    expect(tickerCacheKey("twelvedata", "AAPL")).toBe("twelvedata:AAPL");
    expect(tickerTtlMs("twelvedata")).toBe(180_000);
  });

  it("isolates MetaApi cache entries by provider account", () => {
    expect(
      candleCacheKey("metaapi", "EURUSD", "1h", 200, "account-a"),
    ).not.toBe(candleCacheKey("metaapi", "EURUSD", "1h", 200, "account-b"));
    expect(tickerCacheKey("metaapi", "EURUSD", "account-a")).not.toBe(
      tickerCacheKey("metaapi", "EURUSD", "account-b"),
    );
  });

  it("backs off a provider after HTTP 429", async () => {
    vi.useFakeTimers();
    const delay = recordProviderRateLimit("test");
    expect(delay).toBe(5_000);
    expect(getProviderBackoffMs("test")).toBe(5_000);
    await expect(withProviderConcurrency("test", async () => "not called"))
      .rejects.toThrow("backing off");

    await vi.advanceTimersByTimeAsync(delay);
    expect(getProviderBackoffMs("test")).toBe(0);
    await expect(withProviderConcurrency("test", async () => "ok")).resolves.toBe(
      "ok",
    );
  });

  it("limits concurrent work independently per provider", async () => {
    let active = 0;
    let maximum = 0;
    const release: Array<() => void> = [];
    const requests = Array.from({ length: 6 }, () =>
      withProviderConcurrency(
        "concurrency-test",
        () =>
          new Promise<void>((resolve) => {
            active += 1;
            maximum = Math.max(maximum, active);
            release.push(() => {
              active -= 1;
              resolve();
            });
          }),
      ),
    );

    await Promise.resolve();
    await Promise.resolve();
    expect(active).toBe(4);
    release.splice(0, 4).forEach((finish) => finish());
    await Promise.resolve();
    await Promise.resolve();
    expect(active).toBe(2);
    release.splice(0).forEach((finish) => finish());
    await Promise.all(requests);
    expect(maximum).toBe(4);
  });
});
