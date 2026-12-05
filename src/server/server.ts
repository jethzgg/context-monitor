import fs from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  MAX_CONTEXT_LIMIT,
  MAX_CUSTOM_MODELS,
  MAX_MODEL_PATTERN_LENGTH,
  MAX_PRICE_PER_1M,
  type ModelPricingRule,
  type PluginSettings,
  type SessionDetail,
  type SessionSummary,
  type StatsOverview,
  type TimeRange,
} from '../shared/types.js';
import {
  MAX_REFRESH_INTERVAL_MS,
  MIN_REFRESH_INTERVAL_MS,
  type SettingsStore,
} from './settingsStore.js';
import type { TranscriptParser } from './transcriptParser.js';

export const APP_URI = 'ui://context-monitor/app.html';

export interface ContextMonitorServerDeps {
  parser: TranscriptParser;
  settingsStore: SettingsStore;
  uiHtmlPath: string;
}

function resolveSession(
  sessions: SessionSummary[],
  requestedId: string | undefined,
  fallbackToLatest: boolean
): SessionSummary | undefined {
  if (!requestedId) {
    return sessions[0];
  }
  const exact = sessions.find((s) => s.sessionId === requestedId);
  if (exact) return exact;
  const prefix = sessions.find((s) => s.sessionId.startsWith(requestedId));
  if (prefix) return prefix;
  return fallbackToLatest ? sessions[0] : undefined;
}

function formatContextStatusLines(
  target: SessionSummary | undefined,
  requestedId: string | undefined,
  overview: StatsOverview | undefined,
  range: TimeRange | undefined
): string[] {
  const lines: string[] = [];
  if (target) {
    lines.push(
      `### Context Status: \`${target.sessionId}\``,
      `- **Model:** ${target.model} (${target.provider})`,
      `- **Context Window:** ${target.contextUsedTokens.toLocaleString()} / ${target.contextLimit.toLocaleString()} (**${target.contextPercent.toFixed(1)}%**, configured limit)`,
      `- **Total Tokens:** ${target.totalTokens.toLocaleString()}`,
      `  - Input: ${target.inputTokens.toLocaleString()}`,
      `  - Output: ${target.outputTokens.toLocaleString()}`,
      `  - Cache Read: ${target.cacheReadTokens.toLocaleString()} (**${target.cacheHitRate.toFixed(1)}%** cache hit)`,
      `  - Reasoning (est.): ~${target.reasoningTokensEst.toLocaleString()}`,
      `- **Messages:** ${target.userMessages} user / ${target.assistantMessages} assistant (${target.toolCalls} tool calls)`,
      `- **Estimated Cost:** $${target.estimatedCostUsd.toFixed(4)} *(${
        target.pricingFallback
          ? `no pricing rule for \`${target.model}\`, using default prices; add a custom model rule in Settings`
          : 'configured pricing'
      })*`,
      `- **Last Active:** ${target.lastActiveAt}`
    );
  } else {
    lines.push(`Session \`${requestedId}\` not found.`);
  }

  if (overview) {
    lines.push(
      '',
      `### Aggregate Stats (${range})`,
      `- **Sessions:** ${overview.totals.sessions}`,
      `- **Total Tokens:** ${overview.totals.totalTokens.toLocaleString()}`,
      `- **Cache Hit Rate:** ${overview.totals.cacheHitRate.toFixed(1)}%`,
      `- **Estimated Cost:** $${overview.totals.estimatedCostUsd.toFixed(4)}`
    );
  }
  return lines;
}

function buildListRevisionKey(
  activeRange: TimeRange,
  settings: PluginSettings,
  overview: StatsOverview
): string {
  return [
    activeRange,
    settings.language,
    settings.paused,
    settings.refreshIntervalMs,
    JSON.stringify(settings.customModels),
    overview.totals.sessions,
    overview.totals.totalTokens,
    overview.totals.cacheReadTokens,
    overview.totals.estimatedCostUsd.toFixed(6),
    overview.totals.userMessages,
    overview.totals.assistantMessages,
    overview.byModel.length,
    overview.sessions
      .map(
        (s) =>
          `${s.sessionId}:${s.contextPercent.toFixed(1)}:${s.totalTokens}:${s.lastActiveAt}`
      )
      .join(','),
  ].join('|');
}

