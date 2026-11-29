"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isSymbolMarketOpen } from "@/lib/markets/hours";
import { useAuthStore } from "@/lib/authStore";
import { toast } from "sonner";
import {
  fetchCandles,
  fetchOrderBook,
  fetchRecentTrades,
  fetchTicker,
  findSymbol,
} from "@/lib/binance";
import { PUBLIC_SYMBOLS } from "@/lib/markets/public-registry";
import {
  formatAmount,
  formatCompact,
  formatPrice,
  priceDecimals,
} from "@/lib/format";
import { smaSeries } from "@/lib/agents/indicators";
import type {
  Candle,
  OrderBook,
  SymbolInfo,
  TickerStats,
  Timeframe,
  Trade,
} from "./types";

export const SYMBOLS: SymbolInfo[] = PUBLIC_SYMBOLS;

export const TIMEFRAMES: Timeframe[] = [
  "1m",
  "5m",
  "15m",
  "1H",
  "4H",
  "1D",
  "1W",
];

export const TIMEFRAME_LABEL: Record<Timeframe, string> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "1H": "1H",
  "4H": "4H",
  "1D": "1D",
  "1W": "1W",
};

// ---- Format helpers (re-exported for downstream components) ----------------

export {
  formatAmount,
  formatCompact,
  formatPrice,
  priceDecimals,
  smaSeries as sma,
};

// ---- Hook return type -------------------------------------------------------

export interface MarketState {
  symbols: SymbolInfo[];
  activeSymbol: SymbolInfo;
  timeframe: Timeframe;
  candles: Candle[];
  stats: TickerStats;
  orderBook: OrderBook;
  trades: Trade[];
  lastPriceDirection: "up" | "down" | "flat";
  /** Live mid/last price for the active symbol. */
  livePrice: number;
  /** Switch the active symbol by id. */
  selectSymbol: (id: string) => void;
  /** Switch the chart timeframe. */
  setTimeframe: (tf: Timeframe) => void;
  /** True while the initial fetch is in flight. */
  loading: boolean;
  /** Last error message from the market data API (null when healthy). */
  error: string | null;
}

// Empty defaults so consumers can render a skeleton before the first fetch
// resolves without crashing on undefined fields.
const EMPTY_STATS: TickerStats = {
  lastPrice: 0,
  open24h: 0,
  changeAbs: 0,
  changePercent: 0,
  high24h: 0,
  low24h: 0,
  volume24h: 0,
  volumeBase24h: 0,
};

const EMPTY_ORDER_BOOK: OrderBook = {
  asks: [],
  bids: [],
  spread: 0,
  spreadPercent: 0,
  midPrice: 0,
};

