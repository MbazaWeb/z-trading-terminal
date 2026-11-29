"use client";

import { useMemo, useEffect, useState, useRef } from "react";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { useAuthStore } from "@/lib/authStore";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatMarketPrice } from "@/lib/format";
import type { SymbolInfo, Trade } from "./types";

interface BottomPanelProps {
  trades: Trade[];
  symbols: SymbolInfo[];
  activeSymbolId: string;
  livePrice: number;
  onSelectSymbol: (id: string) => void;
}

type PositionRow={id:string;positionTicket?:string;stopLoss?:number;takeProfit?:number;symbol:string;side:string;volume:number;openedAt:number;closedAt:number|null;status:"open"|"closed";pnl:number};
function AccountTrades(){
 const [data,setData]=useState<{rows:PositionRow[];currency:string;closeEnabled?:boolean;protectEnabled?:boolean}|null>(null);
 const refreshBalance=useAuthStore(s=>s.refreshBalance);
 const [selected,setSelected]=useState<PositionRow|null>(null);
 const [editing,setEditing]=useState<PositionRow|null>(null);
 const [sl,setSl]=useState("");const [tp,setTp]=useState("");
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 const [blocked,setBlocked]=useState<string[]>([]);
 const [result,setResult]=useState("");
 const [refresh,setRefresh]=useState(0);
 const [message,setMessage]=useState("Loading account trades…");
 useEffect(()=>{
  let stopped=false;let timer:ReturnType<typeof setTimeout>;const controller=new AbortController();
  async function load(){try{
   const r=await fetch("/api/mt5/recent-positions",{cache:"no-store",signal:controller.signal});const body=await r.json();
   if(!stopped){setData(r.ok?body:null);setMessage(r.ok?"No recent positions":body.error??"Trade history unavailable");}
  }catch{if(!stopped){setData(null);setMessage("Trade history unavailable");}}
  finally{if(!stopped)timer=setTimeout(load,15000);}
  }void load();return()=>{stopped=true;controller.abort();clearTimeout(timer);};
 },[refresh]);
 async function closeSelected(){
  if(lock.current||!selected?.positionTicket||!data?.closeEnabled||blocked.includes(selected.id))return;
  const p=selected;lock.current=true;setBusy(true);setResult("Closing position...");
  try{
   const r=await fetch("/api/mt5/close",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({positionTicket:p.positionTicket,expectedIdentifier:p.id,expectedVolume:p.volume,confirmed:true})});
   const d=await r.json();
   if(r.ok&&d.status==="confirmed"&&d.positionTicket===p.positionTicket&&typeof d.dealId==="string"){setResult("MT5 confirmed close #"+d.dealId);setBlocked(b=>[...b,p.id]);}
   else if(r.ok||r.status>=500){setBlocked(b=>[...b,p.id]);setResult("Close outcome unknown. Verify MT5 history before retrying.");}
   else setResult(d.error??"Close rejected");
  }catch{setBlocked(b=>[...b,p.id]);setResult("Connection interrupted. Verify MT5 history before retrying.");}
  finally{setBusy(false);lock.current=false;setSelected(null);setRefresh(n=>n+1);void refreshBalance();}
 }
 async function saveProtection(){
 if(lock.current||!editing?.positionTicket||!data?.protectEnabled||blocked.includes(editing.id))return;
 const p=editing,stopLoss=Number(sl),takeProfit=Number(tp);
 if(![stopLoss,takeProfit].every(n=>Number.isFinite(n)&&n>0)){setResult("Enter positive SL and TP prices");return;}
 lock.current=true;setBusy(true);
 try{
 const r=await fetch("/api/mt5/protect",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({positionTicket:p.positionTicket,expectedIdentifier:p.id,stopLoss,takeProfit,confirmed:true})});
 const d=await r.json();
 if(r.ok&&d.status==="confirmed"&&d.positionTicket===p.positionTicket&&d.stopLoss===stopLoss&&d.takeProfit===takeProfit)setResult("MT5 confirmed updated SL/TP");
 else if(r.ok||r.status>=500){setBlocked(b=>[...b,p.id]);setResult("Protection outcome unknown. Verify MT5 before retrying.");}
 else setResult(d.error??"Protection rejected");
 }catch{setBlocked(b=>[...b,p.id]);setResult("Protection outcome unknown. Verify MT5 before retrying.");}
 finally{lock.current=false;setBusy(false);setEditing(null);setRefresh(n=>n+1);}
 }
 const closed=data?.rows.filter(r=>r.status==="closed")??[];
 const money=(n:number)=>(n>0?"+":"")+n.toFixed(2)+" "+(data?.currency??"");
 const color=(n:number)=>n>0?"text-[var(--bull)]":n<0?"text-[var(--bear)]":"text-muted-foreground";
 const date=(n:number)=>new Date(n).toLocaleString();
 return <div className="p-2 text-xs">
  {data&&<div className="flex flex-wrap gap-4 pb-2"><span className={color(1)}>Won: {money(closed.reduce((s,r)=>s+Math.max(0,r.pnl),0))}</span><span className={color(-1)}>Lost: {money(closed.reduce((s,r)=>s+Math.min(0,r.pnl),0))}</span><span>Net: {money(closed.reduce((s,r)=>s+r.pnl,0))}</span><span className="text-muted-foreground">Displayed positions · last 30 days</span></div>}
  {!data?.rows.length?<p className="p-4 text-center text-muted-foreground">{message}</p>:<div className="max-h-64 overflow-auto"><table className="w-full whitespace-nowrap text-left"><thead><tr>{["Market","Side","Lots","Start","End","Status","P/L","Action"].map(h=><th key={h} className="p-2 text-muted-foreground">{h}</th>)}</tr></thead><tbody>{data.rows.map(r=><tr key={r.id} className="border-t border-[var(--panel-border)]">{[r.symbol,r.side.toUpperCase(),r.volume,date(r.openedAt),r.closedAt?date(r.closedAt):"—",r.status.toUpperCase()].map((v,i)=><td key={i} className="p-2">{v}</td>)}<td className={"p-2 "+color(r.pnl)}>{money(r.pnl)}{r.status==="open"?" (floating)":""}</td><td className="p-2">{r.status==="open"&&r.positionTicket&&<button type="button" disabled={!data.closeEnabled||busy||blocked.includes(r.id)} onClick={()=>setSelected(r)} className="rounded border px-2 py-1 disabled:opacity-40">Close Trade</button>}{r.status==="open"&&r.positionTicket&&<button type="button" disabled={!data.protectEnabled||busy||blocked.includes(r.id)} onClick={()=>{setEditing(r);setSl(String(r.stopLoss??""));setTp(String(r.takeProfit??""));}} className="ml-2 rounded border px-2 py-1 disabled:opacity-40">Edit SL/TP</button>}</td></tr>)}</tbody></table></div>}
  <p role="status" className="py-2">{result}</p>
  <Dialog open={!!editing} onOpenChange={open=>{if(!open&&!busy)setEditing(null);}}><DialogContent><DialogHeader><DialogTitle>Edit SL/TP</DialogTitle><DialogDescription>Stop loss cannot be removed or widened. Review broker price levels before saving.</DialogDescription></DialogHeader>{editing&&<div className="space-y-3"><p>{editing.symbol} · {editing.side.toUpperCase()} · {editing.volume} lots</p><label className="block">Stop loss<input className="block w-full rounded border bg-transparent p-2" type="number" step="any" value={sl} onChange={e=>setSl(e.target.value)}/></label><label className="block">Take profit<input className="block w-full rounded border bg-transparent p-2" type="number" step="any" value={tp} onChange={e=>setTp(e.target.value)}/></label><button type="button" disabled={busy} onClick={()=>void saveProtection()} className="w-full rounded border py-2">{busy?"Saving...":"Confirm SL/TP"}</button></div>}</DialogContent></Dialog>
  <Dialog open={!!selected} onOpenChange={open=>{if(!open&&!busy)setSelected(null);}}><DialogContent><DialogHeader><DialogTitle>Close MT5 demo position</DialogTitle><DialogDescription>Close the full position at the current broker price. Final profit or loss may differ.</DialogDescription></DialogHeader>{selected&&<div className="space-y-2"><p>{selected.symbol} · {selected.side.toUpperCase()} · {selected.volume} lots</p><p>Floating P/L: {money(selected.pnl)}</p><button type="button" disabled={busy} onClick={()=>void closeSelected()} className="w-full rounded bg-red-700 py-2 text-white disabled:opacity-40">{busy?"Closing...":"Confirm close"}</button></div>}</DialogContent></Dialog>
 </div>;
}

