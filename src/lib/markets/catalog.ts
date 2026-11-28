import type { MarketSymbol } from "./types";
import { PUBLIC_MARKET_SYMBOLS } from "./public-catalog";

const PROVIDER_SYMBOLS: Record<string, { provider: string; providerSymbol: string }> = {
  PAXGUSDT: { provider: "binance", providerSymbol: "PAXGUSDT" },
  BTCUSDT: { provider: "binance", providerSymbol: "BTCUSDT" },
  ETHUSDT: { provider: "binance", providerSymbol: "ETHUSDT" },
  SOLUSDT: { provider: "binance", providerSymbol: "SOLUSDT" },
  BNBUSDT: { provider: "binance", providerSymbol: "BNBUSDT" },
  XRPUSDT: { provider: "binance", providerSymbol: "XRPUSDT" },
  EURUSD: { provider: "metaapi", providerSymbol: "EURUSD" },
  GBPUSD: { provider: "metaapi", providerSymbol: "GBPUSD" },
  USDJPY: { provider: "metaapi", providerSymbol: "USDJPY" },
  XAUUSD: { provider: "metaapi", providerSymbol: "XAUUSD" },
  US500: { provider: "metaapi", providerSymbol: "US500" },
  AAPL: { provider: "twelvedata", providerSymbol: "AAPL" },
};

export const MARKET_SYMBOLS: MarketSymbol[] = PUBLIC_MARKET_SYMBOLS.map(
  (symbol) => ({
    ...symbol,
    ...PROVIDER_SYMBOLS[symbol.id],
  }),
);