export function useMarketData(initialSymbolId = "BTCUSDT"): MarketState {
  const [activeSymbolId, setActiveSymbolId] = useState(initialSymbolId);
  const [timeframe, setTimeframe] = useState<Timeframe>("15m");

  const connected=useAuthStore(s=>s.isAuthenticated&&s.provider==="metatrader"&&s.accountType==="demo");
  const [discovered,setDiscovered]=useState<SymbolInfo[]>([]);
  useEffect(()=>{
    if(!connected)return;
    const ac=new AbortController();
    fetch("/api/mt5/symbols",{signal:ac.signal,cache:"no-store"}).then(async r=>{
      if(!r.ok)throw new Error("Broker discovery unavailable");
      const d=await r.json() as {symbols:{symbol:string;description:string;tickSize:number}[]};
      const rows=d.symbols.filter(s=>/^[A-Za-z0-9._-]{1,32}$/.test(s.symbol)).map((s):SymbolInfo=>{
        const known=PUBLIC_SYMBOLS.find(p=>p.id===s.symbol&&p.assetClass!=="crypto");
        return {...known,id:"mt5:"+s.symbol,label:s.symbol,displayName:s.symbol,name:s.description,base:s.symbol,quote:"",baseCurrency:s.symbol,quoteCurrency:"",assetClass:known?.assetClass??"commodity",kind:known?.kind??"commodity",readOnly:true,tickSize:s.tickSize};
      });
      if(!ac.signal.aborted){setDiscovered(rows);const first=rows.find(s=>s.id==="mt5:XAUUSD")??rows[0];if(first)setActiveSymbolId(first.id);}
    }).catch(()=>{if(!ac.signal.aborted)setDiscovered([]);});
    return()=>ac.abort();
  },[connected]);
  const available=useMemo(()=>connected?[...discovered,...SYMBOLS]:SYMBOLS,[connected,discovered]);
  const activeSymbol = useMemo(
    () => {
      const found = available.find((s) => s.id === activeSymbolId);
      if (found) return found;
      const fallback = findSymbol(activeSymbolId);
      return {
        id: fallback.id,
        label: fallback.label,
        base: fallback.base,
        quote: fallback.quote,
        kind: "crypto" as const,
        displayName: fallback.label,
        assetClass: "crypto" as const,
        readOnly: true as const,
        quoteCurrency: fallback.quote,
        baseCurrency: fallback.base,
        name: fallback.name,
      };
    },
    [activeSymbolId,available],
  );

  const [candles, setCandles] = useState<Candle[]>([]);
  const [stats, setStats] = useState<TickerStats>(EMPTY_STATS);
  const [orderBook, setOrderBook] = useState<OrderBook>(EMPTY_ORDER_BOOK);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [livePrice, setLivePrice] = useState(0);
  const [lastPriceDirection, setLastPriceDirection] = useState<
    "up" | "down" | "flat"
  >("flat");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Track the previous live price so we can derive a direction without an
  // extra render cycle.
  const prevPriceRef = useRef(0);

  // Non-crypto providers supply candles and tickers only; the optional
  // Binance order book and recent-trade feeds remain crypto-only.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      try {
        const [c, t, ob, rt] = await Promise.all([
          activeSymbol.id.startsWith("mt5:") ? fetch("/api/mt5/candles?"+new URLSearchParams({symbol:activeSymbol.id.slice(4),interval:timeframe.toLowerCase(),limit:"150"}),{cache:"no-store"}).then(async r=>{if(!r.ok)throw new Error("Broker history unavailable");return await r.json() as Candle[];}) : fetchCandles(activeSymbol.id, timeframe, 150),
          !activeSymbol.id.startsWith("mt5:") && isSymbolMarketOpen(activeSymbol) ? fetchTicker(activeSymbol.id).catch(()=>null) : Promise.resolve(null),
          !activeSymbol.id.startsWith("mt5:") && activeSymbol.assetClass === "crypto"
            ? fetchOrderBook(activeSymbol.id, 20)
            : Promise.resolve(EMPTY_ORDER_BOOK),
          activeSymbol.assetClass === "crypto"
            ? fetchRecentTrades(activeSymbol.id, 30)
            : Promise.resolve([] as Trade[]),
        ]);
        if (cancelled) return;
        setCandles(c);
        if(!activeSymbol.id.startsWith("mt5:"))setStats(t ?? {...EMPTY_STATS,marketOpen:isSymbolMarketOpen(activeSymbol)});
        setOrderBook(ob);
        setTrades(rt);
        if(!activeSymbol.id.startsWith("mt5:")){
          setLivePrice(t?.lastPrice ?? 0);
          prevPriceRef.current = t?.lastPrice ?? 0;
          setLastPriceDirection("flat");
        }
        setError(null);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (!cancelled) {
          setError(msg);
          toast.error("Failed to load market data", {
            description: msg,
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [activeSymbol.id, timeframe]);

  useEffect(()=>{
    if(!activeSymbol.id.startsWith("mt5:"))return;
    const ac=new AbortController();
    let busy=false;
    const timer=setInterval(async()=>{
      if(busy)return;
      busy=true;
      try{
        const r=await fetch("/api/mt5/candles?"+new URLSearchParams({symbol:activeSymbol.id.slice(4),interval:timeframe.toLowerCase(),limit:"150"}),{signal:ac.signal,cache:"no-store"});
        if(r.ok){const rows=await r.json() as Candle[];if(!ac.signal.aborted)setCandles(rows);}
      }catch{/* retain last confirmed history */}finally{busy=false;}
    },15000);
    return()=>{ac.abort();clearInterval(timer);};
  },[activeSymbol.id,timeframe]);

  // Native quotes are independent of historical candles and public feeds.
  useEffect(()=>{
    if(!activeSymbol.id.startsWith("mt5:"))return;
    const ac=new AbortController();
    let busy=false;
    const symbol=activeSymbol.id.slice(4);
    async function refresh(){
      if(busy||ac.signal.aborted)return;
      busy=true;
      try{
        const r=await fetch("/api/mt5/quote?"+new URLSearchParams({symbol}),{signal:ac.signal,cache:"no-store"});
        if(!r.ok)throw new Error("Broker quote unavailable");
        const q=await r.json();
        if(q.symbol!==symbol||!Number.isFinite(q.bid)||!Number.isFinite(q.ask)||q.bid<=0||q.ask<q.bid||!Number.isFinite(q.observedAt)||q.observedAt>Date.now())throw new Error("Invalid broker quote");
        if(ac.signal.aborted)return;
        const fresh=q.fresh===true&&Date.now()-q.observedAt<=60000;
        setStats({...EMPTY_STATS,lastPrice:q.bid,bid:q.bid,ask:q.ask,observedAt:q.observedAt,quoteFresh:fresh});
        setLivePrice(fresh?q.bid:0);
        setLastPriceDirection(fresh?(q.bid>prevPriceRef.current?"up":q.bid<prevPriceRef.current?"down":"flat"):"flat");
        prevPriceRef.current=fresh?q.bid:0;
      }catch{if(!ac.signal.aborted){setLivePrice(0);setStats(EMPTY_STATS);setLastPriceDirection("flat");}}
      finally{busy=false;}
    }
    void refresh();
    const timer=setInterval(refresh,5000);
    return()=>{ac.abort();clearInterval(timer);};
  },[activeSymbol.id]);

  // Poll ticker every 5s — keeps the live price + 24h stats fresh.
  useEffect(() => {
    const id = setInterval(async () => {
      if(activeSymbol.id.startsWith("mt5:")||!isSymbolMarketOpen(activeSymbol)) return;
      try {
        const t = await fetchTicker(activeSymbol.id);
        setStats(t);
        const prev = prevPriceRef.current;
        setLastPriceDirection(
          t.lastPrice > prev ? "up" : t.lastPrice < prev ? "down" : "flat",
        );
        prevPriceRef.current = t.lastPrice;
        setLivePrice(t.lastPrice);
        if(activeSymbol.assetClass !== "crypto") return;
        // Patch the last candle so the chart reflects the live price.
        setCandles((prev) => {
          if (prev.length === 0) return prev;
          const last = prev[prev.length - 1];
          return [
            ...prev.slice(0, -1),
            {
              ...last,
              close: t.lastPrice,
              high: Math.max(last.high, t.lastPrice),
              low: Math.min(last.low, t.lastPrice),
            },
          ];
        });
      } catch {
        // Silently ignore polling errors — the previous values stay on screen.
      }
    }, 5000);
    return () => clearInterval(id);
  }, [activeSymbol.id, activeSymbol.assetClass]);

  // Poll order book every 3s.
  useEffect(() => {
    if (activeSymbol.id.startsWith("mt5:") || activeSymbol.assetClass !== "crypto") return;
    const id = setInterval(async () => {
      try {
        const ob = await fetchOrderBook(activeSymbol.id, 20);
        setOrderBook(ob);
      } catch {
        /* keep last known */
      }
    }, 3000);
    return () => clearInterval(id);
  }, [activeSymbol.id, activeSymbol.assetClass]);

  // Poll recent trades every 6s.
  useEffect(() => {
    if (activeSymbol.assetClass !== "crypto") return;
    const id = setInterval(async () => {
      try {
        const rt = await fetchRecentTrades(activeSymbol.id, 30);
        setTrades(rt);
      } catch {
        /* keep last known */
      }
    }, 6000);
    return () => clearInterval(id);
  }, [activeSymbol.id, activeSymbol.assetClass]);

  const selectSymbol = useCallback((id: string) => {
    setCandles([]);setStats(EMPTY_STATS);setLivePrice(0);setOrderBook(EMPTY_ORDER_BOOK);setTrades([]);
    setActiveSymbolId(id);
  }, []);

  const setTimeframeSafe = useCallback((tf: Timeframe) => setTimeframe(tf), []);

  return {
    symbols: available,
    activeSymbol,
    timeframe,
    candles,
    stats,
    orderBook,
    trades,
    lastPriceDirection,
    setTimeframe: setTimeframeSafe,
    selectSymbol,
    livePrice,
    loading,
    error,
  };
}
