"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { formatPrice, marketPriceDecimals } from "@/lib/format";
import type { OrderBook as OrderBookType, SymbolInfo } from "./types";

interface OrderBookProps {
  orderBook: OrderBookType;
  symbol: SymbolInfo;
  lastPrice: number;
}

export function OrderBook({ orderBook, symbol, lastPrice }: OrderBookProps) {
  const { asks, bids, spread, spreadPercent } = orderBook;
  const decimals = marketPriceDecimals(lastPrice, symbol);

  // Cumulative max across both sides for depth-bar normalization.
  const maxTotal = useMemo(() => {
    const askMax = asks.length ? asks[asks.length - 1].total : 0;
    const bidMax = bids.length ? bids[bids.length - 1].total : 0;
    return Math.max(askMax, bidMax, 1);
  }, [asks, bids]);

  // Asks are stored ascending (best ask first). Display reversed so the
  // best ask sits right above the spread row.
  const asksDisplay = useMemo(() => asks.slice(0, 6).reverse(), [asks]);

  const lastUp = lastPrice >= orderBook.midPrice;

  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--panel-border)] bg-[#0d1117] animate-fade-in-up">
      <div className="flex items-center justify-between border-b border-[var(--panel-border)] px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground">
          Order Book · Top 6
        </h2>
        <span className="text-[11px] text-muted-foreground">
          {symbol.label}
        </span>
      </div>

      {/* Column headers */}
      <div className="grid grid-cols-3 px-3 py-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        <span className="text-left">Price</span>
        <span className="text-right">Amount</span>
        <span className="text-right">Total</span>
      </div>

      {/* Asks */}
      <div className="flex max-h-[144px] flex-col justify-end overflow-y-auto">
        {symbol.assetClass !== "crypto" && (
          <div className="px-3 py-5 text-center text-xs text-muted-foreground">
            Order book data is not provided for this read-only market.
          </div>
        )}
        {asksDisplay.map((row, i) => {
          const depthPct = (row.total / maxTotal) * 100;
          return (
            <div
              key={`ask-${i}`}
              className="relative grid grid-cols-3 px-3 py-[3px] text-xs transition-colors hover:bg-[#11161f]"
            >
              <div
                className="absolute inset-y-0 right-0 bg-gradient-to-l from-[#ea3943]/20 to-transparent"
                style={{ width: `${depthPct}%` }}
              />
              <span className="relative z-10 text-left font-mono tabular-nums text-[var(--bear)]">
                {formatPrice(row.price, decimals)}
              </span>
              <span className="relative z-10 text-right font-mono tabular-nums text-foreground/80">
                {row.amount.toFixed(4)}
              </span>
              <span className="relative z-10 text-right font-mono tabular-nums text-foreground/60">
                {row.total.toFixed(3)}
              </span>
            </div>
          );
        })}
      </div>

      {/* Spread / last price row */}
      <div className="my-1 flex items-center justify-between border-y border-[var(--panel-border)] bg-[#0a0e17] px-3 py-1.5">
        <div className="flex items-baseline gap-2">
          <span
            className={cn(
              "font-mono text-base font-bold tabular-nums",
              lastUp ? "text-[var(--bull)]" : "text-[var(--bear)]",
            )}
          >
            {formatPrice(lastPrice, decimals)}
          </span>
          <span
            className={cn(
              "text-[10px] font-medium",
              lastUp ? "text-[var(--bull)]" : "text-[var(--bear)]",
            )}
          >
            {lastUp ? "^" : "v"}
          </span>
        </div>
        {symbol.assetClass === "crypto" ? (
          <div className="flex flex-col items-end leading-none">
            <span className="text-[10px] text-muted-foreground">Spread</span>
            <span className="font-mono text-[11px] tabular-nums text-foreground/80">
              {formatPrice(spread, decimals)} ({spreadPercent.toFixed(3)}%)
            </span>
          </div>
        ) : (
          <span className="text-[10px] text-muted-foreground">
            Quote only · no order book
          </span>
        )}
      </div>

      {/* Bids */}
      <div className="flex max-h-[144px] flex-col overflow-y-auto">
        {bids.slice(0, 6).map((row, i) => {
          const depthPct = (row.total / maxTotal) * 100;
          return (
            <div
              key={`bid-${i}`}
              className="relative grid grid-cols-3 px-3 py-[3px] text-xs transition-colors hover:bg-[#11161f]"
            >
              <div
                className="absolute inset-y-0 right-0 bg-gradient-to-l from-[#16c784]/20 to-transparent"
                style={{ width: `${depthPct}%` }}
              />
              <span className="relative z-10 text-left font-mono tabular-nums text-[var(--bull)]">
                {formatPrice(row.price, decimals)}
              </span>
              <span className="relative z-10 text-right font-mono tabular-nums text-foreground/80">
                {row.amount.toFixed(4)}
              </span>
              <span className="relative z-10 text-right font-mono tabular-nums text-foreground/60">
                {row.total.toFixed(3)}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
