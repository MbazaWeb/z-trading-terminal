"use client";

import { useCallback, useState } from "react";
import { Header } from "@/components/trading/Header";
import { StatsStrip } from "@/components/trading/StatsStrip";
import { CandlestickChart } from "@/components/trading/CandlestickChart";
import { OrderBook } from "@/components/trading/OrderBook";
import { TradePanel } from "@/components/trading/TradePanel";
import { BottomPanel } from "@/components/trading/BottomPanel";
import type { MarketState } from "@/components/trading/useMarketData";
import type { ChartType, IndicatorState } from "@/components/trading/types";

interface TradingViewProps {
  market: MarketState;
  /**
   * When true the TradePanel is hidden and the chart / order book / recent
   * trades are rendered view-only. Used for guest browsing (no auth).
   */
  viewOnly?: boolean;
}

/**
 * Trading view — renders the live chart, order book, trade panel (with agent
 * consensus integration), and recent-trades bottom panel. All data comes from
 * the shared `useMarketData` hook and server-side market provider routes.
 */
export function TradingView({ market, viewOnly }: TradingViewProps) {
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [indicators, setIndicators] = useState<IndicatorState>({
    sma7: false,
    sma25: true,
    sma99: false,
  });

  const toggleIndicator = useCallback((key: keyof IndicatorState) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  return (
    <div className="flex flex-col">
      <Header
        symbols={market.symbols}
        activeSymbol={market.activeSymbol}
        livePrice={market.livePrice}
        activeMarketOpen={market.stats.marketOpen}
        onSelectSymbol={market.selectSymbol}
      />

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-2 py-2 sm:px-3 sm:py-3">
        <StatsStrip
          stats={market.stats}
          candles={market.candles}
          symbol={market.activeSymbol}
          direction={market.lastPriceDirection}
        />

        {market.activeSymbol.id.startsWith("mt5:")&&<div className="mt-2 flex flex-wrap gap-4 rounded border border-[var(--panel-border)] p-2 text-xs">
          <span>MT5 · {market.activeSymbol.label}</span>
          <span>Bid: {market.stats.bid??"Unavailable"}</span>
          <span>Ask: {market.stats.ask??"Unavailable"}</span>
          <span>{market.stats.quoteFresh===true?"Fresh quote":market.stats.observedAt?"Stale quote — not executable":"Quote unavailable"}</span>
          {market.stats.observedAt&&<span>{new Date(market.stats.observedAt).toLocaleString()}</span>}
        </div>}
        <div className="mt-2 grid items-start grid-cols-1 gap-2 sm:mt-3 sm:gap-3 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-w-0 flex-col gap-2 sm:gap-3">
            <CandlestickChart
              analyzerEnabled={!viewOnly && (market.activeSymbol.id.startsWith("mt5:") || ["XAUUSD","EURUSD","GBPUSD","USDJPY","US500"].includes(market.activeSymbol.id))}
              candles={market.candles}
              symbol={market.activeSymbol}
              timeframe={market.timeframe}
              chartType={chartType}
              indicators={indicators}
              onTimeframeChange={market.setTimeframe}
              onChartTypeChange={setChartType}
              onToggleIndicator={toggleIndicator}
            />
            <div className="min-w-0">
          <BottomPanel
            trades={market.trades}
            symbols={market.symbols}
            activeSymbolId={market.activeSymbol.id}
            livePrice={market.livePrice}
            onSelectSymbol={market.selectSymbol}
          />
        </div>
          </div>

          <div className="flex min-w-0 flex-col gap-2 sm:gap-3">
            <OrderBook
              orderBook={market.orderBook}
              symbol={market.activeSymbol}
              lastPrice={market.livePrice}
            />
            {viewOnly ? (
              <ViewOnlyNotice />
            ) : (
              <TradePanel
                symbol={market.activeSymbol}
                livePrice={market.livePrice}
                candles={market.candles}
                stats={market.stats}
              />
            )}
          </div>
        </div>


      </main>

      <footer className="mt-auto border-t border-[var(--panel-border)] bg-[#070a11] px-4 py-3">
        <div className="mx-auto flex max-w-[1600px] flex-col items-center justify-between gap-1 text-[11px] text-muted-foreground sm:flex-row">
          <span className="font-medium tracking-wider text-foreground/70">
            Z TERMINAL
          </span>
          <span>
            Multi-market data preview. Non-crypto markets are read-only.
          </span>
          <span className="font-mono tabular-nums">v1.2.0 / live</span>
        </div>
      </footer>
    </div>
  );
}

function ViewOnlyNotice() {
  return (
    <section className="flex flex-col rounded-xl border border-[var(--panel-border)] bg-[#0d1117] p-4">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground">
        Trade
      </h2>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        Sign in to place trades. The market dashboard (chart, order book,
        ticker tape, recent trades) is fully accessible as a guest.
      </p>
    </section>
  );
}
