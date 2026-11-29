import { PrismaClient } from "@prisma/client";
import { getBridgeAccount, warmBridgeAuthorization, reconcilePositionMutations, getPortfolioMonitor, autoProtectPosition } from "@/lib/mt5BridgeServer";
import { publishAdvisorTelemetry } from "./advisorTelemetry";
import { collectPositionPerformance, collectBrokerHistory } from "@/lib/execution/performanceCollector";
import { recoverExitSettlements } from "@/lib/execution/exitRecoveryWorker";
import { collectExitSignals } from "./exitSignalWorker";
import { runWorkerService } from "./workerService";

export async function startWorker(signal: AbortSignal) {
  if (process.env.ZT_WORKER_ENABLED !== "true" ||
      process.env.REAL_TRADING_ENABLED !== "false")
    throw new Error("Demo worker configuration required");
  const flags = ["ZT_WORKER_EXECUTION_ENABLED","MT5_DEMO_EXECUTION","MT5_SUBMISSION_ENDPOINT_ENABLED"]
    .map(name => process.env[name] ?? "false");
  if (flags.some(value => value !== "true" && value !== "false"))
    throw new Error("Invalid execution flag");
  const execution = flags.every(value => value === "true");
  if (!execution && flags[0] === "true")
    throw new Error("Inconsistent demo execution release flags");
  if (execution) {
    const bridgeKey = process.env.MT5_BRIDGE_KEY?.trim() ?? "";
    const executionKey = process.env.MT5_EXECUTION_KEY?.trim() ?? "";
    if (bridgeKey.length < 32 || executionKey.length < 32 || bridgeKey === executionKey)
      throw new Error("Independent execution credentials required");
  }
  const userId = process.env.ZT_OWNER_USER_ID?.trim();
  const loginid = process.env.MT5_LOGIN?.trim();
  if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId) || !loginid)
    throw new Error("Owner and broker identity required");
  const symbols = [...new Set((process.env.ZT_WORKER_SYMBOLS ?? "").split(",").map(s=>s.trim()).filter(Boolean))];
  if (!symbols.length || symbols.length > 10 || symbols.some(s=>! /^[A-Za-z0-9._-]{1,32}$/.test(s)))
    throw new Error("Configure one to ten broker symbols");
  const account = await getBridgeAccount();
  if (account.login !== loginid || account.server !== process.env.MT5_SERVER?.trim()) throw new Error("Broker identity mismatch");
  if (execution && !account.tradeAllowed) throw new Error("Demo account trading unavailable");
  console.log(JSON.stringify({event:"worker-mode",mode:execution?"demo-execution":"analysis-only"}));
  const db = new PrismaClient();
  try {
    await runWorkerService({
      db, signal, symbols,
      prepareAuthorization: async (fence) => {
        if (process.env.MT5_POSITION_RECOVERY_ENABLED === "true" || process.env.MT5_AUTO_PROTECTION_ENABLED === "true" || process.env.MT5_AUTO_EXIT_ENABLED === "true" || process.env.ZT_EXIT_RECOVERY_ENABLED === "true") {
          const recovery=await reconcilePositionMutations();
          const unresolved=recovery.results.filter(r=>r.status==="unresolved").length;
          console.log(JSON.stringify({event:"position-recovery",confirmed:recovery.results.length-unresolved,unresolved}));
          if(unresolved) throw new Error("Unresolved position mutations; new worker orders paused");
        }
        const exitRecovery=process.env.ZT_EXIT_RECOVERY_ENABLED==="true"||process.env.MT5_AUTO_EXIT_ENABLED==="true";
        if(exitRecovery)await recoverExitSettlements(db,userId,loginid,account.server,fence.signal);
        if(process.env.ZT_PERFORMANCE_COLLECTION_ENABLED==="true")await collectPositionPerformance(db,userId,loginid,account.server,fence.signal);
        if(process.env.ZT_PERFORMANCE_COLLECTION_ENABLED==="true")await collectBrokerHistory(db,userId,loginid,account.server,fence.signal);
        const portfolio=await getPortfolioMonitor();
        if(process.env.MT5_AUTO_PROTECTION_ENABLED==="true"){
          if(process.env.MT5_DEMO_EXECUTION!=="true")throw new Error("Automatic protection requires demo release");
          for(const p of portfolio.positions){
            if(signal.aborted)throw new Error("Worker stopping");
            if(!p.protected||!p.quoteFresh||p.takeProfit<=0)continue;
            const result=await autoProtectPosition(p.ticket,p.identifier);
            console.log(JSON.stringify({event:"auto-protection",symbol:p.symbol,ticket:p.ticket,result}));
            if(result.status==="unknown")throw new Error("Protection outcome requires reconciliation");
          }
        }
        const unsafe=portfolio.positions.filter(p=>!p.protected||!p.quoteFresh);
        const daily=Number(process.env.AI_DAILY_LOSS_LIMIT_ACCOUNT_CURRENCY);
        const remaining=portfolio.risk&&Number.isFinite(daily)&&daily>0
          ? Math.min(portfolio.equity*0.02,daily+Math.min(0,portfolio.risk.dailyRealizedPnl))-portfolio.risk.openRisk : null;
        console.log(JSON.stringify({event:"portfolio-monitor",positions:portfolio.positions.length,
          floatingPnl:portfolio.positions.reduce((sum,p)=>sum+p.floatingPnl,0),
          currency:portfolio.currency,remainingRiskBeforeCosts:remaining,
          unsafePositions:unsafe.map(p=>({ticket:p.ticket,symbol:p.symbol,protected:p.protected,quoteFresh:p.quoteFresh}))}));
        if(execution&&(!portfolio.risk||unsafe.length||remaining===null||remaining<=0))
          throw new Error("Portfolio risk unavailable or exhausted; new orders paused");
        await warmBridgeAuthorization();
        if(process.env.ZT_EXIT_ADVISORY_ENABLED==="true")await collectExitSignals(db,userId,loginid,fence.signal,fence);
        if(exitRecovery)await recoverExitSettlements(db,userId,loginid,account.server,fence.signal);
      },
      session: {userId,loginid,provider:"metatrader",accountType:"demo",tradingMode:"demo",issuedAt:new Date().toISOString()},
      onStatus: async status => {
        console.log(JSON.stringify({event:"worker-cycle",status}));
        if(process.env.ZT_DECISION_LOG_ENABLED==="true"){
          try{
            for(const row of status.results){
              const evidence=JSON.stringify(row.advisors??{});
              await db.$executeRaw`INSERT INTO private.ai_decision_events(user_id,account_id,symbol,status,reason,evidence)
                VALUES (${userId}::uuid,${loginid},${row.symbol},${row.status},${row.reason},${evidence}::jsonb)`;
            }
          }catch{console.error("Persistent decision log unavailable");}
        }
        void publishAdvisorTelemetry(userId,loginid,status).catch(()=>console.error("Worker telemetry unavailable"));
      },
      onError: (error) => {
        const message = error instanceof Error ? error.message : "Unknown error";
        const safe = message.replace(/(?:postgres(?:ql)?|https?):\/\/[^\s"'<>]+/gi, "[redacted URL]");
        console.error(JSON.stringify({event:"worker-cycle-error",name:error instanceof Error ? error.name : "Error",message:safe.slice(0,500)}));
      }
    });
  } finally { await db.$disconnect(); }
}
