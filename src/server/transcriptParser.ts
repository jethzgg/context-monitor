import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type {
  CompactMessage,
  MessageDetail,
  ModelPricingRule,
  SessionDetail,
  SessionModelBreakdown,
  SessionSummary,
  StatsOverview,
  TimeRange,
} from '../shared/types.js';
import {
  extractTitle,
  processTranscriptEntry,
  resolveSessionTimestamps,
  type EntryAccumulator,
} from './entryProcessor.js';
import {
  calculateTurnCost,
  inferProvider,
  isFallbackPricing,
  resolveModelRule,
} from './pricing.js';
import {
  exportSessionTranscript,
  parseJsonlLine,
  readJsonlStream,
  truncateText,
  truncateToolCalls,
  type RawTranscriptEntry,
} from './sessionExporter.js';
import {
  buildStatsOverview,
  type TurnWindowEntry,
} from './statsAggregator.js';

export const MAX_MESSAGE_DETAIL_CHARS = 200_000;

interface CachedSummary {
  mtimeMs: number;
  size: number;
  rulesKey: string;
  summary: SessionSummary;
  turns: TurnWindowEntry[];
}

interface CachedMessages {
  mtimeMs: number;
  size: number;
  messages: CompactMessage[];
}

interface CachedDirListing {
  mtimeMs: number;
  ids: string[];
}

interface CachedSessionList {
  fetchedAtMs: number;
  dirMtimeMs: number;
  rulesKey: string;
  summaries: SessionSummary[];
}

export interface ListSessionsOptions {
  maxAgeMs?: number;
}

const MAX_MESSAGES_CACHE = 8;

export function getBrainDir(): string {
  return (
    process.env.ANTIGRAVITY_BRAIN_DIR ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'brain')
  );
}

export class TranscriptParser {
  private readonly summaryCache = new Map<string, CachedSummary>();
  private readonly messagesCache = new Map<string, CachedMessages>();
  private dirCache: CachedDirListing | null = null;
  private listCache: CachedSessionList | null = null;

  constructor(private readonly brainDir: string = getBrainDir()) {}

  getBrainDir(): string {
    return this.brainDir;
  }

