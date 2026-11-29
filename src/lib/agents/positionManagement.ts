export type PositionProtectionInput={
 side:"buy"|"sell"; entry:number; bid:number; ask:number;
 stopLoss:number; takeProfit:number; initialRiskDistance:number;
 tickSize:number; minStopDistance:number; quoteAgeMs:number;
 breakEvenCostDistance:number;
};
export type ProtectionDecision={action:"HOLD";reason:string}|{action:"TIGHTEN";stopLoss:number;takeProfit:number;reason:string};
export function evaluateProtection(p:PositionProtectionInput):ProtectionDecision{
 const hold=(reason:string):ProtectionDecision=>({action:"HOLD",reason});
 const values=[p.entry,p.bid,p.ask,p.stopLoss,p.takeProfit,p.initialRiskDistance,p.tickSize];
 if(values.some(v=>!Number.isFinite(v)||v<=0)||p.ask<p.bid||
 !Number.isFinite(p.quoteAgeMs)||p.quoteAgeMs<0||p.quoteAgeMs>5000||
 !Number.isFinite(p.minStopDistance)||p.minStopDistance<0||
 !Number.isFinite(p.breakEvenCostDistance)||p.breakEvenCostDistance<0||
 !["buy","sell"].includes(p.side))return hold("Invalid or stale protection evidence");
 const buy=p.side==="buy", sign=buy?1:-1, price=buy?p.bid:p.ask;
 if(sign*(price-p.stopLoss)<=0||sign*(p.takeProfit-price)<=0)return hold("Existing protection requires reconciliation");
 const gain=sign*(price-p.entry),r=p.initialRiskDistance;
 if(gain<r)return hold("Break-even threshold not reached");
 const breakeven=p.entry+sign*p.breakEvenCostDistance;
 const desired=gain>=2*r?(buy?Math.max(breakeven,price-r):Math.min(breakeven,price+r)):breakeven;
 const distance=Math.max(p.minStopDistance,p.tickSize);
 const bounded=buy?Math.min(desired,price-distance):Math.max(desired,price+distance);
 const next=Number(((buy?Math.floor(bounded/p.tickSize):Math.ceil(bounded/p.tickSize))*p.tickSize).toPrecision(14));
 if(!Number.isFinite(next)||next<=0||sign*(next-p.stopLoss)<p.tickSize*0.999999||
 sign*(next-breakeven)<-p.tickSize*1e-8||sign*(price-next)<distance-p.tickSize*1e-8)return hold("No valid tighter protective stop");
 return {action:"TIGHTEN",stopLoss:next,takeProfit:p.takeProfit,reason:gain>=2*r?"Trailing protection":"Cost-adjusted break-even protection"};
}
