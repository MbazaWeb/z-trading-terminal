"use client";
import {useEffect,useState} from "react";
type Portfolio={currency:string;equity:number;observedAt:number;remainingRiskBeforeCosts:number|null;risk:{openRisk:number;dailyRealizedPnl:number;freeMargin:number}|null;positions:{identifier:string;symbol:string;volume:number;floatingPnl:number;stopLoss:number;takeProfit:number;quoteFresh:boolean;protected:boolean}[]};
export function PortfolioMonitor(){
 const [data,setData]=useState<Portfolio|null>(null);
 const [error,setError]=useState("");
 useEffect(()=>{
 const c=new AbortController();let timer:ReturnType<typeof setTimeout>;
 async function load(){
 try{const r=await fetch("/api/mt5/portfolio",{cache:"no-store",signal:c.signal});const d=await r.json();
 if(!r.ok||!Array.isArray(d.positions))throw new Error(d.error??"Portfolio unavailable");
 if(!c.signal.aborted){setData(d);setError("");}
 }catch(e){if(!c.signal.aborted){setData(null);setError(e instanceof Error?e.message:"Portfolio unavailable");}}
 finally{if(!c.signal.aborted)timer=setTimeout(load,15000);}
 }
 void load();return()=>{c.abort();clearTimeout(timer);};
 },[]);
 const money=(v:number|null|undefined)=>v==null?"Unavailable":v.toFixed(2)+" "+data?.currency;
 return <section className="rounded-xl border border-[var(--panel-border)] bg-[#0d1117] p-3 space-y-3">
 <h2 className="font-semibold">MT5 portfolio monitoring</h2>
 {error?<p role="alert" className="text-xs text-muted-foreground">{error}</p>:!data?<p className="text-xs">Loading broker portfolio...</p>:<>
 <p className="text-xs text-muted-foreground">Broker snapshot: {new Date(data.observedAt).toLocaleString()} · Refresh every 15 seconds</p>
 <div className="grid grid-cols-2 gap-2 md:grid-cols-3 text-xs">{[["Equity",money(data.equity)],["Floating P&L",money(data.positions.reduce((s,p)=>s+p.floatingPnl,0))],["Open positions",String(data.positions.length)],["Open risk",money(data.risk?.openRisk)],["Remaining risk before costs",money(data.remainingRiskBeforeCosts)],["Daily realized P&L",money(data.risk?.dailyRealizedPnl)]].map(([k,v])=><div key={k} className="rounded border border-[var(--panel-border)] p-2"><div className="text-muted-foreground">{k}</div><div className="font-semibold">{v}</div></div>)}</div>
 {(!data.risk||data.positions.some(p=>!p.protected||!p.quoteFresh))&&<p role="alert" className="text-xs text-amber-400">Risk evidence or position protection unavailable. New automated entries may be blocked.</p>}
 <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr>{["Market","Lots","P&L","SL","TP","Protection"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{data.positions.map(p=><tr key={p.identifier} className="border-t border-[var(--panel-border)]"><td className="p-2">{p.symbol}</td><td className="p-2">{p.volume}</td><td className="p-2">{money(p.floatingPnl)}</td><td className="p-2">{p.stopLoss||"None"}</td><td className="p-2">{p.takeProfit||"None"}</td><td className="p-2">{!p.quoteFresh?"Stale quote":p.protected?"Protected":"Unprotected"}</td></tr>)}</tbody></table></div>
 {!data.positions.length&&<p className="text-xs text-muted-foreground">No open broker positions.</p>}
 </>}
 </section>;
}
