import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getBridgeAccount, getBridgeMarket } from "@/lib/mt5BridgeServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const reply = (body: object, status = 200) =>
    NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  let session;
  try { session = await requireAuth(); }
  catch { return reply({ error: "Application sign-in required" }, 401); }
  const owner = process.env.MT5_OWNER_USER_ID?.trim();
  if (!owner || session.userId !== owner || session.provider !== "metatrader" ||
      session.accountType !== "demo" || session.tradingMode !== "demo") {
    return reply({ error: "Select your verified MT5 demo account" }, 403);
  }
  const symbol = new URL(request.url).searchParams.get("symbol") ?? "";
  const symbols = (process.env.ZT_WORKER_SYMBOLS ?? "").split(",").map(s => s.trim()).filter(Boolean);
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(symbol) || !symbols.includes(symbol)) {
    return reply({ error: "Symbol is not configured for this broker" }, 400);
  }
  try {
    const account = await getBridgeAccount();
    if (session.loginid !== `MT5-${account.login}`) {
      return reply({ error: "Broker account mismatch" }, 403);
    }
    const market = await getBridgeMarket(symbol);
    return reply({ ...market, timeframe: "1m", executable: false });
  } catch {
    return reply({ error: "Fresh MT5 market data unavailable", executable: false }, 503);
  }
}
