import { NextResponse } from "next/server";
import { publicMarketSymbols } from "@/lib/markets/service";
import type { AssetClass } from "@/lib/markets/types";

const ASSET_CLASSES = new Set<AssetClass>([
  "crypto",
  "forex",
  "index",
  "commodity",
  "stock",
]);

export async function GET(request: Request) {
  const requestedClass = new URL(request.url).searchParams.get("assetClass");
  if (requestedClass && !ASSET_CLASSES.has(requestedClass as AssetClass)) {
    return NextResponse.json(
      { error: "Unknown assetClass", code: "INVALID_QUERY" },
      { status: 400 },
    );
  }
  return NextResponse.json(
    publicMarketSymbols(requestedClass as AssetClass | undefined),
    { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } },
  );
}
