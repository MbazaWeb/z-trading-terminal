export type LossEvidence={
 confirmed:boolean;completePosition:boolean;netPnl:number;grossProfit:number;
 commission:number;swap:number;fee:number;initialRisk?:number;
 exitReason?:"STOP_LOSS"|"TAKE_PROFIT"|"AGENT_EXIT"|"MANUAL"|"OTHER";
 entrySpread?:number;entryAtr?:number;consensus?:number;opposingVotes?:number;
 };
export function analyzeLoss(e:LossEvidence){
 if(!e.confirmed||!e.completePosition||![e.netPnl,e.grossProfit,e.commission,e.swap,e.fee].every(Number.isFinite)||Math.abs(e.netPnl-(e.grossProfit+e.commission+e.swap+e.fee))>1e-8)
 return {status:"INSUFFICIENT_EVIDENCE" as const,findings:[],automaticChanges:false};
 const findings:{code:string;basis:"OBSERVED"|"REVIEW_HYPOTHESIS";detail:string;recommendation:string}[]=[];
 const add=(code:string,basis:"OBSERVED"|"REVIEW_HYPOTHESIS",detail:string,recommendation:string)=>findings.push({code,basis,detail,recommendation});
 if(e.netPnl>=0)return {status:"NOT_A_LOSS" as const,findings,automaticChanges:false};
 if(e.grossProfit>=0)add("COST_DRIVEN_LOSS","OBSERVED","Net costs converted nonnegative gross P&L into a loss.","Include all broker costs in pre-entry expectancy and validate cost filters.");
 if(e.exitReason==="STOP_LOSS")add("STOP_LOSS_EXIT","OBSERVED","Broker evidence identifies a stop-loss exit.","Review entry timing and volatility-adjusted stop placement; do not widen stops automatically.");
 if(e.initialRisk!==undefined&&Number.isFinite(e.initialRisk)&&e.initialRisk>0&&-e.netPnl>e.initialRisk*1.1)add("RISK_OVERRUN","OBSERVED","Realized loss exceeded recorded initial risk by more than 10%.","Investigate slippage, gaps and cost assumptions.");
 if(e.entrySpread!==undefined&&e.entryAtr!==undefined&&Number.isFinite(e.entrySpread)&&Number.isFinite(e.entryAtr)&&e.entrySpread>=0&&e.entryAtr>0&&e.entrySpread/e.entryAtr>0.2)add("HIGH_SPREAD","REVIEW_HYPOTHESIS","Entry spread exceeded 20% of recorded ATR.","Backtest a stricter spread filter against comparable market conditions.");
 if(e.consensus!==undefined&&Number.isFinite(e.consensus)&&e.consensus>=0&&e.consensus<0.66||e.opposingVotes!==undefined&&Number.isInteger(e.opposingVotes)&&e.opposingVotes>0)add("WEAK_CONSENSUS","REVIEW_HYPOTHESIS","Recorded votes show weak or conflicting agreement.","Evaluate conflicting signals and consensus thresholds out of sample.");
 if(!findings.length)add("CAUSE_UNDETERMINED","REVIEW_HYPOTHESIS","Available evidence does not establish a specific loss factor.","Collect entry snapshot, agent votes, execution prices and exit evidence before changing strategy.");
 return {status:"LOSS_REVIEW" as const,findings,automaticChanges:false};
}
