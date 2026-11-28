import { registerMarketProvider } from "../registry";
import { binanceProvider } from "./binance";

registerMarketProvider(binanceProvider);

export { binanceProvider };
