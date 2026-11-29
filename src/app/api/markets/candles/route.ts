import { NextResponse } from "next/server";
import { AuthError } from "@/lib/auth/session";
import { marketDataErrorResponse } from "@/lib/markets/errors";
import { fetchMarketCandles, normalizeInterval } from "@/lib/markets/service";
import { getSymbol } from "@/lib/markets/registry";
import { getMetaApiMarketContext } from "@/lib/markets/user-account";

const MAX_LIMIT = 1000;
const ALLOWED_INTERVALS = new Set(["1m", "5m", "15m", "1h", "4h", "1d", "1w"]);

export async function GET(request: Request) {
  // TODO: add per-IP rate limiting when the application rate limiter is available.
  const url = new URL(request.url);
  const symbol = url.searchParams.get("symbol")?.trim();
  const intervalParam = url.searchParams.get("interval")?.trim() || "1h";
  const limitParam = url.searchParams.get("limit") ?? "200";
  const limit = Number(limitParam);

  if (!symbol) {
    return NextResponse.json(
      { error: "symbol is required", code: "INVALID_QUERY" },
      { status: 400 },
    );
  }
  if (!Number.isInteger(limit) || limit < 1) {
    return NextResponse.json(
      { error: "limit must be a positive integer", code: "INVALID_QUERY" },
      { status: 400 },
    );
  }
  if (!ALLOWED_INTERVALS.has(intervalParam.toLowerCase())) {
    return NextResponse.json(
      { error: "Unsupported interval", code: "INVALID_QUERY" },
      { status: 400 },
    );
  }

  try {
    const interval = normalizeInterval(intervalParam);
    const marketSymbol = getSymbol(symbol);
    const context =
      marketSymbol.provider === "metaapi"
        ? await getMetaApiMarketContext()
        : undefined;
    const candles = await fetchMarketCandles(
      symbol,
      interval,
      Math.min(limit, MAX_LIMIT),
      context,
    );
    return NextResponse.json(candles, {
      headers: {
        "Cache-Control": context
          ? "private, no-store"
          : "public, s-maxage=15, stale-while-revalidate=30",
      },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        { error: error.message, code: "AUTH_REQUIRED" },
        { status: error.statusCode, headers: { "Cache-Control": "no-store" } },
      );
    }
    const mapped = marketDataErrorResponse(error);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
