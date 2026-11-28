import "server-only";
import { recordProviderRateLimit } from "../cache";
import { MarketDataError } from "../errors";
import type { MarketProvider } from "../types";
import { fetchProviderJson, parseMarketNumber } from "./http";

const BASE_URL = "https://api.twelvedata.com";

interface TwelveDataTimeSeries {
  status?: string;
  code?: number | string;
  message?: string;
  values?: Array<{
    datetime: string;
    open: string;
    high: string;
    low: string;
    close: string;
    volume?: string;
  }>;
}

interface TwelveDataQuote {
  status?: string;
  code?: number | string;
  message?: string;
  close: string;
  previous_close?: string;
  percent_change?: string;
  timestamp: number;
  is_market_open?: boolean;
  open?: string;
  high?: string;
  low?: string;
  volume?: string;
}

function apiUrl(path: string, params: Record<string, string | number>): string {
  const apiKey = process.env.TWELVE_DATA_API_KEY?.trim();
  if (!apiKey) {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      "Twelve Data is not configured; set TWELVE_DATA_API_KEY",
    );
  }
  const query = new URLSearchParams({
    ...Object.fromEntries(
      Object.entries(params).map(([key, value]) => [key, String(value)]),
    ),
    apikey: apiKey,
  });
  return `${BASE_URL}${path}?${query.toString()}`;
}

function mapInterval(interval: string): string {
  const intervals: Record<string, string> = {
    "1m": "1min",
    "5m": "5min",
    "15m": "15min",
    "1h": "1h",
    "4h": "4h",
    "1d": "1day",
    "1w": "1week",
  };
  const mapped = intervals[interval.toLowerCase()];
  if (!mapped) {
    throw new MarketDataError("NO_DATA", `Unsupported Twelve Data interval: ${interval}`);
  }
  return mapped;
}

function assertSuccess<T extends { status?: string; message?: string }>(
  data: T & { code?: number | string },
): void {
  if (data.status === "error") {
    if (
      Number(data.code) === 429 ||
      /api credits|rate.?limit|too many requests/i.test(data.message ?? "")
    ) {
      recordProviderRateLimit("twelvedata");
      throw new MarketDataError(
        "RATE_LIMITED",
        "Twelve Data market data rate limit reached",
      );
    }
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      "Twelve Data rejected the market data request",
    );
  }
}

function parseDateTime(value: string): number {
  const utcValue = value.includes("T") ? value : value.replace(" ", "T");
  const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(utcValue);
  const timestamp = new Date(hasTimezone ? utcValue : `${utcValue}Z`).getTime();
  if (!Number.isFinite(timestamp)) {
    throw new MarketDataError("NO_DATA", "Twelve Data returned an invalid candle time");
  }
  return timestamp;
}

export const twelveDataProvider: MarketProvider = {
  id: "twelvedata",
  supports: (assetClass) => assetClass === "stock",
  async fetchCandles(symbol, interval, limit) {
    const data = await fetchProviderJson<TwelveDataTimeSeries>(
      this.id,
      apiUrl("/time_series", {
        symbol: symbol.providerSymbol,
        interval: mapInterval(interval),
        outputsize: limit,
        timezone: "UTC",
      }),
    );
    assertSuccess(data);
    if (!data.values?.length) {
      throw new MarketDataError(
        "NO_DATA",
        `No Twelve Data candles for ${symbol.id}`,
      );
    }
    return data.values
      .map((value) => ({
        time: parseDateTime(value.datetime),
        open: parseMarketNumber(value.open, "open"),
        high: parseMarketNumber(value.high, "high"),
        low: parseMarketNumber(value.low, "low"),
        close: parseMarketNumber(value.close, "close"),
        volume: value.volume ? parseMarketNumber(value.volume, "volume") : 0,
      }))
      .reverse();
  },
  async fetchTicker(symbol) {
    const data = await fetchProviderJson<TwelveDataQuote>(
      this.id,
      apiUrl("/quote", { symbol: symbol.providerSymbol }),
    );
    assertSuccess(data);
    return {
      symbol: symbol.id,
      lastPrice: parseMarketNumber(data.close, "close"),
      changePct24h: data.percent_change
        ? parseMarketNumber(data.percent_change, "percent_change")
        : undefined,
      timestamp: data.timestamp * 1000,
      marketOpen: data.is_market_open,
      open24h: data.previous_close
        ? parseMarketNumber(data.previous_close, "previous_close")
        : undefined,
      high24h: data.high ? parseMarketNumber(data.high, "high") : undefined,
      low24h: data.low ? parseMarketNumber(data.low, "low") : undefined,
      volume24h: data.volume ? parseMarketNumber(data.volume, "volume") : undefined,
    };
  },
};
