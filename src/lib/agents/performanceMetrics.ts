export type SettledTrade={id:string;strategy:string;currency:string;netPnl:number;settledAt:number};
export function summarizePerformance(trades:readonly SettledTrade[]){
 const seen=new Set<string>();
 const groups=new Map<string,SettledTrade[]>();
 for(const t of trades){
 if(!t.id||seen.has(t.id)||!t.strategy||!t.currency||!Number.isFinite(t.netPnl)||!Number.isSafeInteger(t.settledAt)||t.settledAt<=0)throw new Error("Invalid or duplicate settlement evidence");
 seen.add(t.id);
 const key=JSON.stringify([t.strategy,t.currency]);
 const group=groups.get(key)??[];group.push(t);groups.set(key,group);
 }
 return [...groups.values()].map(group=>{
 const ordered=[...group].sort((a,b)=>a.settledAt-b.settledAt||a.id.localeCompare(b.id));
 let wins=0,losses=0,breakeven=0,grossProfit=0,grossLoss=0,net=0,peak=0,maxDrawdown=0;
 for(const t of ordered){
 if(t.netPnl>0){wins++;grossProfit+=t.netPnl;}else if(t.netPnl<0){losses++;grossLoss-=t.netPnl;}else breakeven++;
 net+=t.netPnl;peak=Math.max(peak,net);maxDrawdown=Math.max(maxDrawdown,peak-net);
 }
 return {strategy:group[0].strategy,currency:group[0].currency,trades:group.length,wins,losses,breakeven,winRate:wins/group.length,netPnl:net,grossProfit,grossLoss,profitFactor:grossLoss>0?grossProfit/grossLoss:null,expectancy:net/group.length,maxRealizedDrawdown:maxDrawdown,assessment:group.length<30?"INSUFFICIENT_SAMPLE":net<=0?"REVIEW":"POSITIVE_SAMPLE_NOT_VALIDATED",automaticStrategyChanges:false};
 });
}
