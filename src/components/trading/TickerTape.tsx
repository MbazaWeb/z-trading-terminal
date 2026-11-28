"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchAllTickers } from "@/lib/binance";
import { formatMarketPrice } from "@/lib/format";
import { isSymbolMarketOpen } from "@/lib/markets/hours";
import { SYMBOLS } from "./useMarketData";
import type { SymbolInfo, TickerStats } from "./types";
import { cn } from "@/lib/utils";

interface TickerTapeProps {
  activeSymbolId: string;
  livePrice: number;
  activeChangePercent: number;
  activeMarketOpen?: boolean;
  onSelectSymbol: (id: string) => void;
}

interface TickerItem {
  symbol: SymbolInfo;
  price: number;
  change: number;
  marketOpen: boolean;
  isActive: boolean;
  hasData: boolean;
  groupStart: boolean;
}

const GROUP_ORDER = ["crypto", "forex", "index", "commodity", "stock"];
const GROUP_LABEL: Record<string, string> = {
  crypto: "Crypto",
  forex: "Forex",
  index: "Indices",
  commodity: "Commodities",
  stock: "Stocks",
};

export function TickerTape({
  activeSymbolId,
  livePrice,
  activeChangePercent,
  activeMarketOpen,
  onSelectSymbol,
}: TickerTapeProps) {
  const [allTickers, setAllTickers] = useState<Map<string, TickerStats>>(new Map());
  const [clock, setClock] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const map = await fetchAllTickers();
        if (!cancelled) {
          setAllTickers(map);
          setClock(Date.now());
        }
      } catch (error) {
        console.error("Failed to load market ticker tape data", error);
      }
    }
    void load();
    const refresh = setInterval(load, 60_000);
    const clock = setInterval(() => setClock(Date.now()), 60_000);
    return () => {
      cancelled = true;
      clearInterval(refresh);
      clearInterval(clock);
    };
  }, []);

  const items: TickerItem[] = useMemo(() => {
    const grouped = [...SYMBOLS].sort(
      (a, b) => GROUP_ORDER.indexOf(a.assetClass) - GROUP_ORDER.indexOf(b.assetClass),
    );
    return grouped.map((symbol, index) => {
      const ticker = allTickers.get(symbol.id);
      const isActive = symbol.id === activeSymbolId;
      const groupStart =
        index === 0 || grouped[index - 1].assetClass !== symbol.assetClass;
      return {
        symbol,
        price: isActive ? livePrice : ticker?.lastPrice ?? 0,
        change: isActive ? activeChangePercent : ticker?.changePercent ?? 0,
        marketOpen:
          (isActive ? activeMarketOpen : ticker?.marketOpen) === false
            ? false
            : isSymbolMarketOpen(
                symbol,
                clock ? new Date(clock) : new Date(0),
              ),
        isActive,
        hasData: isActive || ticker != null,
        groupStart,
      };
    });
  }, [
    allTickers,
    activeSymbolId,
    livePrice,
    activeChangePercent,
    activeMarketOpen,
    clock,
  ]);

  const loop = [...items, ...items];

  return (
    <div className="relative z-30 h-8 overflow-hidden border-b border-[var(--panel-border)] bg-[#070a11]">
      <div className="animate-ticker flex h-full w-max items-center whitespace-nowrap">
        {loop.map((item, idx) => {
          const up = item.change >= 0;
          return (
            <button
              key={`${item.symbol.id}-${idx}`}
              type="button"
              onClick={() => onSelectSymbol(item.symbol.id)}
              className={cn(
                "flex h-full items-center gap-2 border-r border-[var(--panel-border)] px-4 text-xs transition-colors hover:bg-[#11161f]",
                item.isActive && "bg-[#0d1117]",
              )}
            >
              {item.groupStart && (
                <span className="border-l border-[var(--panel-border)] pl-2 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {GROUP_LABEL[item.symbol.assetClass]}
                </span>
              )}
              <span className="font-semibold text-foreground/90">
                {item.symbol.displayName}
              </span>
              <span className="font-mono text-foreground/70">
                {!item.marketOpen
                  ? "Market closed"
                  : item.hasData && item.price > 0
                    ? formatMarketPrice(item.price, item.symbol)
                    : "Unavailable"}
              </span>
              {item.marketOpen && item.hasData && (
                <span
                  className={cn(
                    "font-mono",
                    up ? "text-[var(--bull)]" : "text-[var(--bear)]",
                  )}
                >
                  {up ? "+" : ""}
                  {item.change.toFixed(2)}%
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="pointer-events-none absolute inset-y-0 left-0 w-12 bg-gradient-to-r from-[#070a11] to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-[#070a11] to-transparent" />
    </div>
  );
}
