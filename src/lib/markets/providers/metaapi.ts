import "server-only";
import {
  getConnectedRpcConnection,
  readMetaApiConfig,
  releaseRpcConnection,
} from "@/lib/metaApiServer";
import { recordProviderRateLimit } from "../cache";
import { MarketDataError } from "../errors";
import type { MarketProvider } from "../types";

function translateMetaApiError(error: unknown, symbol: string): MarketDataError {
  const message = error instanceof Error ? error.message : String(error);
  if (/429|rate.?limit|too many requests/i.test(message)) {
    recordProviderRateLimit("metaapi");
    return new MarketDataError("RATE_LIMITED", "MetaApi market data rate limit reached");
  }
  if (/not found|unknown symbol|symbol.*invalid/i.test(message)) {
    return new MarketDataError("NO_DATA", `MetaApi has no data for broker symbol ${symbol}`);
  }
  return new MarketDataError(
    "PROVIDER_UNAVAILABLE",
    "MetaApi market data is unavailable",
  );
}

export const metaApiProvider: MarketProvider = {
  id: "metaapi",
  supports: (assetClass) =>
    assetClass === "forex" ||
    assetClass === "index" ||
    assetClass === "commodity",
  async fetchCandles(symbol, interval, limit, context) {
    const config = readMetaApiConfig();
    const accountId = context?.metaApiAccountId;
    if (!config) {
      throw new MarketDataError(
        "PROVIDER_UNAVAILABLE",
        "MetaApi is not configured. Set METAAPI_TOKEN on the server.",
      );
    }
    if (!accountId) {
      throw new MarketDataError(
        "PROVIDER_UNAVAILABLE",
        "Connect a MetaApi MT5 demo account to access this market",
      );
    }
    const { api, connection } = await getConnectedRpcConnection(accountId).catch((error) => {
      throw translateMetaApiError(error, symbol.id);
    });
    try {
      const account = await api.metatraderAccountApi.getAccount(accountId);
      const candles = await account.getHistoricalCandles(
        symbol.providerSymbol,
        interval.toLowerCase(),
        undefined,
        Math.min(limit, 1000),
      );
      if (candles.length === 0) {
        throw new MarketDataError("NO_DATA", `No MetaApi candles for ${symbol.id}`);
      }
      return candles
        .map((candle) => {
          const time = new Date(candle.time).getTime();
          if (!Number.isFinite(time)) {
            throw new MarketDataError(
              "NO_DATA",
              `MetaApi returned an invalid candle time for ${symbol.id}`,
            );
          }
          return {
            time,
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close,
            volume: candle.volume || candle.tickVolume || 0,
          };
        })
        .sort((a, b) => a.time - b.time);
    } catch (error) {
      if (error instanceof MarketDataError) throw error;
      throw translateMetaApiError(error, symbol.providerSymbol);
    } finally {
      await releaseRpcConnection(connection);
    }
  },
  async fetchTicker(symbol, context) {
    if (!readMetaApiConfig()) {
      throw new MarketDataError(
        "PROVIDER_UNAVAILABLE",
        "MetaApi is not configured. Set METAAPI_TOKEN on the server.",
      );
    }
    if (!context?.metaApiAccountId) {
      throw new MarketDataError(
        "PROVIDER_UNAVAILABLE",
        "Connect a MetaApi MT5 demo account to access this market",
      );
    }
    const { connection } = await getConnectedRpcConnection(
      context.metaApiAccountId,
    ).catch((error) => {
      throw translateMetaApiError(error, symbol.id);
    });
    try {
      const price = await connection.getSymbolPrice(symbol.providerSymbol, false);
      const timestamp = new Date(price.time).getTime();
      if (!Number.isFinite(timestamp)) {
        throw new MarketDataError(
          "NO_DATA",
          `MetaApi returned an invalid price time for ${symbol.id}`,
        );
      }
      return {
        symbol: symbol.id,
        lastPrice: (price.bid + price.ask) / 2,
        bid: price.bid,
        ask: price.ask,
        timestamp,
      };
    } catch (error) {
      if (error instanceof MarketDataError) throw error;
      throw translateMetaApiError(error, symbol.providerSymbol);
    } finally {
      await releaseRpcConnection(connection);
    }
  },
};
