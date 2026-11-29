import {summarizePerformance,type SettledTrade} from "./performanceMetrics";
import {assessAgentPerformance,type AgentOutcome} from "./agentPerformance";
import {analyzeLoss,type LossEvidence} from "./lossAnalysis";
export function buildPerformanceFeedback(input:{trades:readonly SettledTrade[];agentOutcomes:readonly AgentOutcome[];losses:readonly {positionKey:string;evidence:LossEvidence}[]}){
 const strategies=summarizePerformance(input.trades);
 const agents=assessAgentPerformance(input.agentOutcomes);
 const patterns=new Map<string,{code:string;basis:string;count:number;recommendation:string}>();
 const seen=new Set<string>();
 let reviewed=0;
 for(const row of input.losses){
 if(!row.positionKey||seen.has(row.positionKey))throw new Error("Duplicate or invalid loss evidence");
 seen.add(row.positionKey);
 const result=analyzeLoss(row.evidence);
 if(result.status!=="LOSS_REVIEW")continue;
 reviewed++;
 for(const finding of result.findings){
 const key=JSON.stringify([finding.code,finding.basis]);
 const p=patterns.get(key)??{code:finding.code,basis:finding.basis,count:0,recommendation:finding.recommendation};
 p.count++;patterns.set(key,p);
 }
 }
 return {strategies,agents,reviewedLosses:reviewed,patterns:[...patterns.values()].sort((a,b)=>b.count-a.count||a.code.localeCompare(b.code)).map(p=>({...p,frequency:p.count/reviewed,priority:p.count>=3?"RECURRING_REVIEW":"MONITOR"})),strategyReviews:strategies.filter(s=>s.assessment==="REVIEW").map(s=>({strategy:s.strategy,currency:s.currency,recommendation:"Investigate negative expectancy using chronological out-of-sample evaluation including costs."})),agentReviews:agents.filter(a=>a.assessment==="REVIEW").map(a=>({agent:a.agent,currency:a.currency,recommendation:"Review attributed losing decisions against a fixed baseline; do not infer independent agent causality."})),validationRequired:true,automaticChanges:false};
}
