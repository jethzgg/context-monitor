import type {
  CompactMessage,
  ModelPricingRule,
  SessionModelBreakdown,
} from '../shared/types.js';
import {
  calculateTurnCost,
  inferProvider,
  isFallbackPricing,
  resolveModelRule,
} from './pricing.js';
import type { RawTranscriptEntry } from './sessionExporter.js';
import {
  accumulateAssistantNote,
  accumulateModelTurn,
  type TurnWindowEntry,
} from './statsAggregator.js';

export function extractTitle(
  entries: RawTranscriptEntry[],
  fallbackId: string
): string {
  const firstUser = entries.find(
    (e) => e.type === 'USER_INPUT' || e.source === 'USER_EXPLICIT'
  );
  if (typeof firstUser?.content !== 'string' || !firstUser.content) {
    return fallbackId.slice(0, 8);
  }

  let text = firstUser.content;
  text = text.replace(/<USER_REQUEST>/gi, '').replace(/<\/USER_REQUEST>/gi, '');
  text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*$/gi, '');
  const lines = text
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return fallbackId.slice(0, 8);
  const first = lines[0];
  return first.length > 90 ? `${first.slice(0, 87)}...` : first;
}

export function inferRole(entry: RawTranscriptEntry): CompactMessage['role'] {
  if (entry.type === 'USER_INPUT' || entry.source === 'USER_EXPLICIT') {
    return 'user';
  }
  if (entry.type === 'SYSTEM_MESSAGE' || entry.source === 'SYSTEM_SDK') {
    return 'system';
  }
  if (entry.type === 'PLANNER_RESPONSE' || entry.type === 'NOTIFY_USER') {
    return 'assistant';
  }
  return 'tool';
}

export function makePreview(
  content: string | undefined,
  maxLen = 220
): string {
  if (typeof content !== 'string' || !content) return '';
  const single = content.replace(/\s+/g, ' ').trim();
  return single.length > maxLen ? `${single.slice(0, maxLen - 3)}...` : single;
}

export function resolveSessionTimestamps(
  entries: RawTranscriptEntry[],
  stat: { birthtimeMs: number; mtimeMs: number }
): { createdAt: string; lastActiveAt: string; runningTsMs: number } {
  const fallbackBirthMs = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
  let firstRawTs: string | undefined;
  let firstParsedTs = NaN;
  for (let i = 0; i < entries.length; i++) {
    const raw = entries[i].created_at;
    if (raw) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) {
        firstRawTs = raw;
        firstParsedTs = parsed;
        break;
      }
    }
  }
  const createdAt = Number.isFinite(firstParsedTs)
    ? (firstRawTs as string)
    : new Date(fallbackBirthMs).toISOString();
  const runningTsMs = Number.isFinite(firstParsedTs)
    ? firstParsedTs
    : fallbackBirthMs;

  let lastRawTs: string | undefined;
  let lastParsedTs = NaN;
  for (let i = entries.length - 1; i >= 0; i--) {
    const raw = entries[i].created_at;
    if (raw) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) {
        lastRawTs = raw;
        lastParsedTs = parsed;
        break;
      }
    }
  }
  const lastActiveAt = Number.isFinite(lastParsedTs)
    ? (lastRawTs as string)
    : new Date(stat.mtimeMs).toISOString();

  return { createdAt, lastActiveAt, runningTsMs };
}

export function buildCompactMessage(
  entry: RawTranscriptEntry,
  stepIndex: number,
  role: CompactMessage['role'],
  latestModel: string
): CompactMessage {
  return {
    stepIndex,
    source: entry.source || 'UNKNOWN',
    type: entry.type || 'UNKNOWN',
    role,
    createdAt: entry.created_at,
    model:
      entry.model ||
      (role !== 'user' && latestModel !== 'unknown' ? latestModel : undefined),
    inputTokens: entry.input_tokens,
    outputTokens: entry.output_tokens,
    cacheReadTokens: entry.cache_read_tokens,
    contentPreview: makePreview(entry.content),
  };
}

