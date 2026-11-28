import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  getProvider,
  getSymbol,
  listSymbols,
  registerMarketProvider,
  toPublicMarketSymbol,
} from "../registry";
import type { MarketProvider } from "../types";
import { runAllAgentsAnalysis } from "@/lib/agents/registry";

describe("market registry", () => {
  it("finds the existing Binance symbols in the crypto catalogue", () => {
    expect(getSymbol("BTCUSDT")).toMatchObject({
      assetClass: "crypto",
      provider: "binance",
      providerSymbol: "BTCUSDT",
    });
  });

  it("filters symbols by asset class", () => {
    expect(listSymbols({ assetClass: "forex" }).map((symbol) => symbol.id)).toEqual([
      "EURUSD",
      "GBPUSD",
      "USDJPY",
    ]);
  });

  it("throws a clear error for unknown symbols", () => {
    expect(() => getSymbol("DOES_NOT_EXIST")).toThrow("Unknown market symbol");
  });

  it("omits provider identifiers from public symbols", () => {
    const symbol = toPublicMarketSymbol(getSymbol("AAPL"));
    expect(symbol).not.toHaveProperty("provider");
    expect(symbol).not.toHaveProperty("providerSymbol");
    expect(symbol).toMatchObject({ id: "AAPL", assetClass: "stock" });
  });

  it("returns only a registered provider that supports the market", () => {
    const provider: MarketProvider = {
      id: "registry-test",
      supports: (assetClass) => assetClass === "stock",
      fetchCandles: async () => [],
      fetchTicker: async () => ({
        symbol: "TEST",
        lastPrice: 1,
        timestamp: 0,
      }),
    };
    registerMarketProvider(provider);

    expect(getProvider({ ...getSymbol("AAPL"), provider: provider.id })).toBe(
      provider,
    );
    expect(() => getProvider(getSymbol("AAPL"))).toThrow(
      "Market data provider twelvedata is not registered",
    );
  });

  it("forces all agents to HOLD with MARKET_CLOSED reason", () => {
    const candles = Array.from({ length: 60 }, (_, index) => ({
      time: index,
      open: 1,
      high: 1.1,
      low: 0.9,
      close: 1,
      volume: 0,
    }));
    const signals = runAllAgentsAnalysis(candles, {
      lastPrice: 1,
      open24h: 1,
      changeAbs: 0,
      changePercent: 0,
      high24h: 1,
      low24h: 1,
      volume24h: 0,
      volumeBase24h: 0,
      marketOpen: false,
    });
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => signal.action === "hold")).toBe(true);
    expect(signals.every((signal) => signal.reasonCode === "MARKET_CLOSED")).toBe(
      true,
    );
  });
});
