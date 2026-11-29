import "server-only";
import { kronosAdvisor } from "./kronosAdvisor";
import { dayTrader } from "./dayTrader";
import { validateNativeMarket, type NativeMarket } from "./nativeMarket";

const cache = new Map<string, { fingerprint:string; result:Awaited<ReturnType<typeof kronosAdvisor>> }>();
export async function scanAdvisors(market: NativeMarket) {
  validateNativeMarket(market);
  const day = dayTrader(market);
  const key = JSON.stringify([market.provider,market.symbol]);
  const fingerprint = JSON.stringify(market.candles.slice(-120));
  try {
    const cached = cache.get(key);
    const forecast = cached?.fingerprint === fingerprint ? cached.result : await kronosAdvisor(market);
    validateNativeMarket(market);
    if (cache.size >= 32 && !cache.has(key)) cache.clear();
    cache.set(key,{fingerprint,result:forecast});
    const spread = market.quote.kind === "bid_ask" ? market.quote.ask-market.quote.bid : Infinity;
    const last = market.candles[market.candles.length-1].close;
    const movement = forecast.expectedReturn*last;
    const threshold = Math.max(spread,day.metrics.atr*0.25);
    const action = movement>threshold?"BUY":movement< -threshold?"SELL":"HOLD";
    return {dayTrader:day,kronos:{status:"ready" as const,action,forecast:forecast.forecast.map((c,i)=>({...c,time:forecast.inputLastTimestamp+(i+1)*60000})),expectedReturn:forecast.expectedReturn,inputLastTimestamp:forecast.inputLastTimestamp,advisoryOnly:true as const}};
  } catch {
    return {dayTrader:day,kronos:{status:"unavailable" as const,action:"HOLD" as const,reason:"Forecast evidence unavailable",advisoryOnly:true as const}};
  }
}