  private setMessagesCache(sessionId: string, entry: CachedMessages): void {
    this.messagesCache.delete(sessionId);
    this.messagesCache.set(sessionId, entry);
    if (this.messagesCache.size > MAX_MESSAGES_CACHE) {
      const oldestKey = this.messagesCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.messagesCache.delete(oldestKey);
      }
    }
  }

  private isSafeSessionId(sessionId: string): boolean {
    if (
      !sessionId ||
      sessionId.includes('\0') ||
      sessionId.includes('/') ||
      sessionId.includes('\\') ||
      sessionId === '.' ||
      sessionId === '..' ||
      sessionId.includes('..')
    ) {
      return false;
    }
    const baseDir = path.resolve(this.brainDir);
    const targetDir = path.resolve(baseDir, sessionId);
    return path.dirname(targetDir) === baseDir;
  }

  private transcriptPath(sessionId: string, full = false): string {
    return path.join(
      this.brainDir,
      sessionId,
      '.system_generated',
      'logs',
      full ? 'transcript_full.jsonl' : 'transcript.jsonl'
    );
  }

  async listSessionIds(knownDirMtimeMs?: number): Promise<string[]> {
    try {
      const mtimeMs =
        knownDirMtimeMs !== undefined
          ? knownDirMtimeMs
          : (await fs.stat(this.brainDir)).mtimeMs;
      if (this.dirCache && this.dirCache.mtimeMs === mtimeMs) {
        return this.dirCache.ids;
      }
      const entries = await fs.readdir(this.brainDir, { withFileTypes: true });
      const ids = entries.filter((e) => e.isDirectory()).map((e) => e.name);
      this.dirCache = { mtimeMs, ids };
      return ids;
    } catch {
      this.dirCache = null;
      return [];
    }
  }

  async parseSession(
    sessionId: string,
    customRules: ModelPricingRule[] = []
  ): Promise<SessionDetail | null> {
    return this.parseSessionInternal(sessionId, customRules, true);
  }

  private async parseSessionInternal(
    sessionId: string,
    customRules: ModelPricingRule[],
    includeMessages: boolean
  ): Promise<SessionDetail | null> {
    if (!this.isSafeSessionId(sessionId)) return null;
    const filePath = this.transcriptPath(sessionId, false);
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      this.summaryCache.delete(sessionId);
      this.messagesCache.delete(sessionId);
      return null;
    }

    const rulesKey = JSON.stringify(customRules);
    const cachedSummary = this.summaryCache.get(sessionId);
    if (
      cachedSummary &&
      cachedSummary.mtimeMs === stat.mtimeMs &&
      cachedSummary.size === stat.size
    ) {
      let summary = cachedSummary.summary;
      if (cachedSummary.rulesKey !== rulesKey) {
        summary = this.reapplyPricing(cachedSummary.summary, customRules);
        this.summaryCache.set(sessionId, {
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          rulesKey,
          summary,
          turns: cachedSummary.turns,
        });
      }
      if (!includeMessages) {
        return { summary, messages: [] };
      }
      const cachedMsgs = this.messagesCache.get(sessionId);
      if (
        cachedMsgs &&
        cachedMsgs.mtimeMs === stat.mtimeMs &&
        cachedMsgs.size === stat.size
      ) {
        this.setMessagesCache(sessionId, cachedMsgs);
        return { summary, messages: cachedMsgs.messages };
      }
    }

    let entries: RawTranscriptEntry[];
    try {
      entries = await readJsonlStream(filePath);
    } catch {
      return null;
    }
    if (entries.length === 0) {
      this.summaryCache.delete(sessionId);
      this.messagesCache.delete(sessionId);
      return null;
    }

    const { summary, turns, messages } = this.summarizeEntries(
      sessionId,
      entries,
      stat,
      customRules,
      includeMessages || this.messagesCache.has(sessionId)
    );

    this.summaryCache.set(sessionId, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      rulesKey,
      summary,
      turns,
    });
    if (includeMessages || this.messagesCache.has(sessionId)) {
      this.setMessagesCache(sessionId, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        messages,
      });
    }
    return { summary, messages: includeMessages ? messages : [] };
  }

  private summarizeEntries(
    sessionId: string,
    entries: RawTranscriptEntry[],
    stat: { birthtimeMs: number; mtimeMs: number },
    customRules: ModelPricingRule[],
    shouldBuildMessages: boolean
  ): {
    summary: SessionSummary;
    turns: TurnWindowEntry[];
    messages: CompactMessage[];
  } {
    const { createdAt, lastActiveAt, runningTsMs } = resolveSessionTimestamps(
      entries,
      stat
    );
    const acc: EntryAccumulator = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      reasoningTokensEst: 0,
      userMessages: 0,
      assistantMessages: 0,
      toolCalls: 0,
      latestModel: 'unknown',
      prevModel: '',
      modelSwitches: 0,
      lastContextUsed: 0,
      estimatedCostUsd: 0,
      lastActiveAt,
      runningTsMs,
      perModel: new Map<string, SessionModelBreakdown>(),
      turns: [],
      messages: [],
    };

    for (let i = 0; i < entries.length; i++) {
      processTranscriptEntry(
        entries[i],
        i,
        acc,
        customRules,
        shouldBuildMessages
      );
    }

    const totalTokens = acc.inputTokens + acc.outputTokens + acc.cacheReadTokens;
    const totalInputSide = acc.inputTokens + acc.cacheReadTokens;
    const cacheHitRate =
      totalInputSide > 0 ? (acc.cacheReadTokens / totalInputSide) * 100 : 0;
    const modelRule = resolveModelRule(acc.latestModel, customRules);
    const contextLimit = modelRule.contextLimit;
    const contextPercent =
      contextLimit > 0
        ? Math.min(100, (acc.lastContextUsed / contextLimit) * 100)
        : 0;

    const modelBreakdown = Array.from(acc.perModel.values()).sort(
      (a, b) => b.totalTokens - a.totalTokens
    );

    const summary: SessionSummary = {
      sessionId,
      title: extractTitle(entries, sessionId),
      model: acc.latestModel,
      provider: inferProvider(acc.latestModel),
      createdAt,
      lastActiveAt: acc.lastActiveAt,
      totalTokens,
      inputTokens: acc.inputTokens,
      outputTokens: acc.outputTokens,
      cacheReadTokens: acc.cacheReadTokens,
      cacheHitRate,
      contextUsedTokens: acc.lastContextUsed,
      userMessages: acc.userMessages,
      assistantMessages: acc.assistantMessages,
      toolCalls: acc.toolCalls,
      stepCount: entries.length,
      contextLimit,
      contextPercent,
      reasoningTokensEst: acc.reasoningTokensEst,
      estimatedCostUsd: acc.estimatedCostUsd,
      pricingFallback:
        modelBreakdown.length > 0
          ? modelBreakdown.some((mb) => mb.pricingFallback)
          : isFallbackPricing(acc.latestModel, modelRule),
      isOrchestrator: modelBreakdown.length > 1,
      modelSwitches: acc.modelSwitches,
      modelBreakdown,
    };

    return { summary, turns: acc.turns, messages: acc.messages };
  }

  private reapplyPricing(
    summary: SessionSummary,
    customRules: ModelPricingRule[]
  ): SessionSummary {
    const rule = resolveModelRule(summary.model, customRules);
    const contextLimit = rule.contextLimit;
    const contextPercent =
      contextLimit > 0
        ? Math.min(100, (summary.contextUsedTokens / contextLimit) * 100)
        : 0;

    let estimatedCostUsd = 0;
    const updatedBreakdown = summary.modelBreakdown.map((mb) => {
      const mbRule = resolveModelRule(mb.model, customRules);
      const mbCost = calculateTurnCost(
        mb.inputTokens,
        mb.outputTokens,
        mb.cacheReadTokens,
        mbRule
      );
      estimatedCostUsd += mbCost;
      return {
        ...mb,
        contextLimit: mbRule.contextLimit,
        estimatedCostUsd: mbCost,
        pricingFallback: isFallbackPricing(mb.model, mbRule),
      };
    });

    return {
      ...summary,
      contextLimit,
      contextPercent,
      estimatedCostUsd,
      pricingFallback:
        updatedBreakdown.length > 0
          ? updatedBreakdown.some((mb) => mb.pricingFallback)
          : isFallbackPricing(summary.model, rule),
      modelBreakdown: updatedBreakdown,
    };
  }

  private updateListCacheEntry(
    sessionId: string,
    rulesKey: string,
    fresh: SessionSummary | null
  ): void {
    if (this.listCache && this.listCache.rulesKey === rulesKey) {
      const next = this.listCache.summaries.filter(
        (s) => s.sessionId !== sessionId
      );
      if (fresh) {
        next.push(fresh);
        next.sort(
          (a, b) =>
            new Date(b.lastActiveAt).getTime() - new Date(a.lastActiveAt).getTime()
        );
      }
      this.listCache = {
        ...this.listCache,
        summaries: next,
      };
    }
  }

  async refreshSessionSummary(
    sessionId: string,
    customRules: ModelPricingRule[] = []
  ): Promise<SessionSummary | null> {
    const rulesKey = JSON.stringify(customRules);
    const detail = await this.parseSessionInternal(sessionId, customRules, false);
    const fresh = detail?.summary ?? null;
    this.updateListCacheEntry(sessionId, rulesKey, fresh);
    return fresh;
  }

  async refreshSessionDetail(
    sessionId: string,
    customRules: ModelPricingRule[] = []
  ): Promise<SessionDetail | null> {
    const rulesKey = JSON.stringify(customRules);
    const detail = await this.parseSessionInternal(sessionId, customRules, true);
    this.updateListCacheEntry(sessionId, rulesKey, detail?.summary ?? null);
    return detail;
  }

  async listSessions(
    customRules: ModelPricingRule[] = [],
    options: ListSessionsOptions = {}
  ): Promise<SessionSummary[]> {
    const rulesKey = JSON.stringify(customRules);
    const maxAgeMs = options.maxAgeMs ?? 0;
    let currentDirMtimeMs = -1;
    try {
      const dirStat = await fs.stat(this.brainDir);
      currentDirMtimeMs = dirStat.mtimeMs;
    } catch {
      this.dirCache = null;
      this.listCache = null;
      this.summaryCache.clear();
      this.messagesCache.clear();
      return [];
    }

    if (
      maxAgeMs > 0 &&
      this.listCache &&
      this.listCache.rulesKey === rulesKey &&
      this.listCache.dirMtimeMs === currentDirMtimeMs &&
      Date.now() - this.listCache.fetchedAtMs < maxAgeMs
    ) {
      return [...this.listCache.summaries];
    }

    const ids = await this.listSessionIds(currentDirMtimeMs);
    const idSet = new Set(ids);
    for (const key of this.summaryCache.keys()) {
      if (!idSet.has(key)) {
        this.summaryCache.delete(key);
      }
    }
    for (const key of this.messagesCache.keys()) {
      if (!idSet.has(key)) {
        this.messagesCache.delete(key);
      }
    }
    const results: Array<SessionDetail | null> = new Array(ids.length).fill(null);
    const concurrency = Math.min(24, Math.max(1, ids.length));
    let cursor = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (cursor < ids.length) {
        const i = cursor++;
        results[i] = await this.parseSessionInternal(
          ids[i],
          customRules,
          false
        );
      }
    });
    await Promise.all(workers);
    const summaries = results
      .filter((d): d is SessionDetail => d !== null)
      .map((d) => d.summary)
      .sort(
        (a, b) =>
          new Date(b.lastActiveAt).getTime() - new Date(a.lastActiveAt).getTime()
      );
    this.listCache = {
      fetchedAtMs: Date.now(),
      dirMtimeMs: currentDirMtimeMs,
      rulesKey,
      summaries,
    };
    return [...summaries];
  }

  private async findEntryByStep(
    filePath: string,
    stepIndex: number
  ): Promise<RawTranscriptEntry | null> {
    const stream = createReadStream(filePath, { encoding: 'utf8' });
    const rl = createInterface({ input: stream, crlfDelay: Infinity });
    let idx = 0;
    try {
      for await (const line of rl) {
        const parsed = parseJsonlLine(line);
        if (parsed) {
          const match =
            typeof parsed.step_index === 'number'
              ? parsed.step_index === stepIndex
              : idx === stepIndex;
          if (match) {
            return parsed;
          }
          idx++;
        }
      }
      return null;
    } finally {
      rl.close();
      stream.destroy();
    }
  }

  async getMessageDetail(
    sessionId: string,
    stepIndex: number,
    maxFieldChars: number = MAX_MESSAGE_DETAIL_CHARS
  ): Promise<MessageDetail | null> {
    if (!this.isSafeSessionId(sessionId)) return null;
    let entry: RawTranscriptEntry | null = null;
    try {
      entry = await this.findEntryByStep(
        this.transcriptPath(sessionId, true),
        stepIndex
      );
    } catch {
      // Fall back to compact transcript below
    }
    if (!entry) {
      try {
        entry = await this.findEntryByStep(
          this.transcriptPath(sessionId, false),
          stepIndex
        );
      } catch {
        return null;
      }
    }
    if (!entry) return null;

    const rawToolCalls = Array.isArray(entry.tool_calls)
      ? truncateToolCalls(entry.tool_calls, maxFieldChars)
      : [];

    return {
      stepIndex: typeof entry.step_index === 'number' ? entry.step_index : stepIndex,
      source: entry.source || 'UNKNOWN',
      type: entry.type || 'UNKNOWN',
      createdAt: entry.created_at,
      model: entry.model,
      content: truncateText(
        typeof entry.content === 'string' ? entry.content : '',
        maxFieldChars
      ),
      thinking: truncateText(
        typeof entry.thinking === 'string' ? entry.thinking : '',
        maxFieldChars
      ),
      toolCalls: rawToolCalls.map((t) => ({
        name: t.name || 'unknown',
        args:
          t.args && typeof t.args === 'object' && !Array.isArray(t.args)
            ? t.args
            : {},
      })),
      inputTokens: entry.input_tokens,
      outputTokens: entry.output_tokens,
      cacheReadTokens: entry.cache_read_tokens,
    };
  }

  async exportSession(
    sessionId: string,
    format: 'json' | 'markdown',
    customRules: ModelPricingRule[] = [],
    maxChars?: number
  ): Promise<{ filename: string; mimeType: string; content: string } | null> {
    if (!this.isSafeSessionId(sessionId)) return null;
    const detail = await this.parseSessionInternal(sessionId, customRules, false);
    if (!detail) return null;
    return exportSessionTranscript(
      detail.summary,
      detail.summary.stepCount,
      this.transcriptPath(sessionId, true),
      this.transcriptPath(sessionId, false),
      format,
      maxChars
    );
  }

  buildStatsOverview(
    sessions: SessionSummary[],
    range: TimeRange,
    now: Date = new Date(),
    customRules: ModelPricingRule[] = []
  ): StatsOverview {
    return buildStatsOverview(sessions, range, now, customRules, (id) =>
      this.summaryCache.get(id)?.turns
    );
  }
}