function buildSessionRevisionKey(
  settings: PluginSettings,
  target: SessionSummary | undefined,
  sessions: SessionSummary[]
): string {
  const sessionsKey = sessions
    .map((s) => `${s.sessionId}:${s.lastActiveAt}:${s.totalTokens}`)
    .join(',');
  const breakdownKey =
    target?.modelBreakdown
      .map(
        (mb) =>
          `${mb.model}:${mb.contextLimit}:${mb.estimatedCostUsd.toFixed(6)}`
      )
      .join(',') ?? '';
  return [
    settings.language,
    settings.paused,
    settings.refreshIntervalMs,
    JSON.stringify(settings.customModels),
    target?.sessionId ?? '',
    target?.lastActiveAt ?? '',
    target?.stepCount ?? 0,
    target?.totalTokens ?? 0,
    target?.contextLimit ?? 0,
    target ? target.estimatedCostUsd.toFixed(6) : '0',
    target?.model ?? '',
    breakdownKey,
    sessionsKey,
  ].join('|');
}

function registerUiResource(server: McpServer, uiHtmlPath: string): void {
  server.registerResource(
    'Context Monitor UI',
    APP_URI,
    {
      mimeType: 'text/html;profile=mcp-app',
      description: 'Interactive Context & Token Monitor UI for Antigravity',
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = await fs.readFile(uiHtmlPath, 'utf8');
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: 'text/html;profile=mcp-app',
            text: html,
          },
        ],
      };
    }
  );
}

function registerEntrypointTools(
  server: McpServer,
  parser: TranscriptParser,
  settingsStore: SettingsStore
): void {
  server.registerTool(
    'open_context_monitor',
    {
      title: 'Context',
      description:
        'Open the Context Monitor side pane showing live token usage, context window %, cache hit rate, estimated cost, and raw transcript messages.',
      inputSchema: {
        sessionId: z.string().optional().describe('Optional session ID to inspect'),
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'Context' }],
        },
      },
    },
    async ({ sessionId }) => {
      const settings = await settingsStore.load();
      const sessions = await parser.listSessions(settings.customModels);
      const target = resolveSession(sessions, sessionId, true);

      const summaryText = target
        ? `Session ${target.sessionId.slice(0, 8)} (${target.model}): ${target.contextUsedTokens.toLocaleString()} / ${target.contextLimit.toLocaleString()} context tokens (${target.contextPercent.toFixed(1)}%), total ${target.totalTokens.toLocaleString()} tokens, cache hit ${target.cacheHitRate.toFixed(1)}%, est. cost $${target.estimatedCostUsd.toFixed(4)}.`
        : 'No Antigravity transcript sessions found yet.';

      return {
        content: [{ type: 'text', text: summaryText }],
        structuredContent: {
          view: 'side-pane',
          sessionId: target?.sessionId,
        },
      };
    }
  );

  server.registerTool(
    'open_token_stats',
    {
      title: 'Token Stats',
      description:
        'Open the full-page Token Statistics dashboard across all sessions with time-range filtering, cache hit rate, and model breakdown.',
      inputSchema: {
        range: z
          .enum(['today', '7d', '30d', 'all'])
          .optional()
          .describe('Time range filter'),
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'global', title: 'Token Stats' }],
        },
      },
    },
    async ({ range }) => {
      const settings = await settingsStore.load();
      const sessions = await parser.listSessions(settings.customModels);
      const activeRange: TimeRange = range || '7d';
      const overview = parser.buildStatsOverview(
        sessions,
        activeRange,
        new Date(),
        settings.customModels
      );

      const summaryText = `Token Stats (${activeRange}): ${overview.totals.sessions} sessions, ${overview.totals.totalTokens.toLocaleString()} total tokens, ${overview.totals.cacheHitRate.toFixed(1)}% cache hit, est. cost $${overview.totals.estimatedCostUsd.toFixed(4)}.`;

      return {
        content: [{ type: 'text', text: summaryText }],
        structuredContent: {
          view: 'stats',
          range: activeRange,
        },
      };
    }
  );
}

