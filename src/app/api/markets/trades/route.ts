import { NextResponse } from "next/server";
import { marketDataErrorResponse } from "@/lib/markets/errors";
import { fetchMarketRecentTrades } from "@/lib/markets/service";

export async function GET(request: Request) {
  // TODO: add per-IP rate limiting when the application rate limiter is available.
  const url = new URL(request.url);
  const symbol = url.searchParams.get("symbol")?.trim();
  const limit = Number(url.searchParams.get("limit") ?? "30");
  if (!symbol || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
    return NextResponse.json(
      { error: "symbol and a limit from 1 to 1000 are required", code: "INVALID_QUERY" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    return NextResponse.json(await fetchMarketRecentTrades(symbol, limit), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const mapped = marketDataErrorResponse(error);
    return NextResponse.json(mapped.body, {
      status: mapped.status,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