function formatTradeTime(time: number): string {
  const d = new Date(time);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function BottomPanel({
  trades,
  symbols,
  activeSymbolId,
  livePrice,
  onSelectSymbol,
}: BottomPanelProps) {
  // Pairs tab: show only the active symbol's live price (we don't fetch every
  // symbol here to keep this lightweight — the TickerTape already does that).
  const pairs = useMemo(
    () =>
      symbols.map((s) => {
        const isActive = s.id === activeSymbolId;
        return { symbol: s, price: isActive ? livePrice : 0, isActive };
      }),
    [symbols, activeSymbolId, livePrice],
  );

  return (
    <section className="flex flex-col rounded-xl border border-[var(--panel-border)] bg-[#0d1117] animate-fade-in-up">
      <Tabs defaultValue="account" className="flex h-full flex-col gap-0">
        <div className="flex items-center justify-between border-b border-[var(--panel-border)] px-2 py-1.5">
          <TabsList className="h-8 bg-[#0a0e17] p-0.5">
            <TabsTrigger value="account" className="text-xs">Recent Trades</TabsTrigger>
            <TabsTrigger
              value="trades"
              className="h-7 rounded px-3 text-xs font-semibold data-[state=active]:bg-[#1c2230] data-[state=active]:text-foreground data-[state=active]:shadow-none"
            >
              Market Trades
            </TabsTrigger>
            <TabsTrigger
              value="pairs"
              className="h-7 rounded px-3 text-xs font-semibold data-[state=active]:bg-[#1c2230] data-[state=active]:text-foreground data-[state=active]:shadow-none"
            >
              Market Pairs
            </TabsTrigger>
          </TabsList>
          <span className="hidden text-[10px] text-muted-foreground sm:inline">
            {trades.length} market prints
          </span>
        </div>

        <TabsContent value="account"><AccountTrades /></TabsContent>
        {/* Recent trades (real Binance trades feed) */}
        <TabsContent value="trades" className="mt-0 flex-1 outline-none">
          <div className="grid grid-cols-3 px-3 py-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            <span className="text-left">Price</span>
            <span className="text-right">Amount</span>
            <span className="text-right">Time</span>
          </div>
          <div className="max-h-64 overflow-y-auto px-1 pb-2">
            {trades.length === 0 && (
              <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                {symbols.find((s) => s.id === activeSymbolId)?.assetClass ===
                "crypto"
                  ? "Waiting for trades..."
                  : "Recent trades are not available for this read-only market."}
              </div>
            )}
            {trades.map((t) => {
              const isBuy = t.side === "buy";
              return (
                <div
                  key={t.id}
                  className={cn(
                    "grid grid-cols-3 px-3 py-[3px] text-xs transition-colors hover:bg-[#11161f]",
                  )}
                >
                  <span
                    className={cn(
                      "text-left font-mono tabular-nums",
                      isBuy ? "text-[var(--bull)]" : "text-[var(--bear)]",
                    )}
                  >
                    {formatMarketPrice(
                      t.price,
                      symbols.find((s) => s.id === activeSymbolId) ?? symbols[0],
                    )}
                  </span>
                  <span className="text-right font-mono tabular-nums text-foreground/80">
                    {t.amount.toFixed(4)}
                  </span>
                  <span className="text-right font-mono tabular-nums text-muted-foreground">
                    {formatTradeTime(t.time)}
                  </span>
                </div>
              );
            })}
          </div>
        </TabsContent>

        {/* Market Pairs */}
        <TabsContent value="pairs" className="mt-0 flex-1 outline-none">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--panel-border)] text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-3 py-1.5 font-medium">Pair</th>
                  <th className="px-3 py-1.5 text-right font-medium">
                    Last Price
                  </th>
                  <th className="px-3 py-1.5 text-right font-medium">Type</th>
                </tr>
              </thead>
              <tbody>
                {pairs.map((p) => {
                  return (
                    <tr
                      key={p.symbol.id}
                      onClick={() => onSelectSymbol(p.symbol.id)}
                      className={cn(
                        "cursor-pointer border-b border-[var(--panel-border)]/50 transition-colors hover:bg-[#11161f]",
                        p.isActive && "bg-[#11161f]",
                      )}
                    >
                      <td className="px-3 py-1.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold">
                            {p.symbol.label}
                          </span>
                          {p.isActive && (
                            <span className="size-1.5 rounded-full bg-[var(--bull)] shadow-[0_0_6px_rgba(22,199,132,0.8)]" />
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                        {p.price > 0
                          ? formatMarketPrice(p.price, p.symbol)
                          : "--"}
                      </td>
                      <td className="px-3 py-1.5 text-right text-[11px] text-muted-foreground">
                        {p.symbol.assetClass}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </TabsContent>
      </Tabs>
    </section>
  );
}
