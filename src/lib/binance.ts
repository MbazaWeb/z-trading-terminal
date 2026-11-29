"use client";

// Backwards-compatible client facade. All market data requests are proxied
// through server routes; the browser never calls Binance or another provider.

import type {
  Candle,
  OrderBook,
  TickerStats,
  Trade,
} from "@/components/trading/types";
import { isMarketOpen } from "@/lib/markets/hours";
import { PUBLIC_SYMBOLS } from "@/lib/markets/public-registry";
import type { AssetClass, Ticker } from "@/lib/markets/types";

import { SYMBOLS } from "@/lib/markets/public-registry";
export { SYMBOLS };
export type { BinanceSymbol } from "@/lib/markets/public-registry";

export function findSymbol(id: string) {
  return PUBLIC_SYMBOLS.find((symbol) => symbol.id === id) ?? SYMBOLS[0];
}

export interface MarketStatus {
  open: boolean;
  label: string;
  nextChange: string;
}

export function getMarketStatus(symbol: {
  kind?: string;
  assetClass?: AssetClass;
}): MarketStatus {
  const assetClass =
    symbol.assetClass ??
    (symbol.kind === "crypto" ? "crypto" : (symbol.kind as AssetClass) ?? "stock");
  const open = isMarketOpen(assetClass);
  return {
    open,
    label: assetClass === "crypto" ? "24/7" : open ? "OPEN" : "CLOSED",
    nextChange: open ? "Market open" : "Market closed",
  };
}

const INTERVAL_MAP: Record<string, string> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1h",
  "4h": "4h",
  "1d": "1d",
  "1w": "1w",
};

export function mapInterval(timeframe: string): string {
  return INTERVAL_MAP[timeframe.toLowerCase()] ?? "1m";
}

async function requestJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: "no-store" });
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    throw Object.assign(new Error(body.error ?? `Market data request failed (${response.status})`), { status: response.status });
  }
  return body;
}

export async function fetchCandles(
  symbol: string,
  timeframe: string,
  limit = 150,
): Promise<Candle[]> {
  const params = new URLSearchParams({
    symbol,
    interval: mapInterval(timeframe),
    limit: String(limit),
  });
  return requestJson<Candle[]>(`/api/markets/candles?${params}`);
}

export async function fetchTicker(symbol: string): Promise<TickerStats> {
  const params = new URLSearchParams({ symbol });
  const ticker = await requestJson<Ticker>(`/api/markets/ticker?${params}`);
  const open24h = ticker.open24h ?? ticker.lastPrice;
  return {
    lastPrice: ticker.lastPrice,
    open24h,
    changeAbs: ticker.lastPrice - open24h,
    changePercent: ticker.changePct24h ?? 0,
    high24h: ticker.high24h ?? ticker.lastPrice,
    low24h: ticker.low24h ?? ticker.lastPrice,
    volume24h: ticker.volume24h ?? 0,
    volumeBase24h: ticker.volumeBase24h ?? 0,
    marketOpen: ticker.marketOpen,
  };
}

export async function fetchOrderBook(
  symbol: string,
  limit = 20,
): Promise<OrderBook> {
  const params = new URLSearchParams({ symbol, depth: String(limit) });
  return requestJson<OrderBook>(`/api/markets/orderbook?${params}`);
}

export async function fetchRecentTrades(
  symbol: string,
  limit = 30,
): Promise<Trade[]> {
  const params = new URLSearchParams({ symbol, limit: String(limit) });
  return requestJson<Trade[]>(`/api/markets/trades?${params}`);
}

export async function fetchAllTickers(): Promise<Map<string, TickerStats>> {
  const results = await Promise.all(
    PUBLIC_SYMBOLS.map(async (symbol) => {
      if (!isMarketOpen(symbol.assetClass)) return null;
      try {
        return [symbol.id, await fetchTicker(symbol.id)] as const;
      } catch (error) {
        if (!(error instanceof Error && "status" in error && [401,403,503].includes(Number(error.status)))) console.warn(`Ticker unavailable: ${symbol.id}`);
        return null;
      }
    }),
  );
  return new Map(results.filter((entry) => entry !== null));
}
