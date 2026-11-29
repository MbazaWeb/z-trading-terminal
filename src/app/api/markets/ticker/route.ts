import { NextResponse } from "next/server";
import { AuthError } from "@/lib/auth/session";
import { isSymbolMarketOpen } from "@/lib/markets/hours";
import { marketDataErrorResponse } from "@/lib/markets/errors";
import { fetchMarketTicker } from "@/lib/markets/service";
import { getSymbol } from "@/lib/markets/registry";
import { getSession } from "@/lib/auth/session";
import { getBridgeAccount, getBridgeMarket } from "@/lib/mt5BridgeServer";

export async function GET(request: Request) {
  // TODO: add per-IP rate limiting when the application rate limiter is available.
  const symbolId = new URL(request.url).searchParams.get("symbol")?.trim();
  if (!symbolId) {
    return NextResponse.json(
      { error: "symbol is required", code: "INVALID_QUERY" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const symbol = getSymbol(symbolId);
    if (symbol.provider === "metaapi") {
      const unavailable = () => NextResponse.json({error:"Native broker quote unavailable",code:"MARKET_UNAVAILABLE"},{status:503,headers:{"Cache-Control":"no-store"}});
      const session = await getSession();
      const owner = process.env.ZT_OWNER_USER_ID?.trim();
      if (!owner || owner !== process.env.MT5_OWNER_USER_ID?.trim() || session?.userId !== owner || session.provider !== "metatrader" || session.accountType !== "demo" || session.tradingMode !== "demo") return unavailable();
      if (!isSymbolMarketOpen(symbol) || !(process.env.ZT_WORKER_SYMBOLS??"").split(",").map(s=>s.trim()).includes(symbolId)) return unavailable();
      try {
        const account = await getBridgeAccount();
        if (account.accountType !== "demo" || account.login !== process.env.MT5_LOGIN?.trim() || ![account.login,"MT5-"+account.login].includes(session.loginid??"")) return unavailable();
        const market = await getBridgeMarket(symbolId);
        return NextResponse.json({symbol:symbolId,lastPrice:market.bid,bid:market.bid,ask:market.ask,timestamp:market.observedAt,marketOpen:true},{headers:{"Cache-Control":"no-store"}});
      } catch { return unavailable(); }
    }
    const ticker = await fetchMarketTicker(symbolId);
    return NextResponse.json(
      {
        ...ticker,
        marketOpen:
          ticker.marketOpen === false || !isSymbolMarketOpen(symbol)
            ? false
            : true,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: error.message, code: "AUTH_REQUIRED" },
        { status: error.statusCode, headers: { "Cache-Control": "no-store" } },
      );
    }
    const mapped = marketDataErrorResponse(error);
    return NextResponse.json(mapped.body, {
      status: mapped.status,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