function registerStatusTool(
  server: McpServer,
  parser: TranscriptParser,
  settingsStore: SettingsStore
): void {
  server.registerTool(
    'get_context_status',
    {
      title: 'Get Context Status',
      description:
        'Query current or specific session context window usage, token breakdown, cache hit rate, estimated cost, and overall statistics.',
      inputSchema: {
        sessionId: z.string().optional().describe('Optional session ID (defaults to latest)'),
        range: z
          .enum(['today', '7d', '30d', 'all'])
          .optional()
          .describe('Optional time range for aggregate stats'),
      },
    },
    async ({ sessionId, range }) => {
      const settings = await settingsStore.load();
      const sessions = await parser.listSessions(settings.customModels);
      if (sessions.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: `No Antigravity transcript sessions found in \`${parser.getBrainDir()}\`.`,
            },
          ],
          structuredContent: {
            session: null,
          },
        };
      }

      const target = resolveSession(sessions, sessionId, false);
      const overview = range
        ? parser.buildStatsOverview(
            sessions,
            range,
            new Date(),
            settings.customModels
          )
        : undefined;
      const lines = formatContextStatusLines(target, sessionId, overview, range);

      return {
        content: [{ type: 'text', text: lines.join('\n') }],
        structuredContent: {
          session: target ?? null,
          overview: overview
            ? {
                range: overview.range,
                totals: overview.totals,
                byModel: overview.byModel,
              }
            : undefined,
        },
      };
    }
  );
}

const APP_SESSION_LIST_TTL_MS = 5000;

async function resolveAndRefreshTarget(
  parser: TranscriptParser,
  initialSessions: SessionSummary[],
  requestedId: string | undefined,
  customModels: ModelPricingRule[],
  preloadDetail: boolean
): Promise<{
  sessions: SessionSummary[];
  target: SessionSummary | undefined;
  preloadedDetail: SessionDetail | null;
}> {
  let sessions = initialSessions;
  let target = resolveSession(sessions, requestedId, true);
  while (target) {
    if (preloadDetail) {
      const detail = await parser.refreshSessionDetail(
        target.sessionId,
        customModels
      );
      if (detail) {
        const fresh = detail.summary;
        sessions = sessions
          .map((s) => (s.sessionId === fresh.sessionId ? fresh : s))
          .sort(
            (a, b) =>
              new Date(b.lastActiveAt).getTime() -
              new Date(a.lastActiveAt).getTime()
          );
        return { sessions, target: fresh, preloadedDetail: detail };
      }
    } else {
      const fresh = await parser.refreshSessionSummary(
        target.sessionId,
        customModels
      );
      if (fresh) {
        sessions = sessions
          .map((s) => (s.sessionId === fresh.sessionId ? fresh : s))
          .sort(
            (a, b) =>
              new Date(b.lastActiveAt).getTime() -
              new Date(a.lastActiveAt).getTime()
          );
        return { sessions, target: fresh, preloadedDetail: null };
      }
    }
    const missingId = target.sessionId;
    sessions = sessions.filter((s) => s.sessionId !== missingId);
    target = resolveSession(sessions, requestedId, true);
  }
  return { sessions, target: undefined, preloadedDetail: null };
}

