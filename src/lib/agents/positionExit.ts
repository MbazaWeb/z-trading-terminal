export type ExitSignal={candleTime:number;action:"BUY"|"SELL"|"HOLD";confidence:number;agreeingStrategies:number;opposingStrategies:number};
export type ExitInput={side:"buy"|"sell";now:number;quoteAgeMs:number;signals:ExitSignal[];riskAvailable:boolean;remainingRisk:number;protected:boolean};
export type ExitDecision={action:"HOLD"|"REVIEW"|"EXIT_CANDIDATE";reason:string;executable:false};
export function evaluatePositionExit(p:ExitInput):ExitDecision{
 const result=(action:ExitDecision["action"],reason:string):ExitDecision=>({action,reason,executable:false});
 if(!Number.isFinite(p.now)||!Number.isFinite(p.quoteAgeMs)||p.quoteAgeMs<0||p.quoteAgeMs>5000)return result("REVIEW","Fresh broker quote unavailable");
 if(!p.protected||!p.riskAvailable||!Number.isFinite(p.remainingRisk)||p.remainingRisk<0)return result("REVIEW","Portfolio risk requires review");
 if(p.side!=="buy"&&p.side!=="sell")return result("REVIEW","Position direction unavailable");
 const opposite=p.side==="buy"?"SELL":"BUY";
 const recent=p.signals.slice(-3);
 if(recent.length!==3)return result("HOLD","Waiting for three closed candle decisions");
 if(recent.some((s,i)=>!Number.isSafeInteger(s.candleTime)||s.candleTime%60000!==0||s.candleTime+60000>p.now||p.now-s.candleTime>240000||(i>0&&s.candleTime-recent[i-1].candleTime!==60000)))return result("HOLD","Consecutive fresh candle evidence unavailable");
 if(recent.every(s=>s.action===opposite&&Number.isFinite(s.confidence)&&s.confidence>=0.8&&s.confidence<=1&&Number.isInteger(s.agreeingStrategies)&&s.agreeingStrategies>=3&&s.opposingStrategies===0))return result("EXIT_CANDIDATE","Persistent opposing strategy consensus across three closed candles");
 return result("HOLD","Reversal confirmation threshold not met");
}
