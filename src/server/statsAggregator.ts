import type {
  ModelPricingRule,
  ModelUsageSummary,
  SessionModelBreakdown,
  SessionSummary,
  StatsOverview,
  TimeRange,
} from '../shared/types.js';
import { calculateTurnCost, isFallbackPricing, resolveModelRule } from './pricing.js';

export interface TurnWindowEntry {
  tsMs: number;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  reasoningTokensEst: number;
  toolCalls?: number;
  isUser: boolean;
  isAssistant: boolean;
  isModelTurn: boolean;
}

/**
 * Accumulates a single model turn into a per-model breakdown map.
 */
export function accumulateModelTurn(
  perModel: Map<string, SessionModelBreakdown>,
  turnModel: string,
  turnProvider: string,
  inTok: number,
  outTok: number,
  cacheTok: number,
  turnThinkEst: number,
  turnCost: number,
  contextLimit: number,
  pricingFallback: boolean,
  isAssistant = true
): void {
  const existing = perModel.get(turnModel) || {
    model: turnModel,
    provider: turnProvider,
    turns: 0,
    assistantMessages: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
    cacheHitRate: 0,
    reasoningTokensEst: 0,
    estimatedCostUsd: 0,
    lastContextUsed: 0,
    contextLimit,
    pricingFallback,
  };
  existing.turns += 1;
  existing.assistantMessages =
    (existing.assistantMessages ?? 0) + (isAssistant ? 1 : 0);
  existing.inputTokens += inTok;
  existing.outputTokens += outTok;
  existing.cacheReadTokens += cacheTok;
  existing.totalTokens += inTok + outTok + cacheTok;
  existing.reasoningTokensEst += turnThinkEst;
  existing.estimatedCostUsd += turnCost;
  if (inTok > 0 || cacheTok > 0) {
    existing.lastContextUsed = inTok + cacheTok;
  }
  const mInSide = existing.inputTokens + existing.cacheReadTokens;
  existing.cacheHitRate =
    mInSide > 0 ? (existing.cacheReadTokens / mInSide) * 100 : 0;
  perModel.set(turnModel, existing);
}

/**
 * Attributes an assistant message without token usage (e.g. NOTIFY_USER) to a model breakdown entry.
 * Returns true if a new breakdown entry was created.
 */
export function accumulateAssistantNote(
  perModel: Map<string, SessionModelBreakdown>,
  model: string,
  provider: string,
  reasoningTokensEst: number,
  contextLimit: number,
  pricingFallback: boolean
): boolean {
  const existing = perModel.get(model);
  if (existing) {
    existing.assistantMessages = (existing.assistantMessages ?? 0) + 1;
    existing.reasoningTokensEst += reasoningTokensEst;
    return false;
  }
  perModel.set(model, {
    model,
    provider,
    turns: 0,
    assistantMessages: 1,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
    cacheHitRate: 0,
    reasoningTokensEst,
    estimatedCostUsd: 0,
    lastContextUsed: 0,
    contextLimit,
    pricingFallback,
  });
  return true;
}

