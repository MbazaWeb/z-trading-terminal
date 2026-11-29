import { MarketDataError } from "./errors";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface ProviderQueue {
  active: number;
  waiting: Array<() => void>;
}

const cache = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
const providerQueues = new Map<string, ProviderQueue>();
const providerBackoff = new Map<
  string,
  { failures: number; until: number }
>();

const MAX_CONCURRENT_REQUESTS_PER_PROVIDER = 4;
const INITIAL_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 60_000;

const CANDLE_TTLS: Record<string, number> = {
  "1m": 15_000,
  "5m": 20_000,
  "15m": 30_000,
  "1h": 60_000,
  "4h": 120_000,
  "1d": 300_000,
  "1w": 600_000,
};

const TICKER_TTLS: Record<string, number> = {
  binance: 5_000,
  metaapi: 5_000,
  twelvedata: 180_000,
};

export function candleCacheKey(
  provider: string,
  symbol: string,
  interval: string,
  limit: number,
  scope?: string,
): string {
  return `${provider}:${symbol}:${interval}:${limit}${scope ? `:${scope}` : ""}`;
}

export function tickerCacheKey(
  provider: string,
  symbol: string,
  scope?: string,
): string {
  return `${provider}:${symbol}${scope ? `:${scope}` : ""}`;
}

export function candleTtlMs(interval: string): number {
  return CANDLE_TTLS[interval.toLowerCase()] ?? 30_000;
}

export function tickerTtlMs(provider: string): number {
  return TICKER_TTLS[provider] ?? 5_000;
}

export async function cachedMarketData<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
): Promise<T> {
  const cached = cache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value as T;
  }
  if (cached) cache.delete(key);

  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;

  const request = fetcher().then((value) => {
    cache.set(key, { value, expiresAt: Date.now() + ttlMs });
    return value;
  });
  inFlight.set(key, request);
  try {
    return await request;
  } finally {
    inFlight.delete(key);
  }
}

export function getProviderBackoffMs(
  provider: string,
  now = Date.now(),
): number {
  const entry = providerBackoff.get(provider);
  if (!entry || entry.until <= now) return 0;
  return entry.until - now;
}

export function recordProviderRateLimit(
  provider: string,
  retryAfterMs?: number,
): number {
  const previous = providerBackoff.get(provider);
  const failures = (previous?.failures ?? 0) + 1;
  const exponentialDelay = Math.min(
    INITIAL_BACKOFF_MS * 2 ** (failures - 1),
    MAX_BACKOFF_MS,
  );
  const delay = Math.min(
    Math.max(retryAfterMs ?? exponentialDelay, INITIAL_BACKOFF_MS),
    MAX_BACKOFF_MS,
  );
  providerBackoff.set(provider, { failures, until: Date.now() + delay });
  return delay;
}

export function clearProviderBackoff(provider: string): void {
  providerBackoff.delete(provider);
}

export async function withProviderConcurrency<T>(
  provider: string,
  operation: () => Promise<T>,
): Promise<T> {
  const blockedFor = getProviderBackoffMs(provider);
  if (blockedFor > 0) {
    throw new MarketDataError(
      "RATE_LIMITED",
      `Provider ${provider} is backing off for ${Math.ceil(blockedFor / 1000)} seconds`,
    );
  }

  const queue = providerQueues.get(provider) ?? { active: 0, waiting: [] };
  providerQueues.set(provider, queue);

  if (queue.active >= MAX_CONCURRENT_REQUESTS_PER_PROVIDER) {
    await new Promise<void>((resolve) => queue.waiting.push(resolve));
  }
  queue.active += 1;

  try {
    const remainingBackoff = getProviderBackoffMs(provider);
    if (remainingBackoff > 0) {
      throw new MarketDataError(
        "RATE_LIMITED",
        `Provider ${provider} is backing off for ${Math.ceil(remainingBackoff / 1000)} seconds`,
      );
    }
    return await operation();
  } finally {
    queue.active -= 1;
    const next = queue.waiting.shift();
    if (next) next();
  }
}

export function clearMarketDataCache(): void {
  cache.clear();
  inFlight.clear();
  providerQueues.clear();
  providerBackoff.clear();
}
