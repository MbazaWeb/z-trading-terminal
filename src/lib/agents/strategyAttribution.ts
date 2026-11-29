export type EntryEvidence={account:string;server:string;positionId:string;symbol:string;strategy:string;brokerDealId:string;confirmed:boolean};
export type SettlementEvidence={account:string;server:string;positionId:string;symbol:string;dealId:string;currency:string;netPnl:number;settledAt:number;completePosition:boolean};
export function attributeSettlement(s:SettlementEvidence,entries:readonly EntryEvidence[]){
 if(!s.completePosition||!Number.isFinite(s.netPnl)||!Number.isSafeInteger(s.settledAt)||s.settledAt<=0||![s.account,s.server,s.positionId,s.symbol,s.dealId,s.currency].every(v=>typeof v==="string"&&v.trim()))return {status:"INCOMPLETE" as const};
 const matches=entries.filter(e=>e.confirmed===true&&e.account===s.account&&e.server===s.server&&e.positionId===s.positionId&&e.symbol===s.symbol&&e.brokerDealId&&e.strategy.trim());
 const strategy=matches.length===1?matches[0].strategy:"UNATTRIBUTED";
 return {status:matches.length===1?"ATTRIBUTED" as const:"UNATTRIBUTED" as const,trade:{id:JSON.stringify([s.account,s.server,s.positionId]),strategy,currency:s.currency,netPnl:s.netPnl,settledAt:s.settledAt}};
}
