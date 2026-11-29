import "./providers";
import { cachedMarketData, candleCacheKey, candleTtlMs, tickerCacheKey, tickerTtlMs, withProviderConcurrency } from "./cache";
import { MarketDataError } from "./errors";
import { getProvider, getSymbol, listSymbols, toPublicMarketSymbol } from "./registry";
import type {
  AssetClass,
  Candle,
  MarketProviderContext,
  MarketTrade,
  Ticker,
} from "./types";

const ALLOWED_INTERVALS = new Set(["1m", "5m", "15m", "1h", "4h", "1d", "1w"]);

export function normalizeInterval(interval: string): string {
  const normalized = interval.toLowerCase();
  if (!ALLOWED_INTERVALS.has(normalized)) {
    throw new MarketDataError("NO_DATA", `Unsupported market interval: ${interval}`);
  }
  return normalized;
}

export async function fetchMarketCandles(
  symbolId: string,
  interval: string,
  limit: number,
  context?: MarketProviderContext,
): Promise<Candle[]> {
  const symbol = getSymbol(symbolId);
  const provider = getProvider(symbol);
  const normalizedInterval = normalizeInterval(interval);
  const key = candleCacheKey(
    provider.id,
    symbol.providerSymbol,
    normalizedInterval,
    limit,
    context?.metaApiAccountId,
  );
  return cachedMarketData(key, candleTtlMs(normalizedInterval), () =>
    withProviderConcurrency(provider.id, () =>
      provider.fetchCandles(symbol, normalizedInterval, limit, context),
    ),
  );
}

export async function fetchMarketTicker(
  symbolId: string,
  context?: MarketProviderContext,
): Promise<Ticker> {
  const symbol = getSymbol(symbolId);
  const provider = getProvider(symbol);
  return cachedMarketData(
    tickerCacheKey(
      provider.id,
      symbol.providerSymbol,
      context?.metaApiAccountId,
    ),
    tickerTtlMs(provider.id),
    () =>
      withProviderConcurrency(provider.id, () =>
        provider.fetchTicker(symbol, context),
      ),
  );
}

export async function fetchMarketOrderBook(
  symbolId: string,
  depth: number,
): Promise<unknown> {
  const symbol = getSymbol(symbolId);
  const provider = getProvider(symbol);
  if (!provider.fetchOrderBook) {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      `Order book data is not available for ${symbol.id}`,
    );
  }
  const fetchOrderBook = provider.fetchOrderBook.bind(provider);
  return cachedMarketData(
    `${provider.id}:${symbol.providerSymbol}:orderbook:${depth}`,
    2_000,
    () =>
      withProviderConcurrency(provider.id, () =>
        fetchOrderBook(symbol, depth),
      ),
  );
}

export async function fetchMarketRecentTrades(
  symbolId: string,
  limit: number,
): Promise<MarketTrade[]> {
  const symbol = getSymbol(symbolId);
  const provider = getProvider(symbol);
  if (!provider.fetchRecentTrades) {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      `Recent trades are not available for ${symbol.id}`,
    );
  }
  const fetchRecentTrades = provider.fetchRecentTrades.bind(provider);
  return cachedMarketData(
    `${provider.id}:${symbol.providerSymbol}:trades:${limit}`,
    2_000,
    () =>
      withProviderConcurrency(provider.id, () =>
        fetchRecentTrades(symbol, limit),
      ),
  );
}

export function publicMarketSymbols(assetClass?: AssetClass) {
  return listSymbols({ assetClass }).map(toPublicMarketSymbol);
}

export function isSupportedMarketSymbol(symbolId: string): boolean {
  try {
    return getSymbol(symbolId).assetClass === "crypto";
  } catch {
    return false;
  }
}
