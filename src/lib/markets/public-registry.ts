import { PUBLIC_MARKET_SYMBOLS } from "./public-catalog";
import type { AssetClass, PublicMarketSymbol } from "./types";

export interface SymbolInfo extends PublicMarketSymbol {
  label: string;
  base: string;
  quote: string;
  kind: AssetClass;
}

export interface BinanceSymbol {
  id: string;
  label: string;
  base: string;
  quote: string;
  kind: "crypto";
  name: string;
}

export const PUBLIC_SYMBOLS: SymbolInfo[] = PUBLIC_MARKET_SYMBOLS.map(
  (symbol) => ({
    ...symbol,
    label: symbol.displayName,
    base: symbol.baseCurrency,
    quote: symbol.quoteCurrency,
    kind: symbol.assetClass,
  }),
);

export const SYMBOLS: BinanceSymbol[] = PUBLIC_SYMBOLS.filter(
  (symbol) => symbol.assetClass === "crypto",
).map((symbol) => ({
  id: symbol.id,
  label: symbol.label,
  base: symbol.base,
  quote: symbol.quote,
  kind: "crypto",
  name: symbol.name,
}));
