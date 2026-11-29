export type AgentOutcome={agent:string;positionKey:string;currency:string;vote:"BUY"|"SELL"|"HOLD";executedSide:"BUY"|"SELL";netPnl:number;initialRisk:number|null;confirmed:boolean;attributed:boolean};
export function assessAgentPerformance(outcomes:readonly AgentOutcome[]){
 const groups=new Map<string,AgentOutcome[]>(),seen=new Set<string>();
 for(const o of outcomes){
 if(!o.confirmed||!o.attributed||o.vote!==o.executedSide)continue;
 if(!o.agent||!o.positionKey||!o.currency||!Number.isFinite(o.netPnl))throw new Error("Invalid agent outcome");
 const key=JSON.stringify([o.agent,o.currency]),unique=JSON.stringify([key,o.positionKey]);
 if(seen.has(unique))throw new Error("Duplicate agent outcome");
 seen.add(unique);const group=groups.get(key)??[];group.push(o);groups.set(key,group);
 }
 return [...groups.values()].map(g=>{
 const n=g.length,wins=g.filter(o=>o.netPnl>0).length,losses=g.filter(o=>o.netPnl<0).length;
 const net=g.reduce((s,o)=>s+o.netPnl,0),p=wins/n,z=1.96;
 const lower=(p+z*z/(2*n)-z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n);
 const risk=g.filter(o=>o.initialRisk!==null&&Number.isFinite(o.initialRisk)&&o.initialRisk>0);
 const meanR=risk.length===n?risk.reduce((s,o)=>s+o.netPnl/o.initialRisk!,0)/n:null;
 return {agent:g[0].agent,currency:g[0].currency,trades:n,wins,losses,breakeven:n-wins-losses,profitableTradeRate:p,winRateLower95:Math.max(0,lower),associatedNetPnl:net,meanR,riskCoverage:risk.length/n,score:n>=30&&meanR!==null?100*Math.max(0,lower):null,assessment:n<30?"INSUFFICIENT_SAMPLE":meanR===null?"INCOMPLETE_RISK_EVIDENCE":net<=0||meanR<=0?"REVIEW":"POSITIVE_SAMPLE_NOT_VALIDATED",automaticWeightChanges:false};
 });
}
