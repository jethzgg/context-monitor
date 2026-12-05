import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readJsonlStreamBounded } from '../src/server/sessionExporter.js';
import { FALLBACK_MODEL_RULE } from '../src/server/pricing.js';
import { TranscriptParser } from '../src/server/transcriptParser.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.map((d) => fs.rm(d, { recursive: true, force: true }))
  );
  tempDirs.length = 0;
});

async function createFixtureSession(
  brainDir: string,
  sessionId: string,
  lines: unknown[],
  fullLines?: unknown[]
): Promise<void> {
  const logsDir = path.join(brainDir, sessionId, '.system_generated', 'logs');
  await fs.mkdir(logsDir, { recursive: true });
  await fs.writeFile(
    path.join(logsDir, 'transcript.jsonl'),
    lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'),
    'utf8'
  );
  if (fullLines) {
    await fs.writeFile(
      path.join(logsDir, 'transcript_full.jsonl'),
      fullLines.map((l) => JSON.stringify(l)).join('\n'),
      'utf8'
    );
  }
}

describe('TranscriptParser', () => {
  it('parses exact Antigravity transcript metrics and handles malformed trailing lines', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(
      brainDir,
      'sess-abc-123',
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: '<USER_REQUEST>\nBuild context monitor\n</USER_REQUEST>',
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:05Z',
          model: 'gemini-4-neon-medium',
          input_tokens: 1000,
          cache_read_tokens: 3000,
          output_tokens: 500,
          thinking: 'abcd'.repeat(10), // 40 chars -> 10 est tokens
          tool_calls: [{ name: 'read_file', args: { Path: '/tmp/a' } }],
        },
        '{"step_index":2, "broken_json',
      ],
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: 'Full untruncated user prompt',
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:05Z',
          model: 'gemini-4-neon-medium',
          content: 'Full assistant response',
          thinking: 'Full thinking text',
          tool_calls: [{ name: 'read_file', args: { Path: '/tmp/a' } }],
        },
      ]
    );

    const parser = new TranscriptParser(brainDir);
    const detail = await parser.parseSession('sess-abc-123');
    expect(detail).not.toBeNull();
    const s = detail!.summary;

    expect(s.title).toBe('Build context monitor');
    expect(s.model).toBe('gemini-4-neon-medium');
    expect(s.provider).toBe('Google');
    expect(s.inputTokens).toBe(1000);
    expect(s.cacheReadTokens).toBe(3000);
    expect(s.outputTokens).toBe(500);
    expect(s.totalTokens).toBe(4500);
    expect(s.cacheHitRate).toBeCloseTo(75, 2);
    expect(s.contextUsedTokens).toBe(4000);
    expect(s.contextLimit).toBe(1_000_000);
    expect(s.reasoningTokensEst).toBe(10);
    expect(s.pricingFallback).toBe(false);
    expect('cacheWriteTokens' in s).toBe(false);
    expect(s.userMessages).toBe(1);
    expect(s.assistantMessages).toBe(1);
    expect(s.toolCalls).toBe(1);

    const msgDetail = await parser.getMessageDetail('sess-abc-123', 1);
    expect(msgDetail?.content).toBe('Full assistant response');
    expect(msgDetail?.thinking).toBe('Full thinking text');

    const mdExport = await parser.exportSession('sess-abc-123', 'markdown');
    expect(mdExport?.filename).toBe('session-sess-abc.md');
    expect(mdExport?.content).toContain('Full assistant response');

    const jsonExport = await parser.exportSession('sess-abc-123', 'json');
    expect(jsonExport?.filename).toBe('session-sess-abc.json');
    expect(jsonExport?.content).toContain('"Full untruncated user prompt"');
  });

  it('flags fallback pricing for unknown models and clears it when a custom rule matches', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);
    await createFixtureSession(brainDir, 'sess-fallback', [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-03T10:00:00Z',
        content: 'hi',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:05Z',
        model: 'future-unlisted-model',
        input_tokens: 100,
        cache_read_tokens: 900,
        output_tokens: 10,
      },
    ]);
    const parser = new TranscriptParser(brainDir);

    const first = await parser.parseSession('sess-fallback');
    expect(first?.summary.pricingFallback).toBe(true);

    // Second call hits the summary cache and goes through reapplyPricing.
    const withRule = await parser.parseSession('sess-fallback', [
      {
        pattern: 'future-unlisted-model',
        contextLimit: 500_000,
        inputPer1M: 1,
        outputPer1M: 1,
        cacheReadPer1M: 1,
      },
    ]);
    expect(withRule?.summary.pricingFallback).toBe(false);
    expect(withRule?.summary.contextLimit).toBe(500_000);
  });

  it('aggregates stats by time range', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const now = new Date(2026, 11, 3, 12, 0, 0);
    const todayTs = new Date(2026, 11, 3, 11, 0, 0).toISOString();
    await createFixtureSession(brainDir, 's-today', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: todayTs,
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        cache_read_tokens: 100,
        output_tokens: 50,
      },
    ]);
    await createFixtureSession(brainDir, 's-old', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-10-01T11:00:00Z',
        model: 'claude-sonnet-4',
        input_tokens: 200,
        cache_read_tokens: 0,
        output_tokens: 100,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const sessions = await parser.listSessions();
    expect(sessions.length).toBe(2);

    const todayStats = parser.buildStatsOverview(sessions, 'today', now);
    expect(todayStats.totals.sessions).toBe(1);
    expect(todayStats.totals.totalTokens).toBe(250);

    const allStats = parser.buildStatsOverview(sessions, 'all', now);
    expect(allStats.totals.sessions).toBe(2);
    expect(allStats.byModel.length).toBe(2);
  });

  it('tracks multi-model orchestrator turns and attributes stats per model', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-orch', [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-03T10:00:00Z',
        content: 'Orchestrator task',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:05Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 1000,
        cache_read_tokens: 0,
        output_tokens: 200,
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:10Z',
        model: 'gemini-4-hydrogen-low',
        input_tokens: 1500,
        cache_read_tokens: 0,
        output_tokens: 300,
      },
      {
        step_index: 3,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:15Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 2000,
        cache_read_tokens: 0,
        output_tokens: 100,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const detail = await parser.parseSession('sess-orch');
    expect(detail?.summary.isOrchestrator).toBe(true);
    expect(detail?.summary.modelSwitches).toBe(2);
    expect(detail?.summary.modelBreakdown.length).toBe(2);

    const neon = detail?.summary.modelBreakdown.find(
      (m) => m.model === 'gemini-4-neon-medium'
    );
    const hydro = detail?.summary.modelBreakdown.find(
      (m) => m.model === 'gemini-4-hydrogen-low'
    );
    expect(neon?.turns).toBe(2);
    expect(neon?.totalTokens).toBe(3300);
    expect(hydro?.turns).toBe(1);
    expect(hydro?.totalTokens).toBe(1800);

    const sessions = await parser.listSessions();
    const overview = parser.buildStatsOverview(sessions, 'all');
    expect(overview.byModel.length).toBe(2);
    expect(overview.byModel[0].turns).toBeGreaterThan(0);
  });

  it('rejects path traversal sessionIds', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const parser = new TranscriptParser(brainDir);
    for (const badId of ['../etc', 'a/b', 'a\\b', '..', '.', '']) {
      expect(await parser.parseSession(badId)).toBeNull();
      expect(await parser.getMessageDetail(badId, 0)).toBeNull();
      expect(await parser.exportSession(badId, 'json')).toBeNull();
    }
  });

  it('reapplies pricing consistently on cached multi-model sessions with untagged turns', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-cache-orch', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 1_000_000,
        output_tokens: 0,
        cache_read_tokens: 0,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'TOOL_RESULT',
        created_at: '2026-12-03T10:00:02Z',
        // no model field: should attribute to runningModel (gemini-4-neon-medium), not final model
        input_tokens: 1_000_000,
        output_tokens: 0,
        cache_read_tokens: 0,
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:05Z',
        model: 'claude-sonnet-4',
        input_tokens: 1_000_000,
        output_tokens: 0,
        cache_read_tokens: 0,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const customRules = [
      {
        pattern: 'gemini-4-neon',
        contextLimit: 500_000,
        inputPer1M: 10.0,
        outputPer1M: 0,
        cacheReadPer1M: 0,
      },
      {
        pattern: 'claude-sonnet-4',
        contextLimit: 200_000,
        inputPer1M: 3.0,
        outputPer1M: 0,
        cacheReadPer1M: 0,
      },
    ];

    // Warm cache with default rules first, then trigger reapplyPricing on cache hit
    const initial = await parser.parseSession('sess-cache-orch');
    expect(initial).not.toBeNull();
    const cachedReapplied = await parser.parseSession('sess-cache-orch', customRules);
    // Fresh parser computes from scratch for comparison
    const freshParser = new TranscriptParser(brainDir);
    const fresh = await freshParser.parseSession('sess-cache-orch', customRules);

    expect(cachedReapplied?.summary.estimatedCostUsd).toBeCloseTo(23.0, 5);
    expect(cachedReapplied?.summary.estimatedCostUsd).toBeCloseTo(
      fresh!.summary.estimatedCostUsd,
      5
    );
    expect(cachedReapplied?.summary.contextLimit).toBe(200_000);
  });

  it('falls back to transcript.jsonl for message detail and evicts deleted sessions', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-compact-only', [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-03T10:00:00Z',
        content: 'Compact fallback content',
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const detail = await parser.getMessageDetail('sess-compact-only', 0);
    expect(detail?.content).toBe('Compact fallback content');

    expect((await parser.listSessions()).map((s) => s.sessionId)).toEqual([
      'sess-compact-only',
    ]);

    await fs.rm(path.join(brainDir, 'sess-compact-only'), {
      recursive: true,
      force: true,
    });
    expect(await parser.listSessions()).toEqual([]);
  });

  it('does not add fake unknown model turns for unanswered user-only sessions', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-user-only', [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-03T10:00:00Z',
        content: 'Hello, waiting for reply...',
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const sessions = await parser.listSessions();
    const overview = parser.buildStatsOverview(sessions, 'all');

    expect(overview.totals.sessions).toBe(1);
    expect(overview.byModel).toEqual([]);
  });

  it('skips unreadable transcript files instead of failing listSessions', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-ok', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        output_tokens: 50,
      },
    ]);
    await createFixtureSession(brainDir, 'sess-bad', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        output_tokens: 50,
      },
    ]);

    const badPath = path.join(
      brainDir,
      'sess-bad',
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    await fs.chmod(badPath, 0o000);
    try {
      const parser = new TranscriptParser(brainDir);
      const sessions = await parser.listSessions();
      expect(sessions.map((s) => s.sessionId)).toEqual(['sess-ok']);
    } finally {
      await fs.chmod(badPath, 0o644);
    }
  });

  it('falls back to transcript.jsonl when transcript_full.jsonl is empty or lags behind', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    // Case 1: transcript_full.jsonl exists with step 0, but lags behind step 1
    await createFixtureSession(
      brainDir,
      'sess-lagging',
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: 'First prompt',
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:05Z',
          model: 'gemini-4-neon-medium',
          content: 'Latest step only in compact',
          input_tokens: 100,
          output_tokens: 50,
        },
      ],
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: 'Full first prompt',
        },
      ]
    );

    // Case 2: transcript_full.jsonl exists but is empty (0 bytes)
    await createFixtureSession(
      brainDir,
      'sess-empty-full',
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: 'Compact content survives empty full file',
        },
      ],
      []
    );

    const parser = new TranscriptParser(brainDir);

    const laggingDetail = await parser.getMessageDetail('sess-lagging', 1);
    expect(laggingDetail?.content).toBe('Latest step only in compact');

    const emptyFullExport = await parser.exportSession('sess-empty-full', 'markdown');
    expect(emptyFullExport?.content).toContain('Compact content survives empty full file');
  });

  it('appends lagging compact steps when transcript_full.jsonl is behind', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(
      brainDir,
      'sess-export-lag',
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: 'Step 0 compact',
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:05Z',
          model: 'gemini-4-neon-medium',
          content: 'Step 1 compact only',
          input_tokens: 100,
          output_tokens: 50,
        },
      ],
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: 'Step 0 full untruncated',
        },
      ]
    );

    const parser = new TranscriptParser(brainDir);
    const md = await parser.exportSession('sess-export-lag', 'markdown');
    expect(md?.content).toContain('Step 0 full untruncated');
    expect(md?.content).toContain('Step 1 compact only');

    const json = await parser.exportSession('sess-export-lag', 'json');
    const parsed = JSON.parse(json!.content) as {
      entries: Array<{ step_index: number; content: string }>;
    };
    expect(parsed.entries.map((e) => e.step_index)).toEqual([0, 1]);
    expect(parsed.entries[0].content).toBe('Step 0 full untruncated');
    expect(parsed.entries[1].content).toBe('Step 1 compact only');
  });

  it('windows multi-day session turns accurately for today vs all', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const now = new Date(2026, 11, 3, 12, 0, 0);
    await createFixtureSession(brainDir, 'sess-multiday', [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-11-20T10:00:00Z',
        content: 'Old question',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-20T10:01:00Z',
        model: 'claude-sonnet-4',
        input_tokens: 1_000_000,
        output_tokens: 0,
        cache_read_tokens: 0,
      },
      {
        step_index: 2,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: new Date(2026, 11, 3, 11, 30, 0).toISOString(),
        content: 'Follow-up today',
      },
      {
        step_index: 3,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: new Date(2026, 11, 3, 11, 31, 0).toISOString(),
        model: 'gemini-4-neon-medium',
        input_tokens: 2000,
        output_tokens: 500,
        cache_read_tokens: 0,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const sessions = await parser.listSessions();

    const today = parser.buildStatsOverview(sessions, 'today', now);
    expect(today.totals.sessions).toBe(1);
    expect(today.totals.totalTokens).toBe(2500);
    expect(today.totals.userMessages).toBe(1);
    expect(today.totals.assistantMessages).toBe(1);
    expect(today.byModel.map((m) => m.model)).toEqual(['gemini-4-neon-medium']);

    const all = parser.buildStatsOverview(sessions, 'all', now);
    expect(all.totals.totalTokens).toBe(1_002_500);
    expect(all.byModel.length).toBe(2);
  });

  it('attributes untagged NOTIFY_USER messages to running model in orchestrator sessions', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-notify-model', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        output_tokens: 20,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'NOTIFY_USER',
        created_at: '2026-12-03T10:00:02Z',
        content: 'Done step 1',
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:05Z',
        model: 'claude-sonnet-4',
        input_tokens: 200,
        output_tokens: 40,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const detail = await parser.parseSession('sess-notify-model');
    expect(detail?.messages[1].role).toBe('assistant');
    expect(detail?.messages[1].model).toBe('gemini-4-neon-medium');
  });

  it('clears stale model and isOrchestrator on windowed sessions with only user turns today', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const now = new Date(2026, 11, 3, 12, 0, 0);
    await createFixtureSession(brainDir, 'sess-user-today', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-20T10:00:00Z',
        model: 'claude-sonnet-4',
        input_tokens: 500,
        output_tokens: 100,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-20T10:01:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 600,
        output_tokens: 120,
      },
      {
        step_index: 2,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: new Date(2026, 11, 3, 11, 50, 0).toISOString(),
        content: 'New question today without reply yet',
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const sessions = await parser.listSessions();
    const today = parser.buildStatsOverview(sessions, 'today', now);

    expect(today.totals.sessions).toBe(1);
    expect(today.byModel).toEqual([]);
    expect(today.sessions[0].model).toBe('unknown');
    expect(today.sessions[0].provider).toBe('Unknown');
    expect(today.sessions[0].isOrchestrator).toBe(false);
    expect(today.sessions[0].modelBreakdown).toEqual([]);
  });

  it('preserves step order when merging lagging transcript_full.jsonl without step_index', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(
      brainDir,
      'sess-no-step-index',
      [
        {
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: 'Msg 0',
        },
        {
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:05Z',
          model: 'gemini-4-neon-medium',
          content: 'Msg 1',
        },
        {
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:10Z',
          content: 'Msg 2 lagging',
        },
      ],
      [
        {
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: 'Msg 0 full',
        },
        {
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:05Z',
          model: 'gemini-4-neon-medium',
          content: 'Msg 1 full',
        },
      ]
    );

    const parser = new TranscriptParser(brainDir);
    const json = await parser.exportSession('sess-no-step-index', 'json');
    const parsed = JSON.parse(json!.content) as {
      entries: Array<{ content: string }>;
    };
    expect(parsed.entries.map((e) => e.content)).toEqual([
      'Msg 0 full',
      'Msg 1 full',
      'Msg 2 lagging',
    ]);
  });

  it('anchors missing created_at to birthtime/first timestamp and ignores invalid created_at', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const oldDate = new Date('2026-11-10T10:00:00Z');
    await createFixtureSession(brainDir, 'sess-missing-ts', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        // no created_at on early old step
        model: 'claude-sonnet-4',
        input_tokens: 9000,
        output_tokens: 1000,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T11:30:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 200,
        output_tokens: 50,
      },
    ]);
    const filePath = path.join(
      brainDir,
      'sess-missing-ts',
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    // Simulate file birthtime/mtime or old initial timestamp: note utimes sets atime/mtime;
    // when first entry lacks created_at and file mtime is today, fallbackBirthMs would be today if birthtimeMs is today,
    // so set mtime to oldDate and ensure step 1 (today) still lands in today while step 0 does not if birthtime <= oldDate.
    await fs.utimes(filePath, oldDate, oldDate);

    await createFixtureSession(brainDir, 'sess-invalid-ts', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T09:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        output_tokens: 20,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: 'not-a-valid-date',
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        output_tokens: 20,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const sessions = await parser.listSessions();
    const invalidSess = sessions.find((s) => s.sessionId === 'sess-invalid-ts');
    expect(invalidSess).toBeDefined();
    expect(Number.isNaN(Date.parse(invalidSess!.lastActiveAt))).toBe(false);
    expect(invalidSess!.lastActiveAt).toBe('2026-12-03T09:00:00Z');

    // Note: on APFS/macOS birthtimeMs stays at creation time (today) even after utimes(),
    // so test explicit invalid/missing first timestamp vs explicit old first timestamp cleanly:
    await createFixtureSession(brainDir, 'sess-old-first', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-10T10:00:00Z',
        model: 'claude-sonnet-4',
        input_tokens: 5000,
        output_tokens: 500,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        // missing created_at on step 1 inherits runningTsMs (2026-11-10), NOT stat.mtimeMs (today)
        model: 'claude-sonnet-4',
        input_tokens: 4000,
        output_tokens: 500,
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: new Date(2026, 11, 3, 11, 30, 0).toISOString(),
        model: 'gemini-4-neon-medium',
        input_tokens: 200,
        output_tokens: 50,
      },
    ]);

    const now = new Date(2026, 11, 3, 12, 0, 0);
    const allSessions = await parser.listSessions();
    const oldFirstOnly = allSessions.filter((s) => s.sessionId === 'sess-old-first');
    const today = parser.buildStatsOverview(oldFirstOnly, 'today', now);
    expect(today.totals.totalTokens).toBe(250);
    expect(today.byModel.map((m) => m.model)).toEqual(['gemini-4-neon-medium']);
  });

  it('caps oversized markdown and json exports cleanly within maxChars', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const bigText = 'X'.repeat(2000);
    const entries = Array.from({ length: 8 }, (_, idx) => ({
      step_index: idx,
      source: idx % 2 === 0 ? 'USER_EXPLICIT' : 'MODEL',
      type: idx % 2 === 0 ? 'USER_INPUT' : 'PLANNER_RESPONSE',
      created_at: '2026-12-03T10:00:00Z',
      model: idx % 2 === 1 ? 'gemini-4-neon-medium' : undefined,
      content: `${idx}:${bigText}`,
      thinking: idx % 2 === 1 ? bigText : undefined,
    }));

    await createFixtureSession(brainDir, 'sess-huge-export', entries, entries);

    const parser = new TranscriptParser(brainDir);
    const md = await parser.exportSession('sess-huge-export', 'markdown', [], 1800);
    expect(md).not.toBeNull();
    expect(md!.content.length).toBeLessThanOrEqual(1800);
    expect(md!.content).toContain('### Step 0');
    expect(md!.content).toContain('...[truncated]');
    expect(md!.content).toContain('truncated');

    const json = await parser.exportSession('sess-huge-export', 'json', [], 3500);
    expect(json).not.toBeNull();
    expect(json!.content.length).toBeLessThanOrEqual(3500);
    const parsed = JSON.parse(json!.content) as {
      truncated?: boolean;
      totalEntries?: number;
      entries: unknown[];
    };
    expect(parsed.truncated).toBe(true);
    expect(parsed.totalEntries).toBe(8);
  });

  it('truncates oversized tool_calls args in JSON export without dropping subsequent steps', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const entries = [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        content: 'Calling write_file',
        tool_calls: [
          {
            name: 'write_file',
            args: { Content: 'Z'.repeat(5000), Path: '/tmp/big.txt' },
          },
        ],
      },
      {
        step_index: 1,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-03T10:00:10Z',
        content: 'Final follow-up after tool call',
      },
    ];

    await createFixtureSession(brainDir, 'sess-big-tool-args', entries, entries);

    const parser = new TranscriptParser(brainDir);
    const json = await parser.exportSession('sess-big-tool-args', 'json', [], 3000);
    expect(json).not.toBeNull();
    expect(json!.content.length).toBeLessThanOrEqual(3000);
    const parsed = JSON.parse(json!.content) as {
      truncated?: boolean;
      entries: Array<{ step_index: number; content?: string }>;
    };
    expect(parsed.truncated).toBe(true);
    expect(parsed.entries.map((e) => e.step_index)).toEqual([0, 1]);
    expect(parsed.entries[1].content).toBe('Final follow-up after tool call');
  });

  it('keeps oversized markdown step with tool_calls within maxChars', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const entries = [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        content: 'Y'.repeat(2000),
        tool_calls: [{ name: 'write_file', args: { Path: '/tmp/a.txt' } }],
      },
      {
        step_index: 1,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-03T10:00:10Z',
        content: 'Next step',
      },
    ];

    await createFixtureSession(brainDir, 'sess-md-tools', entries, entries);
    const parser = new TranscriptParser(brainDir);
    const md = await parser.exportSession('sess-md-tools', 'markdown', [], 1200);
    expect(md).not.toBeNull();
    expect(md!.content.length).toBeLessThanOrEqual(1200);
    expect(md!.content).toContain('### Step 0');
    expect(md!.content).toContain('...[truncated]');
    expect(md!.content).toContain('**Tool Calls:** `write_file`');
  });

  it('tracks pricingFallback per model in orchestrator sessions and clears it via custom rule', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-orch-fallback', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'unlisted-planner',
        input_tokens: 1000,
        output_tokens: 200,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:05Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 500,
        output_tokens: 100,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const initial = await parser.parseSession('sess-orch-fallback');
    expect(initial).not.toBeNull();
    expect(initial!.summary.model).toBe('gemini-4-neon-medium');
    expect(initial!.summary.pricingFallback).toBe(true);
    expect(
      initial!.summary.modelBreakdown.find((m) => m.model === 'unlisted-planner')
        ?.pricingFallback
    ).toBe(true);
    expect(
      initial!.summary.modelBreakdown.find(
        (m) => m.model === 'gemini-4-neon-medium'
      )?.pricingFallback
    ).toBe(false);

    const updated = await parser.parseSession('sess-orch-fallback', [
      {
        pattern: 'unlisted-planner',
        contextLimit: 300_000,
        inputPer1M: 2,
        outputPer1M: 8,
        cacheReadPer1M: 0.2,
      },
    ]);
    expect(updated!.summary.pricingFallback).toBe(false);
    expect(
      updated!.summary.modelBreakdown.find((m) => m.model === 'unlisted-planner')
        ?.pricingFallback
    ).toBe(false);
  });

  it('recomputes windowed contextUsedTokens, contextLimit, and contextPercent in buildStatsOverview', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const now = new Date(2026, 11, 3, 12, 0, 0);
    // Multi-day orchestrator session: today uses unlisted claude-sonnet-4 (fallback limit), yesterday used gemini-4-neon (limit 1M, 500k context)
    await createFixtureSession(brainDir, 'sess-window-ctx', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: new Date(2026, 11, 3, 11, 0, 0).toISOString(),
        model: 'claude-sonnet-4',
        input_tokens: 1000,
        cache_read_tokens: 1000,
        output_tokens: 200,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-20T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 500_000,
        cache_read_tokens: 0,
        output_tokens: 100,
      },
    ]);

    // Session with only a user turn today after an older model turn
    await createFixtureSession(brainDir, 'sess-window-user-only', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-20T10:00:00Z',
        model: 'claude-sonnet-4',
        input_tokens: 50_000,
        output_tokens: 100,
      },
      {
        step_index: 1,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: new Date(2026, 11, 3, 11, 30, 0).toISOString(),
        content: 'Follow-up today',
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const sessions = await parser.listSessions();
    const today = parser.buildStatsOverview(sessions, 'today', now);

    const ctxSess = today.sessions.find((s) => s.sessionId === 'sess-window-ctx');
    expect(ctxSess?.model).toBe('claude-sonnet-4');
    expect(ctxSess?.contextUsedTokens).toBe(2000);
    expect(ctxSess?.contextLimit).toBe(FALLBACK_MODEL_RULE.contextLimit);
    expect(ctxSess?.contextPercent).toBeCloseTo(1.0, 4);

    const userOnlySess = today.sessions.find(
      (s) => s.sessionId === 'sess-window-user-only'
    );
    expect(userOnlySess?.contextUsedTokens).toBe(0);
    expect(userOnlySess?.contextPercent).toBe(0);
  });

  it('tracks assistantMessages per model excluding TOOL_RESULT turns and including untagged NOTIFY_USER', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-asst-count', [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        created_at: '2026-12-03T10:00:00Z',
        content: 'Hi',
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:05Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        output_tokens: 20,
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'TOOL_RESULT',
        created_at: '2026-12-03T10:00:06Z',
        input_tokens: 50,
        output_tokens: 0,
      },
      {
        step_index: 3,
        source: 'MODEL',
        type: 'NOTIFY_USER',
        created_at: '2026-12-03T10:00:08Z',
        content: 'Finished',
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const detail = await parser.parseSession('sess-asst-count');
    expect(detail?.summary.assistantMessages).toBe(2);
    const mb = detail?.summary.modelBreakdown.find(
      (m) => m.model === 'gemini-4-neon-medium'
    );
    expect(mb?.turns).toBe(2); // PLANNER_RESPONSE + TOOL_RESULT
    expect(mb?.assistantMessages).toBe(2); // PLANNER_RESPONSE + untagged NOTIFY_USER
  });

  it('uses the latest chronological model and contextUsedTokens in windowed orchestrator stats', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const now = new Date(2026, 11, 3, 12, 0, 0);
    // Earlier turn uses gemini-4-neon (high totalTokens, 1M limit), later turn switches to unlisted claude-sonnet-4 (low totalTokens, fallback limit)
    await createFixtureSession(brainDir, 'sess-orch-latest', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: new Date(2026, 11, 3, 10, 0, 0).toISOString(),
        model: 'gemini-4-neon-medium',
        input_tokens: 50_000,
        cache_read_tokens: 0,
        output_tokens: 5_000,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: new Date(2026, 11, 3, 11, 0, 0).toISOString(),
        model: 'claude-sonnet-4',
        input_tokens: 2_000,
        cache_read_tokens: 2_000,
        output_tokens: 100,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const sessions = await parser.listSessions();
    const allStats = parser.buildStatsOverview(sessions, 'all', now);
    const todayStats = parser.buildStatsOverview(sessions, 'today', now);

    const allSess = allStats.sessions[0];
    const todaySess = todayStats.sessions[0];
    expect(allSess.model).toBe('claude-sonnet-4');
    expect(todaySess.model).toBe('claude-sonnet-4');
    expect(todaySess.provider).toBe('Anthropic');
    expect(todaySess.contextUsedTokens).toBe(4_000);
    expect(todaySess.contextLimit).toBe(FALLBACK_MODEL_RULE.contextLimit);
    expect(todaySess.contextPercent).toBeCloseTo(2.0, 4);
  });

  it('evicts cached session when transcript.jsonl is deleted while folder remains', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-evict-file', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        output_tokens: 20,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    expect(await parser.parseSession('sess-evict-file')).not.toBeNull();

    // Remove transcript.jsonl but leave the session directory intact
    await fs.rm(
      path.join(
        brainDir,
        'sess-evict-file',
        '.system_generated',
        'logs',
        'transcript.jsonl'
      )
    );
    expect(await parser.parseSession('sess-evict-file')).toBeNull();
    // Internal cache should no longer retain the evicted entry
    const internalCache = (
      parser as unknown as { summaryCache: Map<string, unknown> }
    ).summaryCache;
    expect(internalCache.has('sess-evict-file')).toBe(false);
  });

  it('attributes 0-token NOTIFY_USER before first model turn in window without inflating turns', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const now = new Date(2026, 11, 3, 12, 0, 0);
    await createFixtureSession(brainDir, 'sess-notify-window', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-20T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 500,
        output_tokens: 100,
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'NOTIFY_USER',
        created_at: new Date(2026, 11, 3, 11, 0, 0).toISOString(),
        model: 'gemini-4-neon-medium',
        content: 'Heads up before next turn',
      },
      {
        step_index: 2,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: new Date(2026, 11, 3, 11, 5, 0).toISOString(),
        model: 'gemini-4-neon-medium',
        input_tokens: 200,
        output_tokens: 50,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const sessions = await parser.listSessions();
    const today = parser.buildStatsOverview(sessions, 'today', now);
    const mb = today.sessions[0].modelBreakdown.find(
      (m) => m.model === 'gemini-4-neon-medium'
    );
    expect(mb?.turns).toBe(1);
    expect(mb?.assistantMessages).toBe(2);
    expect(today.sessions[0].assistantMessages).toBe(2);
  });

  it('uses listSessions TTL cache and invalidates when a new session folder appears', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-ttl-1', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        output_tokens: 20,
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const first = await parser.listSessions([], { maxAgeMs: 5000 });
    expect(first.map((s) => s.sessionId)).toEqual(['sess-ttl-1']);

    // Mutate existing session transcript within TTL: cached list returns old token count,
    // while refreshSessionSummary reads live file.
    await createFixtureSession(brainDir, 'sess-ttl-1', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 999,
        output_tokens: 20,
      },
    ]);
    const cachedWithinTtl = await parser.listSessions([], { maxAgeMs: 5000 });
    expect(cachedWithinTtl[0].inputTokens).toBe(100);

    const refreshed = await parser.refreshSessionSummary('sess-ttl-1');
    expect(refreshed?.inputTokens).toBe(999);

    // Creating a new session folder changes brainDir mtime and invalidates listCache
    // (ensure directory mtime advances cleanly even on coarse filesystems)
    const beforeStat = await fs.stat(brainDir);
    await createFixtureSession(brainDir, 'sess-ttl-2', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T11:00:00Z',
        model: 'claude-sonnet-4',
        input_tokens: 200,
        output_tokens: 50,
      },
    ]);
    const afterStat = await fs.stat(brainDir);
    if (afterStat.mtimeMs === beforeStat.mtimeMs) {
      const bump = new Date(afterStat.mtimeMs + 2000);
      await fs.utimes(brainDir, bump, bump);
    }

    const invalidated = await parser.listSessions([], { maxAgeMs: 5000 });
    expect(invalidated.map((s) => s.sessionId)).toEqual([
      'sess-ttl-2',
      'sess-ttl-1',
    ]);
  });

  it('bounds oversized fields in streaming export', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const megaContent = 'M'.repeat(20_000);
    await createFixtureSession(
      brainDir,
      'sess-stream-bound',
      [
        {
          step_index: 0,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:00Z',
          model: 'gemini-4-neon-medium',
          content: megaContent,
        },
      ],
      [
        {
          step_index: 0,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:00Z',
          model: 'gemini-4-neon-medium',
          content: megaContent,
        },
      ]
    );

    const parser = new TranscriptParser(brainDir);
    const md = await parser.exportSession('sess-stream-bound', 'markdown', [], 5000);
    expect(md).not.toBeNull();
    expect(md!.content.length).toBeLessThanOrEqual(5000);
    expect(md!.content).toContain('...[truncated]');
  });

  it('adds reasoningTokensEst from 0-token NOTIFY_USER to existing modelBreakdown entry', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-notify-think', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'gemini-4-neon-medium',
        input_tokens: 100,
        output_tokens: 20,
        thinking: 'abcd'.repeat(5), // 20 chars -> 5 est tokens
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'NOTIFY_USER',
        created_at: '2026-12-03T10:00:05Z',
        model: 'gemini-4-neon-medium',
        thinking: 'abcd'.repeat(10), // 40 chars -> 10 est tokens
        content: 'Note to user',
      },
    ]);

    const parser = new TranscriptParser(brainDir);
    const detail = await parser.parseSession('sess-notify-think');
    expect(detail?.summary.reasoningTokensEst).toBe(15);
    const mb = detail?.summary.modelBreakdown.find(
      (m) => m.model === 'gemini-4-neon-medium'
    );
    expect(mb?.turns).toBe(1);
    expect(mb?.assistantMessages).toBe(2);
    expect(mb?.reasoningTokensEst).toBe(15);
  });

  it('truncates oversized content, thinking, and toolCalls args in getMessageDetail', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(
      brainDir,
      'sess-detail-cap',
      [
        {
          step_index: 0,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:00Z',
          model: 'gemini-4-neon-medium',
          content: 'short',
        },
      ],
      [
        {
          step_index: 0,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:00Z',
          model: 'gemini-4-neon-medium',
          content: 'C'.repeat(500),
          thinking: 'T'.repeat(500),
          tool_calls: [{ name: 'read_file', args: { body: 'A'.repeat(500) } }],
        },
      ]
    );

    const parser = new TranscriptParser(brainDir);
    const msg = await parser.getMessageDetail('sess-detail-cap', 0, 120);
    expect(msg).not.toBeNull();
    expect(msg!.content.length).toBeLessThanOrEqual(120);
    expect(msg!.content).toContain('...[truncated]');
    expect(msg!.thinking.length).toBeLessThanOrEqual(120);
    expect(msg!.thinking).toContain('...[truncated]');
    const argBody = msg!.toolCalls[0].args.body as string;
    expect(argBody.length).toBeLessThanOrEqual(120);
    expect(argBody).toContain('...[truncated]');
  });

  it('does not pollute listCache when refreshSessionSummary uses different customRules', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(brainDir, 'sess-rules-iso', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-03T10:00:00Z',
        model: 'custom-target-model',
        input_tokens: 1_000_000,
        output_tokens: 0,
      },
    ]);

    const rulesA = [
      {
        pattern: 'custom-target-model',
        contextLimit: 500_000,
        inputPer1M: 2.0,
        outputPer1M: 0,
        cacheReadPer1M: 0,
      },
    ];
    const rulesB = [
      {
        pattern: 'custom-target-model',
        contextLimit: 500_000,
        inputPer1M: 9.0,
        outputPer1M: 0,
        cacheReadPer1M: 0,
      },
    ];

    const parser = new TranscriptParser(brainDir);
    const listA = await parser.listSessions(rulesA, { maxAgeMs: 5000 });
    expect(listA[0].estimatedCostUsd).toBeCloseTo(2.0, 5);

    const refreshedB = await parser.refreshSessionSummary('sess-rules-iso', rulesB);
    expect(refreshedB?.estimatedCostUsd).toBeCloseTo(9.0, 5);

    // listCache for rulesA must remain unpolluted by rulesB
    const listAAgain = await parser.listSessions(rulesA, { maxAgeMs: 5000 });
    expect(listAAgain[0].estimatedCostUsd).toBeCloseTo(2.0, 5);
  });

  it('anchors missing first created_at to first valid entry timestamp, avoids messagesCache on export, tracks windowed toolCalls/stepCount/modelSwitches, and preserves array args', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const now = new Date(2026, 11, 3, 12, 0, 0);
    await createFixtureSession(
      brainDir,
      'sess-anchor-old',
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          // missing created_at on step 0: should anchor to step 1's timestamp (2026-11-10), NOT stat.birthtimeMs (today)
          content: 'Old undated prompt',
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-11-10T10:00:00Z',
          model: 'claude-sonnet-4',
          input_tokens: 5000,
          output_tokens: 100,
          tool_calls: [{ name: 'old_tool', args: ['a', 'b'] as unknown as Record<string, unknown> }],
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: new Date(2026, 11, 3, 11, 0, 0).toISOString(),
          model: 'gemini-4-neon-medium',
          input_tokens: 200,
          output_tokens: 50,
          tool_calls: [{ name: 't1', args: { k: 'v' } }, { name: 't2', args: { k: 'v2' } }],
        },
        {
          step_index: 3,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: new Date(2026, 11, 3, 11, 5, 0).toISOString(),
          model: 'claude-sonnet-4',
          input_tokens: 300,
          output_tokens: 60,
        },
      ],
      [
        {
          step_index: 0,
          source: 'USER_EXPLICIT',
          type: 'USER_INPUT',
          content: 'Old undated prompt',
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-11-10T10:00:00Z',
          model: 'claude-sonnet-4',
          content: 'X'.repeat(500),
          tool_calls: [{ name: 'old_tool', args: ['a', 'b'] as unknown as Record<string, unknown> }],
        },
      ]
    );

    const parser = new TranscriptParser(brainDir);
    const sessions = await parser.listSessions();
    expect(sessions[0].createdAt).toBe('2026-11-10T10:00:00Z');

    const today = parser.buildStatsOverview(sessions, 'today', now);
    expect(today.sessions[0].userMessages).toBe(0); // step 0 stayed in 2026-11-10
    expect(today.sessions[0].toolCalls).toBe(2);
    expect(today.sessions[0].stepCount).toBe(2);
    expect(today.sessions[0].modelSwitches).toBe(1);

    // Export must not populate messagesCache
    const exported = await parser.exportSession('sess-anchor-old', 'json', [], 1400);
    expect(exported).not.toBeNull();
    const internalMsgsCache = (
      parser as unknown as { messagesCache: Map<string, unknown> }
    ).messagesCache;
    expect(internalMsgsCache.has('sess-anchor-old')).toBe(false);

    // Array args in tool_calls must remain an array when truncated
    const parsedExport = JSON.parse(exported!.content) as {
      entries: Array<{ tool_calls?: Array<{ args: unknown }> }>;
    };
    const withTools = parsedExport.entries.find((e) => e.tool_calls?.length);
    if (withTools) {
      expect(Array.isArray(withTools.tool_calls![0].args)).toBe(true);
    }
  });

  it('handles non-string content/thinking and JSON array lines safely without throwing', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    const weirdEntry = {
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: '2026-12-03T10:00:00Z',
      model: 'gemini-4-neon-medium',
      content: 12345 as unknown as string,
      thinking: { nested: true } as unknown as string,
    };

    await createFixtureSession(
      brainDir,
      'sess-nonstring',
      [
        '[1, 2, 3]',
        weirdEntry,
      ],
      [weirdEntry]
    );

    const parser = new TranscriptParser(brainDir);
    const detail = await parser.parseSession('sess-nonstring');
    expect(detail).not.toBeNull();
    expect(detail!.summary.stepCount).toBe(1);
    expect(detail!.messages[0].contentPreview).toBe('');

    const msg = await parser.getMessageDetail('sess-nonstring', 0);
    expect(msg).not.toBeNull();
    expect(msg!.content).toBe('');
    expect(msg!.thinking).toBe('');

    const md = await parser.exportSession('sess-nonstring', 'markdown');
    expect(md).not.toBeNull();
    expect(md!.content).toContain('### Step 0');
  });

  it('tracks trimmed flag accurately in readJsonlStreamBounded and enforces truncated: true on JSON export', async () => {
    const brainDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-brain-'));
    tempDirs.push(brainDir);

    await createFixtureSession(
      brainDir,
      'sess-bounded-flag',
      [
        {
          step_index: 0,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:00Z',
          model: 'gemini-4-neon-medium',
          content: 'A'.repeat(200),
        },
        {
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:05Z',
          model: 'gemini-4-neon-medium',
          content: 'B'.repeat(200),
        },
        {
          step_index: 2,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:00:10Z',
          model: 'gemini-4-neon-medium',
          content: 'C'.repeat(50),
        },
      ]
    );

    const compactPath = path.join(
      brainDir,
      'sess-bounded-flag',
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );

    const untrimmed = await readJsonlStreamBounded(compactPath, 500);
    expect(untrimmed.trimmed).toBe(false);
    expect(untrimmed.entries).toHaveLength(3);

    const trimmed = await readJsonlStreamBounded(compactPath, 100);
    expect(trimmed.trimmed).toBe(true);
    expect(trimmed.entries[0].content).toContain('...[truncated]');

    const parser = new TranscriptParser(brainDir);
    const json = await parser.exportSession('sess-bounded-flag', 'json', [], 1200);
    expect(json).not.toBeNull();
    const parsed = JSON.parse(json!.content) as { truncated?: boolean };
    expect(parsed.truncated).toBe(true);
  });
});
