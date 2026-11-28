import { registerMarketProvider } from "../registry";
import { binanceProvider } from "./binance";
import { metaApiProvider } from "./metaapi";
import { twelveDataProvider } from "./twelvedata";

registerMarketProvider(binanceProvider);
registerMarketProvider(metaApiProvider);
registerMarketProvider(twelveDataProvider);

export { binanceProvider, metaApiProvider, twelveDataProvider };
