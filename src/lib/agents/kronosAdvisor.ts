import "server-only";
import { z } from "zod";
import { validateNativeMarket, type NativeMarket } from "./nativeMarket";

const responseSchema = z.object({
  model: z.literal("Kronos-small"),
  inputLastTimestamp: z.number().int(),
  advisoryOnly: z.literal(true),
  forecast: z.array(z.object({
    open: z.number().finite().positive(), high: z.number().finite().positive(),
    low: z.number().finite().positive(), close: z.number().finite().positive()
  }).refine(c => c.high >= Math.max(c.open,c.close,c.low) && c.low <= Math.min(c.open,c.close))).length(15)
});
export async function kronosAdvisor(market: NativeMarket) {
  validateNativeMarket(market);
  const key = process.env.KRONOS_API_KEY ?? "";
  const base = process.env.KRONOS_API_URL ?? "";
  if (key.length < 32 || !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error("Kronos not configured");
  const candles = market.candles.slice(-120);
  if (candles.length < 60 || candles.some((c,i) => i > 0 && c.time-candles[i-1].time !== 60000))
    throw new Error("Kronos requires contiguous M1 candles");
  const last = candles[candles.length-1];
  const r = await fetch(base+"/forecast", {
    method:"POST", cache:"no-store", signal:AbortSignal.timeout(12000),
    headers:{"Content-Type":"application/json","X-Kronos-Key":key},
    body:JSON.stringify({candles:candles.map(c=>({timestamp:c.time,open:c.open,high:c.high,low:c.low,close:c.close}))})
  });
  if (!r.ok) throw new Error("Kronos unavailable");
  const data = responseSchema.parse(await r.json());
  if (data.inputLastTimestamp !== last.time) throw new Error("Kronos forecast mismatch");
  validateNativeMarket(market);
  return { ...data, expectedReturn: data.forecast[14].close/last.close-1 };
}
