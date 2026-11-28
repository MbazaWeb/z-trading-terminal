// Type definitions for the multi-agent consensus system.
//
// Each agent runs independently over the same candle + ticker data and emits an
// `AgentSignal` (buy / sell / hold with confidence + reasoning). The consensus
// module collects every signal, weights each vote by the agent's historical
// accuracy, and produces a single `ConsensusResult` the bot / TradePanel can
// act on.

import type { LucideIcon } from "lucide-react";
import type { Candle, TickerStats } from "@/components/trading/types";

export type AgentAction = "buy" | "sell" | "hold";
export type AgentStatus = "active" | "paused" | "training";

export interface AgentIndicator {
  name: string;
  value: number;
}

export interface AgentSignal {
  agentId: string;
  agentName: string;
  action: AgentAction;
  confidence: number; // 0-100
  reasoning: string;
  reasonCode?: "MARKET_CLOSED";
  indicators: AgentIndicator[];
  timestamp: number;
}

export interface AgentMessage {
  id: string;
  fromAgentId: string;
  fromAgentName: string;
  toAgentId: string | "all";
  toAgentName: string;
  message: string;
  agreement: boolean;
  timestamp: number;
}

export interface ConsensusVote {
  agentId: string;
  agentName: string;
  action: AgentAction;
  confidence: number;
  weight: number;
}

export interface ConsensusExecutionParams {
  /** Recommended stop-loss price (absolute, not a distance). */
  stopLoss?: number;
  /** Recommended take-profit price (absolute, not a distance). */
  takeProfit?: number;
  /** Market risk score 0-100 (higher = riskier), from the Risk agent. */
  riskScore?: number;
}

export interface ConsensusResult {
  decision: AgentAction; // final decision (buy / sell / hold)
  totalConfidence: number; // 0-100 weighted
  votes: ConsensusVote[];
  discussion: AgentMessage[];
  threshold: number; // minimum confidence to act (default 70)
  passed: boolean; // totalConfidence >= threshold AND decision != hold
  reason: string;
  /**
   * Execution parameters derived from specialist agents (Stop Loss
   * Sentinel, Take Profit Hunter, Risk Guardian). These agents do not
   * vote on direction; instead they supply the recommended SL / TP / risk
   * score for the trade the consensus is about to place.
   */
  executionParams?: ConsensusExecutionParams;
}

export interface ImprovementLogEntry {
  id: string;
  timestamp: number;
  trigger: string;
  parameterChange: string;
  confidenceDelta: number; // can be negative on loss-correction
  newConfidence: number;
}

/**
 * Performance metrics calculated from a list of closed trades attributed to
 * a single agent. Used to compare strategies and decide whether to keep or
 * retire an agent version.
 */
export interface AgentPerformance {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number; // wins / totalTrades * 100
  totalPnl: number; // sum of P&L
  grossProfit: number; // sum of winning trades' P&L
  grossLoss: number; // abs sum of losing trades' P&L
  profitFactor: number; // gross profit / gross loss
  maxDrawdown: number; // max peak-to-trough decline in cumulative P&L
  avgHoldTimeMs: number; // average position duration
  sharpeRatio: number; // risk-adjusted return (mean pnl / std dev)
  lastEvaluatedAt: number; // timestamp of last performance calc
}

export interface AgentCore {
  id: string;
  name: string;
  strategy: string;
  strategyType: string;
  /**
   * Strategy version label (e.g. "momentum-v1.2"). Bumped whenever the
   * analyzer's parameters change so we can compare performance across
   * versions in the backtest / report views.
   */
  strategyVersion: string;
  icon: LucideIcon;
  iconColor: string;
  status: AgentStatus;
  winRate: number; // 0-100, derived from trade history (kept in sync by store)
  totalTrades: number; // derived from trade history
  pnl: number; // derived from trade history
  selfImprovements: number;
  confidence: number; // 0-100, base confidence level
  isLearning: boolean;
  learningUntil: number | null;
  lastSignal: AgentSignal | null;
  lastImprovement: ImprovementLogEntry | null;
  improvementLog: ImprovementLogEntry[];
  sparkline: number[];
  /**
   * Computed performance metrics for the agent (winRate, profit factor,
   * max drawdown, Sharpe ratio, etc.). Recomputed on demand from the trade
   * history via `calculatePerformance`.
   */
  performance: AgentPerformance;
}

// Agent analysis function signature — every agent implements this.
export type AgentAnalyzer = (
  agent: AgentCore,
  candles: Candle[],
  ticker: TickerStats,
) => AgentSignal;
