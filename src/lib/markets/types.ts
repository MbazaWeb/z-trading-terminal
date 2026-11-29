export type AssetClass = "crypto" | "forex" | "index" | "commodity" | "stock";

export interface MarketSymbol {
  id: string;
  displayName: string;
  assetClass: AssetClass;
  provider: string;
  providerSymbol: string;
  quoteCurrency: string;
  tickSize?: number;
  tradingHours?: string;
  readOnly: true;
  name: string;
  baseCurrency: string;
}

export type PublicMarketSymbol = Omit<
  MarketSymbol,
  "provider" | "providerSymbol"
>;

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Ticker {
  symbol: string;
  lastPrice: number;
  bid?: number;
  ask?: number;
  changePct24h?: number;
  timestamp: number;
  marketOpen?: boolean;
  open24h?: number;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
  volumeBase24h?: number;
}

export interface MarketTrade {
  id: string;
  price: number;
  amount: number;
  time: number;
  side: "buy" | "sell";
}

export interface MarketProviderContext {
  metaApiAccountId?: string;
}

export interface MarketProvider {
  id: string;
  supports(assetClass: AssetClass): boolean;
  fetchCandles(
    symbol: MarketSymbol,
    interval: string,
    limit: number,
    context?: MarketProviderContext,
  ): Promise<Candle[]>;
  fetchTicker(
    symbol: MarketSymbol,
    context?: MarketProviderContext,
  ): Promise<Ticker>;
  fetchOrderBook?(symbol: MarketSymbol, depth: number): Promise<unknown>;
  fetchRecentTrades?(
    symbol: MarketSymbol,
    limit: number,
  ): Promise<MarketTrade[]>;
}
