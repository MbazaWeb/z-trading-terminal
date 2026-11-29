"use client";
import { useEffect,useState } from "react";
type Vote={strategy:string;action:string};
type Decision={id:string;symbol:string;status:string;reason:string;createdAt:string;evidence?:{consensus?:{action?:string;votes?:Vote[]}}};
export function DecisionHistory(){
 const [rows,setRows]=useState<Decision[]>([]);
 const [error,setError]=useState("");
 const [loading,setLoading]=useState(true);
 const [market,setMarket]=useState("");
 const [status,setStatus]=useState("");
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
 const controller=new AbortController();
 let timer:ReturnType<typeof setTimeout>;
 async function load(){
 try{
 const r=await fetch("/api/ai/decisions",{cache:"no-store",signal:controller.signal});
 const d=await r.json();
 if(!r.ok||!Array.isArray(d.rows))throw new Error(d.error??"Decision history unavailable");
 if(!controller.signal.aborted){setRows(d.rows);setError("");}
 }catch(e){if(!controller.signal.aborted){setRows([]);setError(e instanceof Error?e.message:"Decision history unavailable");}}
 finally{if(!controller.signal.aborted){setLoading(false);timer=setTimeout(load,45000);}}
 }
 void load();return()=>{controller.abort();clearTimeout(timer);};
 },[revision]);
 const visible=rows.filter(r=>(!market||r.symbol===market)&&(!status||r.status===status));
 const count=(s:string)=>visible.filter(r=>r.status===s).length;
 return <section className="rounded-xl border border-[var(--panel-border)] bg-[#0d1117] p-3 space-y-3">
 <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Native AI decision history</h2><div className="flex gap-2 text-xs"><button className="rounded border px-3 py-2" onClick={()=>setRevision(v=>v+1)}>Refresh</button><a className="rounded border px-3 py-2" href="/api/ai/decisions?format=csv">Download CSV</a></div></div>
 <p className="text-xs text-muted-foreground">Latest 500 recorded worker decisions. Counts are not trade win rates or realized profit.</p>
 <div className="flex flex-wrap gap-3 text-xs"><span>Records: {visible.length}</span><span>Confirmed: {count("confirmed")}</span><span>Analyzed: {count("analyzed")}</span><span>Unavailable: {count("unavailable")}</span><span>Unknown: {count("unknown")}</span></div>
 <div className="flex flex-wrap gap-2 text-xs"><label>Market <select className="rounded border bg-[#0d1117] p-2" value={market} onChange={e=>setMarket(e.target.value)}><option value="">All</option>{[...new Set(rows.map(r=>r.symbol))].sort().map(s=><option key={s}>{s}</option>)}</select></label><label>Status <select className="rounded border bg-[#0d1117] p-2" value={status} onChange={e=>setStatus(e.target.value)}><option value="">All</option>{[...new Set(rows.map(r=>r.status))].sort().map(s=><option key={s}>{s}</option>)}</select></label></div>
 {error?<p role="alert" className="text-xs text-muted-foreground">{error}</p>:loading?<p>Loading decisions...</p>:!visible.length?<p className="text-xs text-muted-foreground">No matching decision records.</p>:<div className="max-h-96 overflow-auto"><table className="w-full text-left text-xs"><thead><tr>{["Time","Market","Status","Consensus","Reason","Votes"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{visible.map(r=><tr key={r.id} className="border-t border-[var(--panel-border)]"><td className="p-2 whitespace-nowrap">{new Date(r.createdAt).toLocaleString()}</td><td className="p-2">{r.symbol}</td><td className="p-2">{r.status}</td><td className="p-2">{r.evidence?.consensus?.action??"—"}</td><td className="p-2">{r.reason}</td><td className="p-2">{Array.isArray(r.evidence?.consensus?.votes)?<details><summary>View votes</summary>{r.evidence.consensus.votes.map((v,i)=><div key={i}>{v.strategy}: {v.action}</div>)}</details>:"—"}</td></tr>)}</tbody></table></div>}
 </section>;
}
