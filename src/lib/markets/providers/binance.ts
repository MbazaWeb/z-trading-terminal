import "server-only";
import type { MarketProvider, MarketSymbol, MarketTrade } from "../types";
import { MarketDataError } from "../errors";
import { fetchProviderJson, parseMarketNumber } from "./http";

const BASE_URL = "https://api.binance.com";

interface RawKline {
  0: number;
  1: string;
  2: string;
  3: string;
  4: string;
  5: string;
}

interface RawTicker {
  symbol: string;
  lastPrice: string;
  bidPrice: string;
  askPrice: string;
  openPrice: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  quoteVolume: string;
  priceChangePercent: string;
}

interface RawDepth {
  bids: [string, string][];
  asks: [string, string][];
}

interface RawTrade {
  id: number;
  price: string;
  qty: string;
  time: number;
  isBuyerMaker: boolean;
}

function mapInterval(interval: string): string {
  const normalized = interval.toLowerCase();
  if (["1m", "5m", "15m", "1h", "4h", "1d", "1w"].includes(normalized)) {
    return normalized;
  }
  throw new MarketDataError("NO_DATA", `Unsupported Binance interval: ${interval}`);
}

function queryUrl(path: string, params: Record<string, string | number>): string {
  const query = new URLSearchParams(
    Object.entries(params).map(([key, value]) => [key, String(value)]),
  );
  return `${BASE_URL}${path}?${query.toString()}`;
}

export const binanceProvider: MarketProvider = {
  id: "binance",
  supports: (assetClass) => assetClass === "crypto",
  async fetchCandles(symbol: MarketSymbol, interval: string, limit: number) {
    const raw = await fetchProviderJson<RawKline[]>(
      this.id,
      queryUrl("/api/v3/klines", {
        symbol: symbol.providerSymbol,
        interval: mapInterval(interval),
        limit,
      }),
    );
    if (raw.length === 0) {
      throw new MarketDataError(
        "NO_DATA",
        `No Binance candle data for ${symbol.id}`,
      );
    }
    return raw.map((k) => ({
      time: k[0],
      open: parseMarketNumber(k[1], "open"),
      high: parseMarketNumber(k[2], "high"),
      low: parseMarketNumber(k[3], "low"),
      close: parseMarketNumber(k[4], "close"),
      volume: parseMarketNumber(k[5], "volume"),
    }));
  },
  async fetchTicker(symbol: MarketSymbol) {
    const raw = await fetchProviderJson<RawTicker>(
      this.id,
      queryUrl("/api/v3/ticker/24hr", { symbol: symbol.providerSymbol }),
    );
    return {
      symbol: symbol.id,
      lastPrice: parseMarketNumber(raw.lastPrice, "lastPrice"),
      bid: parseMarketNumber(raw.bidPrice, "bid"),
      ask: parseMarketNumber(raw.askPrice, "ask"),
      changePct24h: parseMarketNumber(raw.priceChangePercent, "priceChangePercent"),
      timestamp: Date.now(),
      marketOpen: true,
      open24h: parseMarketNumber(raw.openPrice, "openPrice"),
      high24h: parseMarketNumber(raw.highPrice, "highPrice"),
      low24h: parseMarketNumber(raw.lowPrice, "lowPrice"),
      volume24h: parseMarketNumber(raw.quoteVolume, "quoteVolume"),
      volumeBase24h: parseMarketNumber(raw.volume, "volume"),
    };
  },
  async fetchOrderBook(symbol, depth) {
    const raw = await fetchProviderJson<RawDepth>(
      this.id,
      queryUrl("/api/v3/depth", { symbol: symbol.providerSymbol, limit: depth }),
    );
    const rows = (items: [string, string][]) => {
      let total = 0;
      return items.flatMap(([priceValue, amountValue]) => {
        const price = Number(priceValue);
        const amount = Number(amountValue);
        if (!Number.isFinite(price) || !Number.isFinite(amount)) return [];
        total += amount;
        return [{ price, amount, total }];
      });
    };
    const asks = rows(raw.asks);
    const bids = rows(raw.bids);
    const bestAsk = asks[0]?.price ?? 0;
    const bestBid = bids[0]?.price ?? 0;
    const spread = bestAsk - bestBid;
    const midPrice = bestAsk > 0 && bestBid > 0
      ? (bestAsk + bestBid) / 2
      : bestAsk || bestBid;
    return {
      asks,
      bids,
      spread,
      spreadPercent: midPrice > 0 ? (spread / midPrice) * 100 : 0,
      midPrice,
    };
  },
  async fetchRecentTrades(symbol, limit): Promise<MarketTrade[]> {
    const raw = await fetchProviderJson<RawTrade[]>(
      this.id,
      queryUrl("/api/v3/trades", { symbol: symbol.providerSymbol, limit }),
    );
    return raw.map((trade) => ({
      id: String(trade.id),
      price: parseMarketNumber(trade.price, "trade price"),
      amount: parseMarketNumber(trade.qty, "trade quantity"),
      time: trade.time,
      side: trade.isBuyerMaker ? "sell" : "buy",
    }));
  },
};
