import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  getConnectedRpcConnection: vi.fn(),
  readMetaApiConfig: vi.fn(),
  releaseRpcConnection: vi.fn(),
}));

vi.mock("@/lib/metaApiServer", () => mocks);

import { clearMarketDataCache, getProviderBackoffMs } from "../../cache";
import { getSymbol } from "../../registry";
import { metaApiProvider } from "../metaapi";

beforeEach(() => {
  mocks.readMetaApiConfig.mockReturnValue({ token: "test" });
});

afterEach(() => {
  vi.clearAllMocks();
  clearMarketDataCache();
});

describe("MetaApi provider", () => {
  const context = { metaApiAccountId: "provider-account-1" };

  it("maps broker candles with zero volume safely", async () => {
    const getHistoricalCandles = vi.fn().mockResolvedValue([
      {
        time: new Date("2025-01-02T10:00:00Z"),
        open: 1,
        high: 1.2,
        low: 0.9,
        close: 1.1,
        tickVolume: 0,
        volume: 0,
      },
    ]);
    const connection = { getSymbolPrice: vi.fn() };
    mocks.getConnectedRpcConnection.mockResolvedValue({
      api: {
        metatraderAccountApi: {
          getAccount: vi.fn().mockResolvedValue({ getHistoricalCandles }),
        },
      },
      connection,
    });

    const candles = await metaApiProvider.fetchCandles(
      getSymbol("EURUSD"),
      "1h",
      10,
      context,
    );
    expect(candles[0]).toMatchObject({ close: 1.1, volume: 0 });
    expect(mocks.getConnectedRpcConnection).toHaveBeenCalledWith(
      context.metaApiAccountId,
    );
    expect(mocks.releaseRpcConnection).toHaveBeenCalledWith(connection);
  });

  it("maps an empty result to NO_DATA", async () => {
    mocks.getConnectedRpcConnection.mockResolvedValue({
      api: {
        metatraderAccountApi: {
          getAccount: vi.fn().mockResolvedValue({
            getHistoricalCandles: vi.fn().mockResolvedValue([]),
          }),
        },
      },
      connection: { getSymbolPrice: vi.fn() },
    });
    await expect(
      metaApiProvider.fetchCandles(
        getSymbol("EURUSD"),
        "1h",
        10,
        context,
      ),
    ).rejects.toMatchObject({ code: "NO_DATA" });
  });

  it("maps a broker rate-limit response to RATE_LIMITED", async () => {
    mocks.getConnectedRpcConnection.mockResolvedValue({
      api: {
        metatraderAccountApi: {
          getAccount: vi.fn().mockResolvedValue({
            getHistoricalCandles: vi.fn().mockRejectedValue(new Error("HTTP 429")),
          }),
        },
      },
      connection: { getSymbolPrice: vi.fn() },
    });
    await expect(
      metaApiProvider.fetchCandles(
        getSymbol("EURUSD"),
        "1h",
        10,
        context,
      ),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(getProviderBackoffMs("metaapi")).toBeGreaterThan(0);
  });

  it("returns PROVIDER_UNAVAILABLE when MetaApi is not configured", async () => {
    mocks.readMetaApiConfig.mockReturnValue(null);
    await expect(
      metaApiProvider.fetchTicker(getSymbol("EURUSD")),
    ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
  });

  it("requires a user-scoped provider account ID", async () => {
    await expect(
      metaApiProvider.fetchTicker(getSymbol("EURUSD")),
    ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    expect(mocks.getConnectedRpcConnection).not.toHaveBeenCalled();
  });
});
