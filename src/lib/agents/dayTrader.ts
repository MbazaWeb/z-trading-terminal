import { validateNativeMarket, type NativeMarket } from "./nativeMarket";

function ema(xs: readonly number[], period: number) {
  const alpha = 2 / (period + 1);
  return xs.reduce((prev, value) => prev + alpha * (value - prev));
}

export function dayTrader(market: NativeMarket, now = Date.now()) {
  validateNativeMarket(market, now);
  const candles = market.candles;
  const closes = candles.map(c => c.close);
  const last = closes[closes.length - 1];
  const fast = ema(closes, 9), medium = ema(closes, 21), slow = ema(closes, 50);
  const ranges = candles.slice(-14).map((c,i) => {
    const previous = candles[candles.length - 15 + i].close;
    return Math.max(c.high-c.low, Math.abs(c.high-previous), Math.abs(c.low-previous));
  });
  const atr = ranges.reduce((a,b)=>a+b,0)/14;
  const changes = closes.slice(-15).slice(1).map((c,i)=>c-closes[closes.length-15+i]);
  const gains = changes.reduce((a,b)=>a+Math.max(0,b),0);
  const losses = changes.reduce((a,b)=>a+Math.max(0,-b),0);
  const rsi = gains+losses === 0 ? 50 : 100*gains/(gains+losses);
  const spread = market.quote.kind === "bid_ask" ? market.quote.ask-market.quote.bid : null;
  const prior = candles.slice(-21,-1);
  const support = Math.min(...prior.map(c=>c.low));
  const resistance = Math.max(...prior.map(c=>c.high));
  const metrics = {fast,medium,slow,atr,rsi,spread,support,resistance};
  const result = (action:"BUY"|"SELL"|"HOLD",reason:string) =>
    ({strategy:"day-trader-v1",action,reason,metrics,advisoryOnly:true as const});
  if (spread === null || atr <= 0 || spread > atr*0.2) return result("HOLD","Spread or volatility unsuitable");
  if (fast>medium && medium>slow && rsi>=52 && rsi<=70 && last>resistance)
    return result("BUY","Bullish EMA alignment and range breakout");
  if (fast<medium && medium<slow && rsi>=30 && rsi<=48 && last<support)
    return result("SELL","Bearish EMA alignment and range breakdown");
  return result("HOLD","Waiting for aligned intraday trend and breakout");
}