export interface EntryAccumulator {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  reasoningTokensEst: number;
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  latestModel: string;
  prevModel: string;
  modelSwitches: number;
  lastContextUsed: number;
  estimatedCostUsd: number;
  lastActiveAt: string;
  runningTsMs: number;
  perModel: Map<string, SessionModelBreakdown>;
  turns: TurnWindowEntry[];
  messages: CompactMessage[];
}

export function processTranscriptEntry(
  e: RawTranscriptEntry,
  index: number,
  acc: EntryAccumulator,
  customRules: ModelPricingRule[],
  shouldBuildMessages: boolean
): void {
  const stepIndex = typeof e.step_index === 'number' ? e.step_index : index;
  const role = inferRole(e);
  const isUser = role === 'user';
  const isAssistant = role === 'assistant';
  if (isUser) acc.userMessages++;
  if (isAssistant) acc.assistantMessages++;

  const tcCount = Array.isArray(e.tool_calls) ? e.tool_calls.length : 0;
  acc.toolCalls += tcCount;

  if (e.model) {
    if (acc.prevModel && acc.prevModel !== e.model) {
      acc.modelSwitches++;
    }
    acc.prevModel = e.model;
    acc.latestModel = e.model;
  }

  const inTok = typeof e.input_tokens === 'number' ? Math.max(0, e.input_tokens) : 0;
  const outTok = typeof e.output_tokens === 'number' ? Math.max(0, e.output_tokens) : 0;
  const cacheTok =
    typeof e.cache_read_tokens === 'number' ? Math.max(0, e.cache_read_tokens) : 0;
  const thinkingChars = typeof e.thinking === 'string' ? e.thinking.length : 0;
  const turnThinkEst = thinkingChars > 0 ? Math.ceil(thinkingChars / 4) : 0;
  if (turnThinkEst > 0) {
    acc.reasoningTokensEst += turnThinkEst;
  }

  const hasTokens = inTok > 0 || outTok > 0 || cacheTok > 0;
  const isModelTurn = hasTokens || (Boolean(e.model) && e.type !== 'NOTIFY_USER');
  let turnModel = '';
  let turnProvider = '';

  if (isModelTurn) {
    turnModel = e.model || acc.latestModel;
    turnProvider = inferProvider(turnModel);
    const turnRule = resolveModelRule(turnModel, customRules);
    const turnCost = calculateTurnCost(inTok, outTok, cacheTok, turnRule);

    acc.inputTokens += inTok;
    acc.outputTokens += outTok;
    acc.cacheReadTokens += cacheTok;
    if (inTok > 0 || cacheTok > 0) {
      acc.lastContextUsed = inTok + cacheTok;
    }
    acc.estimatedCostUsd += turnCost;

    accumulateModelTurn(
      acc.perModel,
      turnModel,
      turnProvider,
      inTok,
      outTok,
      cacheTok,
      turnThinkEst,
      turnCost,
      turnRule.contextLimit,
      isFallbackPricing(turnModel, turnRule),
      isAssistant
    );
  } else if (isAssistant) {
    const attributedModel =
      e.model || (acc.latestModel !== 'unknown' ? acc.latestModel : '');
    if (attributedModel) {
      turnModel = attributedModel;
      turnProvider = inferProvider(attributedModel);
      const rule = resolveModelRule(attributedModel, customRules);
      accumulateAssistantNote(
        acc.perModel,
        attributedModel,
        turnProvider,
        turnThinkEst,
        rule.contextLimit,
        isFallbackPricing(attributedModel, rule)
      );
    }
  }

  if (e.created_at) {
    const parsedTs = Date.parse(e.created_at);
    if (Number.isFinite(parsedTs)) {
      acc.lastActiveAt = e.created_at;
      acc.runningTsMs = parsedTs;
    }
  }

  if (isUser || isAssistant || isModelTurn || tcCount > 0) {
    acc.turns.push({
      tsMs: acc.runningTsMs,
      model: turnModel,
      provider: turnProvider,
      inputTokens: inTok,
      outputTokens: outTok,
      cacheReadTokens: cacheTok,
      reasoningTokensEst: turnThinkEst,
      toolCalls: tcCount,
      isUser,
      isAssistant,
      isModelTurn,
    });
  }

  if (shouldBuildMessages) {
    acc.messages.push(buildCompactMessage(e, stepIndex, role, acc.latestModel));
  }
}
