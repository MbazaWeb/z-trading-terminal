import { registerMarketProvider } from "../registry";
import { binanceProvider } from "./binance";
import { metaApiProvider } from "./metaapi";

registerMarketProvider(binanceProvider);
registerMarketProvider(metaApiProvider);

export { binanceProvider, metaApiProvider };
