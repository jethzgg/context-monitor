export type Language = 'vi' | 'en';
export type TimeRange = 'today' | '7d' | '30d' | 'all';

export const MAX_MODEL_PATTERN_LENGTH = 200;
export const MAX_CONTEXT_LIMIT = 100_000_000;
export const MAX_PRICE_PER_1M = 10_000;
export const MAX_CUSTOM_MODELS = 100;

export interface ModelPricingRule {
  pattern: string;
  contextLimit: number;
  inputPer1M: number;
  outputPer1M: number;
  cacheReadPer1M: number;
}

export interface PluginSettings {
  language: Language;
  refreshIntervalMs: number;
  paused: boolean;
  customModels: ModelPricingRule[];
}

export interface ModelUsageSummary {
  model: string;
  provider: string;
  sessions: number;
  turns: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheHitRate: number;
  estimatedCostUsd: number;
  sharePercent: number;
}

export interface SessionModelBreakdown {
  model: string;
  provider: string;
  turns: number;
  assistantMessages?: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
  cacheHitRate: number;
  reasoningTokensEst: number;
  estimatedCostUsd: number;
  lastContextUsed: number;
  contextLimit: number;
  pricingFallback: boolean;
}

export interface SessionSummary {
  sessionId: string;
  title: string;
  model: string;
  provider: string;
  createdAt: string;
  lastActiveAt: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheHitRate: number;
  contextUsedTokens: number;
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  stepCount: number;
  contextLimit: number;
  contextPercent: number;
  reasoningTokensEst: number;
  estimatedCostUsd: number;
  /** True when any model in the session matched no pricing rule and default prices were used. */
  pricingFallback: boolean;
  isOrchestrator: boolean;
  modelSwitches: number;
  modelBreakdown: SessionModelBreakdown[];
}

export interface CompactMessage {
  stepIndex: number;
  source: string;
  type: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  createdAt?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  contentPreview: string;
}

export interface MessageDetail {
  stepIndex: number;
  source: string;
  type: string;
  createdAt?: string;
  model?: string;
  content: string;
  thinking: string;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
}

export interface SessionDetail {
  summary: SessionSummary;
  messages: CompactMessage[];
}

export interface StatsOverview {
  range: TimeRange;
  totals: {
    sessions: number;
    totalTokens: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheHitRate: number;
    reasoningTokensEst: number;
    estimatedCostUsd: number;
    userMessages: number;
    assistantMessages: number;
  };
  byModel: ModelUsageSummary[];
  sessions: SessionSummary[];
}

export type AppViewMode = 'side-pane' | 'stats';

export interface InitialToolPayload {
  view: AppViewMode;
  sessionId?: string;
  range?: TimeRange;
}
