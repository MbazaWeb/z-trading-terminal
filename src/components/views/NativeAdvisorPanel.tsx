"use client";
import { useEffect, useState } from "react";
type Scan = {symbol:string;reason:string;advisors?:{dayTrader:{action:string;reason:string};kronos:{status:string;action:string;expectedReturn?:number};consensus:{action:string;buys:number;sells:number;holds:number}}};
type Snapshot = {updatedAt:number;stale:boolean;status:{status:string;results:Scan[]}};
export function NativeAdvisorPanel() {
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function refresh(){
      try {
        const r=await fetch("/api/ai/advisors",{cache:"no-store",signal:controller.signal});
        if(!r.ok) throw new Error("Select owner MT5 demo account");
        const data=await r.json();
        if(!controller.signal.aborted){setSnapshot(data.snapshot);setError("");}
      } catch {
        if(!controller.signal.aborted){setSnapshot(null);setError("Advisor data unavailable");}
      } finally {if(!controller.signal.aborted) timer=setTimeout(refresh,5000);}
    }
    void refresh();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[]);
  return <section className="my-4 rounded-xl border border-[var(--panel-border)] bg-[#0d1117] p-4">
    <h2 className="text-sm font-semibold">Native broker advisors</h2>
    <p className="text-xs text-muted-foreground">Kronos + Day Trader · MT5 demo · Advisory only</p>
    <p className="mt-2 text-xs">{error || (!snapshot?"Waiting for worker snapshot":snapshot.stale?"Stale snapshot — not live":snapshot.status.status)}</p>
    {snapshot && <p className="text-xs text-muted-foreground">Last cycle: {new Date(snapshot.updatedAt).toLocaleString()}</p>}
    {!snapshot?.stale && snapshot?.status.results.map(row=><div key={row.symbol} className="mt-3 rounded border border-[var(--panel-border)] p-3">
      <h3 className="font-semibold text-sm">{row.symbol}</h3>
      {row.advisors ? <div className="grid gap-2 sm:grid-cols-2">
        <div><p className="text-xs">Kronos: {row.advisors.kronos.status==="ready"?row.advisors.kronos.action:"Unavailable"}</p>
        {typeof row.advisors.kronos.expectedReturn==="number" && <p className="text-xs text-muted-foreground">15m forecast: {(row.advisors.kronos.expectedReturn*100).toFixed(3)}%</p>}</div>
        <div><p className="text-xs">Day Trader: {row.advisors.dayTrader.action}</p><p className="text-xs text-muted-foreground">{row.advisors.dayTrader.reason}</p></div>
        <p className="text-xs sm:col-span-2">Advisory consensus: {row.advisors.consensus.action} · {row.advisors.consensus.buys} buy / {row.advisors.consensus.sells} sell / {row.advisors.consensus.holds} hold</p>
      </div>:<p className="text-xs text-muted-foreground">{row.reason}</p>}
    </div>)}
  </section>;
}