function computeCutoffMs(range: TimeRange, now: Date): number {
  if (range === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (range === '7d') {
    return now.getTime() - 7 * 24 * 60 * 60 * 1000;
  }
  if (range === '30d') {
    return now.getTime() - 30 * 24 * 60 * 60 * 1000;
  }
  return 0;
}

interface WindowAccumulator {
  input: number;
  output: number;
  cacheRead: number;
  reasoning: number;
  user: number;
  assistant: number;
  toolCalls: number;
  cost: number;
  latestModel: string;
  prevModel: string;
  modelSwitches: number;
  latestProvider: string;
  lastContextUsed: number;
  latestContextLimit: number;
  perModel: Map<string, SessionModelBreakdown>;
}

function applyWindowTurn(
  acc: WindowAccumulator,
  turn: TurnWindowEntry,
  customRules: ModelPricingRule[]
): void {
  if (turn.isUser) acc.user++;
  if (turn.isAssistant) acc.assistant++;
  acc.toolCalls += turn.toolCalls ?? 0;
  acc.reasoning += turn.reasoningTokensEst;
  if (!turn.isModelTurn) {
    if (turn.isAssistant && turn.model) {
      const rule = resolveModelRule(turn.model, customRules);
      accumulateAssistantNote(
        acc.perModel,
        turn.model,
        turn.provider,
        turn.reasoningTokensEst,
        rule.contextLimit,
        isFallbackPricing(turn.model, rule)
      );
      if (acc.prevModel && acc.prevModel !== turn.model) {
        acc.modelSwitches++;
      }
      acc.prevModel = turn.model;
      acc.latestModel = turn.model;
      acc.latestProvider = turn.provider;
      acc.latestContextLimit = rule.contextLimit;
    }
    return;
  }

  const rule = resolveModelRule(turn.model, customRules);
  const turnCost = calculateTurnCost(
    turn.inputTokens,
    turn.outputTokens,
    turn.cacheReadTokens,
    rule
  );
  acc.input += turn.inputTokens;
  acc.output += turn.outputTokens;
  acc.cacheRead += turn.cacheReadTokens;
  acc.cost += turnCost;
  if (turn.model) {
    if (acc.prevModel && acc.prevModel !== turn.model) {
      acc.modelSwitches++;
    }
    acc.prevModel = turn.model;
    acc.latestModel = turn.model;
    acc.latestProvider = turn.provider;
    acc.latestContextLimit = rule.contextLimit;
  }
  if (turn.inputTokens > 0 || turn.cacheReadTokens > 0) {
    acc.lastContextUsed = turn.inputTokens + turn.cacheReadTokens;
  }

  accumulateModelTurn(
    acc.perModel,
    turn.model,
    turn.provider,
    turn.inputTokens,
    turn.outputTokens,
    turn.cacheReadTokens,
    turn.reasoningTokensEst,
    turnCost,
    rule.contextLimit,
    isFallbackPricing(turn.model, rule),
    turn.isAssistant
  );
}

function sliceSessionForWindow(
  s: SessionSummary,
  turns: TurnWindowEntry[],
  cutoffMs: number,
  customRules: ModelPricingRule[]
): SessionSummary | null {
  const inWindow = turns.filter((t) => t.tsMs >= cutoffMs);
  if (inWindow.length === 0) return null;

  const acc: WindowAccumulator = {
    input: 0,
    output: 0,
    cacheRead: 0,
    reasoning: 0,
    user: 0,
    assistant: 0,
    toolCalls: 0,
    cost: 0,
    latestModel: '',
    prevModel: '',
    modelSwitches: 0,
    latestProvider: '',
    lastContextUsed: 0,
    latestContextLimit: s.contextLimit,
    perModel: new Map<string, SessionModelBreakdown>(),
  };

  for (const turn of inWindow) {
    applyWindowTurn(acc, turn, customRules);
  }

  const wTotal = acc.input + acc.output + acc.cacheRead;
  const wInSide = acc.input + acc.cacheRead;
  const wCacheHitRate = wInSide > 0 ? (acc.cacheRead / wInSide) * 100 : 0;
  const wBreakdown = Array.from(acc.perModel.values()).sort(
    (a, b) => b.totalTokens - a.totalTokens
  );
  const hasModelTurn = Boolean(acc.latestModel) || wBreakdown.length > 0;
  const wContextUsed = hasModelTurn ? acc.lastContextUsed : 0;
  const wContextLimit = hasModelTurn ? acc.latestContextLimit : s.contextLimit;
  const wContextPercent =
    hasModelTurn && wContextLimit > 0
      ? Math.min(100, (wContextUsed / wContextLimit) * 100)
      : 0;

  return {
    ...s,
    model: acc.latestModel || 'unknown',
    provider: acc.latestProvider || 'Unknown',
    isOrchestrator: wBreakdown.length > 1,
    contextUsedTokens: wContextUsed,
    contextLimit: wContextLimit,
    contextPercent: wContextPercent,
    totalTokens: wTotal,
    inputTokens: acc.input,
    outputTokens: acc.output,
    cacheReadTokens: acc.cacheRead,
    cacheHitRate: wCacheHitRate,
    userMessages: acc.user,
    assistantMessages: acc.assistant,
    toolCalls: acc.toolCalls,
    stepCount: inWindow.length,
    modelSwitches: acc.modelSwitches,
    reasoningTokensEst: acc.reasoning,
    estimatedCostUsd: acc.cost,
    pricingFallback: wBreakdown.some((mb) => mb.pricingFallback),
    modelBreakdown: wBreakdown,
  };
}

function aggregateModelUsage(
  filtered: SessionSummary[],
  getTurnsForSession?: (sessionId: string) => TurnWindowEntry[] | undefined
): { totals: StatsOverview['totals']; byModel: ModelUsageSummary[] } {
  let totalTokens = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let reasoningTokensEst = 0;
  let estimatedCostUsd = 0;
  let userMessages = 0;
  let assistantMessages = 0;

  const modelMap = new Map<string, ModelUsageSummary>();

  for (const s of filtered) {
    totalTokens += s.totalTokens;
    inputTokens += s.inputTokens;
    outputTokens += s.outputTokens;
    cacheReadTokens += s.cacheReadTokens;
    reasoningTokensEst += s.reasoningTokensEst;
    estimatedCostUsd += s.estimatedCostUsd;
    userMessages += s.userMessages;
    assistantMessages += s.assistantMessages;

    const hasCachedTurns = Boolean(getTurnsForSession?.(s.sessionId));
    const breakdown =
      s.modelBreakdown && s.modelBreakdown.length > 0
        ? s.modelBreakdown
        : !hasCachedTurns && (s.totalTokens > 0 || s.model !== 'unknown')
        ? [
            {
              model: s.model,
              provider: s.provider,
              turns: 1,
              assistantMessages: s.assistantMessages,
              inputTokens: s.inputTokens,
              outputTokens: s.outputTokens,
              cacheReadTokens: s.cacheReadTokens,
              totalTokens: s.totalTokens,
              cacheHitRate: s.cacheHitRate,
              reasoningTokensEst: s.reasoningTokensEst,
              estimatedCostUsd: s.estimatedCostUsd,
              lastContextUsed: s.contextUsedTokens,
              contextLimit: s.contextLimit,
              pricingFallback: s.pricingFallback,
            },
          ]
        : [];

    for (const mb of breakdown) {
      const existing = modelMap.get(mb.model) || {
        model: mb.model,
        provider: mb.provider,
        sessions: 0,
        turns: 0,
        totalTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheHitRate: 0,
        estimatedCostUsd: 0,
        sharePercent: 0,
      };
      existing.sessions += 1;
      existing.turns += mb.turns;
      existing.totalTokens += mb.totalTokens;
      existing.inputTokens += mb.inputTokens;
      existing.outputTokens += mb.outputTokens;
      existing.cacheReadTokens += mb.cacheReadTokens;
      existing.estimatedCostUsd += mb.estimatedCostUsd;
      modelMap.set(mb.model, existing);
    }
  }

  const totalInputSide = inputTokens + cacheReadTokens;
  const cacheHitRate =
    totalInputSide > 0 ? (cacheReadTokens / totalInputSide) * 100 : 0;

  const byModel = Array.from(modelMap.values())
    .map((m) => {
      const mInSide = m.inputTokens + m.cacheReadTokens;
      return {
        ...m,
        cacheHitRate: mInSide > 0 ? (m.cacheReadTokens / mInSide) * 100 : 0,
        sharePercent: totalTokens > 0 ? (m.totalTokens / totalTokens) * 100 : 0,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens);

  return {
    totals: {
      sessions: filtered.length,
      totalTokens,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheHitRate,
      reasoningTokensEst,
      estimatedCostUsd,
      userMessages,
      assistantMessages,
    },
    byModel,
  };
}

/**
 * Aggregates session summaries and per-turn window slices into a StatsOverview.
 */
export function buildStatsOverview(
  sessions: SessionSummary[],
  range: TimeRange,
  now: Date = new Date(),
  customRules: ModelPricingRule[] = [],
  getTurnsForSession?: (sessionId: string) => TurnWindowEntry[] | undefined
): StatsOverview {
  const cutoffMs = computeCutoffMs(range, now);
  let filtered: SessionSummary[];
  if (cutoffMs <= 0) {
    filtered = sessions;
  } else {
    filtered = [];
    for (const s of sessions) {
      const turns = getTurnsForSession?.(s.sessionId);
      if (turns && turns.length > 0) {
        const sliced = sliceSessionForWindow(s, turns, cutoffMs, customRules);
        if (sliced) filtered.push(sliced);
      } else if (new Date(s.lastActiveAt).getTime() >= cutoffMs) {
        filtered.push(s);
      }
    }
  }

  const { totals, byModel } = aggregateModelUsage(filtered, getTurnsForSession);
  return {
    range,
    totals,
    byModel,
    sessions: filtered,
  };
}
