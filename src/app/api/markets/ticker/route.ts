import { NextResponse } from "next/server";
import { isSymbolMarketOpen } from "@/lib/markets/hours";
import { marketDataErrorResponse } from "@/lib/markets/errors";
import { fetchMarketTicker } from "@/lib/markets/service";
import { getSymbol } from "@/lib/markets/registry";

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
    const mapped = marketDataErrorResponse(error);
    return NextResponse.json(mapped.body, {
      status: mapped.status,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
