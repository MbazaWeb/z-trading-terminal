type Direction = "BUY" | "SELL" | "HOLD";
type Vote = {strategy:string;action:Direction};
export function advisoryConsensus(base: readonly Vote[], day: Direction, kronos: Direction | null) {
  const votes: Vote[] = [...base,{strategy:"day-trader-v1",action:day}];
  if (kronos !== null) votes.push({strategy:"kronos-small",action:kronos});
  const buys = votes.filter(v=>v.action==="BUY").length;
  const sells = votes.filter(v=>v.action==="SELL").length;
  const holds = votes.length-buys-sells;
  const action:Direction = kronos===null || votes.length<3 ? "HOLD" :
    buys>=2 && sells===0 && buys/votes.length>=0.66 ? "BUY" :
    sells>=2 && buys===0 && sells/votes.length>=0.66 ? "SELL" : "HOLD";
  return {action,votes,buys,sells,holds,unavailable:kronos===null?["kronos-small"]:[],advisoryOnly:true as const};
}