function registerAppTools(
  server: McpServer,
  parser: TranscriptParser,
  settingsStore: SettingsStore
): void {
  server.registerTool(
    'app_list_sessions',
    {
      title: 'List Sessions (App)',
      description: 'List all sessions and aggregate stats for a time range.',
      inputSchema: {
        range: z.enum(['today', '7d', '30d', 'all']).optional(),
        knownKey: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ range, knownKey }) => {
      const settings = await settingsStore.load();
      const sessions = await parser.listSessions(settings.customModels);
      const activeRange: TimeRange = range || '7d';
      const overview = parser.buildStatsOverview(
        sessions,
        activeRange,
        new Date(),
        settings.customModels
      );
      const revisionKey = buildListRevisionKey(activeRange, settings, overview);

      if (knownKey && knownKey === revisionKey) {
        return {
          content: [{ type: 'text', text: 'unchanged' }],
          structuredContent: { unchanged: true, revisionKey },
        };
      }
      return {
        content: [{ type: 'text', text: `${sessions.length} sessions` }],
        structuredContent: { overview, settings, revisionKey },
      };
    }
  );

  server.registerTool(
    'app_get_session',
    {
      title: 'Get Session Detail (App)',
      description: 'Get session summary, compact messages, and session list.',
      inputSchema: {
        sessionId: z.string().optional(),
        knownKey: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ sessionId, knownKey }) => {
      const settings = await settingsStore.load();
      const initialSessions = await parser.listSessions(settings.customModels, {
        maxAgeMs: APP_SESSION_LIST_TTL_MS,
      });
      const { sessions, target, preloadedDetail } =
        await resolveAndRefreshTarget(
          parser,
          initialSessions,
          sessionId,
          settings.customModels,
          !knownKey
        );

      const revisionKey = buildSessionRevisionKey(settings, target, sessions);

      if (knownKey && knownKey === revisionKey) {
        return {
          content: [{ type: 'text', text: 'unchanged' }],
          structuredContent: { unchanged: true, revisionKey },
        };
      }

      const detail =
        preloadedDetail ??
        (target
          ? await parser.parseSession(target.sessionId, settings.customModels)
          : null);
      return {
        content: [{ type: 'text', text: detail?.summary.sessionId || 'none' }],
        structuredContent: {
          detail,
          sessions: sessions.map((s) => ({
            sessionId: s.sessionId,
            title: s.title,
          })),
          settings,
          revisionKey,
        },
      };
    }
  );

  server.registerTool(
    'app_get_message_detail',
    {
      title: 'Get Message Detail (App)',
      description: 'Get full untruncated message detail from transcript_full.jsonl.',
      inputSchema: {
        sessionId: z.string(),
        stepIndex: z.number().int().nonnegative(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ sessionId, stepIndex }) => {
      const message = await parser.getMessageDetail(sessionId, stepIndex);
      return {
        content: [{ type: 'text', text: message ? 'ok' : 'not_found' }],
        structuredContent: { message },
      };
    }
  );

  server.registerTool(
    'app_export_session',
    {
      title: 'Export Session (App)',
      description: 'Export full session transcript as JSON or Markdown.',
      inputSchema: {
        sessionId: z.string(),
        format: z.enum(['json', 'markdown']),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ sessionId, format }) => {
      const settings = await settingsStore.load();
      const exported = await parser.exportSession(
        sessionId,
        format,
        settings.customModels
      );
      return {
        content: [{ type: 'text', text: exported ? exported.filename : 'not_found' }],
        structuredContent: exported ?? { error: 'Session not found' },
      };
    }
  );

  server.registerTool(
    'app_get_settings',
    {
      title: 'Get Settings (App)',
      description: 'Load persisted plugin settings.',
      inputSchema: {},
      _meta: { ui: { visibility: ['app'] } },
    },
    async () => {
      const settings = await settingsStore.load();
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { settings },
      };
    }
  );

  server.registerTool(
    'app_save_settings',
    {
      title: 'Save Settings (App)',
      description: 'Persist plugin settings.',
      inputSchema: {
        settings: z.object({
          language: z.enum(['vi', 'en']).optional(),
          refreshIntervalMs: z
            .number()
            .min(MIN_REFRESH_INTERVAL_MS)
            .max(MAX_REFRESH_INTERVAL_MS)
            .optional(),
          paused: z.boolean().optional(),
          customModels: z
            .array(
              z.object({
                pattern: z.string().max(MAX_MODEL_PATTERN_LENGTH),
                contextLimit: z.number().int().min(1).max(MAX_CONTEXT_LIMIT),
                inputPer1M: z.number().finite().nonnegative().max(MAX_PRICE_PER_1M),
                outputPer1M: z.number().finite().nonnegative().max(MAX_PRICE_PER_1M),
                cacheReadPer1M: z.number().finite().nonnegative().max(MAX_PRICE_PER_1M),
              })
            )
            .max(MAX_CUSTOM_MODELS)
            .optional(),
        }),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async ({ settings }) => {
      const saved = await settingsStore.save(settings as Partial<PluginSettings>);
      return {
        content: [{ type: 'text', text: 'saved' }],
        structuredContent: { settings: saved },
      };
    }
  );
}

export function createContextMonitorServer({
  parser,
  settingsStore,
  uiHtmlPath,
}: ContextMonitorServerDeps): McpServer {
  const server = new McpServer(
    {
      name: 'context-monitor',
      version: '1.0.0',
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    }
  );

  registerUiResource(server, uiHtmlPath);
  registerEntrypointTools(server, parser, settingsStore);
  registerStatusTool(server, parser, settingsStore);
  registerAppTools(server, parser, settingsStore);

  return server;
}
