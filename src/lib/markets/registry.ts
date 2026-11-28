import "server-only";
import { MARKET_SYMBOLS } from "./catalog";
import { MarketDataError } from "./errors";
import type {
  AssetClass,
  MarketProvider,
  MarketSymbol,
  PublicMarketSymbol,
} from "./types";
import { SYMBOLS } from "./public-registry";

export { SYMBOLS };

const providers = new Map<string, MarketProvider>();

export function registerMarketProvider(provider: MarketProvider): void {
  providers.set(provider.id, provider);
}

export function getSymbol(id: string): MarketSymbol {
  const symbol = MARKET_SYMBOLS.find((entry) => entry.id === id);
  if (!symbol) {
    throw new MarketDataError("UNKNOWN_SYMBOL", `Unknown market symbol: ${id}`);
  }
  return symbol;
}

export function listSymbols(options?: {
  assetClass?: AssetClass;
}): MarketSymbol[] {
  return options?.assetClass
    ? MARKET_SYMBOLS.filter((symbol) => symbol.assetClass === options.assetClass)
    : [...MARKET_SYMBOLS];
}

export function getProvider(symbol: MarketSymbol): MarketProvider {
  const provider = providers.get(symbol.provider);
  if (!provider) {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      `Market data provider ${symbol.provider} is not registered`,
    );
  }
  if (!provider.supports(symbol.assetClass)) {
    throw new MarketDataError(
      "PROVIDER_UNAVAILABLE",
      `Provider ${provider.id} does not support ${symbol.assetClass} markets`,
    );
  }
  return provider;
}

export function toPublicMarketSymbol(
  symbol: MarketSymbol,
): PublicMarketSymbol {
  const { provider: _provider, providerSymbol: _providerSymbol, ...publicSymbol } =
    symbol;
  return publicSymbol;
}
