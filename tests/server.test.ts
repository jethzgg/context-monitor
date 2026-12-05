import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_URI, createContextMonitorServer } from '../src/server/server.js';
import { SettingsStore } from '../src/server/settingsStore.js';
import { TranscriptParser } from '../src/server/transcriptParser.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.map((d) => fs.rm(d, { recursive: true, force: true }))
  );
  tempDirs.length = 0;
});

async function setupServerWithFixtures() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-server-'));
  tempDirs.push(root);
  const brainDir = path.join(root, 'brain');
  const dataDir = path.join(root, 'data');

  const logsA = path.join(brainDir, '1111aaaa-2222-3333-4444-555566667777', '.system_generated', 'logs');
  const logsB = path.join(brainDir, '9999bbbb-2222-3333-4444-555566667777', '.system_generated', 'logs');
  await fs.mkdir(logsA, { recursive: true });
  await fs.mkdir(logsB, { recursive: true });

  await fs.writeFile(
    path.join(logsA, 'transcript.jsonl'),
    JSON.stringify({
      step_index: 0,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-03T10:00:00Z',
      model: 'gemini-4-neon-medium',
      input_tokens: 1000,
      output_tokens: 200,
      cache_read_tokens: 500,
    }) + '\n',
    'utf8'
  );

  await fs.writeFile(
    path.join(logsB, 'transcript.jsonl'),
    JSON.stringify({
      step_index: 0,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-03T12:00:00Z',
      model: 'claude-sonnet-4',
      input_tokens: 2000,
      output_tokens: 400,
      cache_read_tokens: 1000,
    }) + '\n',
    'utf8'
  );

  const uiHtmlPath = path.join(root, 'index.html');
  await fs.writeFile(
    uiHtmlPath,
    '<!doctype html><html><body>context-monitor-ui</body></html>',
    'utf8'
  );

  const server = createContextMonitorServer({
    parser: new TranscriptParser(brainDir),
    settingsStore: new SettingsStore(dataDir),
    uiHtmlPath,
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return { client, server, brainDir, dataDir };
}

describe('MCP server tools', () => {
  it('resolves session prefix in open_context_monitor and omits unused summary', async () => {
    const { client, dataDir } = await setupServerWithFixtures();

    const res = await client.callTool({
      name: 'open_context_monitor',
      arguments: { sessionId: '1111aaaa' },
    });

    const structured = res.structuredContent as Record<string, unknown>;
    expect(structured.view).toBe('side-pane');
    expect(structured.sessionId).toBe('1111aaaa-2222-3333-4444-555566667777');
    expect('summary' in structured).toBe(false);

    // Must not write debug_meta.jsonl
    const debugExists = await fs
      .access(path.join(dataDir, 'debug_meta.jsonl'))
      .then(() => true)
      .catch(() => false);
    expect(debugExists).toBe(false);
  });

  it('falls back to latest session in app_get_session when requested session was deleted', async () => {
    const { client, dataDir } = await setupServerWithFixtures();

    const res = await client.callTool({
      name: 'app_get_session',
      arguments: { sessionId: 'deleted-session-id' },
    });

    const structured = res.structuredContent as {
      detail: { summary: { sessionId: string } } | null;
      sessions: Array<{ sessionId: string }>;
    };
    expect(structured.detail?.summary.sessionId).toBe(
      '9999bbbb-2222-3333-4444-555566667777'
    );
    expect(structured.sessions.length).toBe(2);

    const debugExists = await fs
      .access(path.join(dataDir, 'debug_meta.jsonl'))
      .then(() => true)
      .catch(() => false);
    expect(debugExists).toBe(false);
  });

  it('returns settings without unused defaultModels payload', async () => {
    const { client } = await setupServerWithFixtures();

    const res = await client.callTool({
      name: 'app_get_settings',
      arguments: {},
    });

    const structured = res.structuredContent as Record<string, unknown>;
    expect(structured.settings).toBeDefined();
    expect('defaultModels' in structured).toBe(false);
  });

  it('serves UI resource with mcp-app mimeType', async () => {
    const { client } = await setupServerWithFixtures();
    const res = await client.readResource({ uri: APP_URI });
    expect(res.contents[0].mimeType).toBe('text/html;profile=mcp-app');
    expect((res.contents[0] as { text: string }).text).toContain(
      'context-monitor-ui'
    );
  });

  it('returns get_context_status overview without sessions array', async () => {
    const { client } = await setupServerWithFixtures();
    const res = await client.callTool({
      name: 'get_context_status',
      arguments: { range: 'all' },
    });
    const structured = res.structuredContent as {
      session: { sessionId: string } | null;
      overview?: {
        range: string;
        totals: { sessions: number };
        byModel: unknown[];
        sessions?: unknown;
      };
    };
    expect(structured.session?.sessionId).toBe(
      '9999bbbb-2222-3333-4444-555566667777'
    );
    expect(structured.overview?.totals.sessions).toBe(2);
    expect(structured.overview?.byModel.length).toBe(2);
    expect('sessions' in (structured.overview ?? {})).toBe(false);
  });

  it('supports open_token_stats, app_get_message_detail, app_export_session, and app_save_settings', async () => {
    const { client } = await setupServerWithFixtures();

    const statsRes = await client.callTool({
      name: 'open_token_stats',
      arguments: { range: '30d' },
    });
    expect((statsRes.structuredContent as Record<string, unknown>).view).toBe(
      'stats'
    );

    const msgRes = await client.callTool({
      name: 'app_get_message_detail',
      arguments: {
        sessionId: '1111aaaa-2222-3333-4444-555566667777',
        stepIndex: 0,
      },
    });
    expect(
      (msgRes.structuredContent as { message: { model: string } | null }).message
        ?.model
    ).toBe('gemini-4-neon-medium');

    const expRes = await client.callTool({
      name: 'app_export_session',
      arguments: {
        sessionId: '1111aaaa-2222-3333-4444-555566667777',
        format: 'markdown',
      },
    });
    expect(
      (expRes.structuredContent as { filename: string }).filename
    ).toBe('session-1111aaaa.md');

    const saveRes = await client.callTool({
      name: 'app_save_settings',
      arguments: {
        settings: {
          language: 'en',
          paused: true,
        },
      },
    });
    const saved = (
      saveRes.structuredContent as { settings: { language: string; paused: boolean } }
    ).settings;
    expect(saved.language).toBe('en');
    expect(saved.paused).toBe(true);
  });

  it('rejects an excessive refresh interval at the MCP input boundary', async () => {
    const { client } = await setupServerWithFixtures();

    const res = await client.callTool({
      name: 'app_save_settings',
      arguments: { settings: { refreshIntervalMs: 3_000_000_000 } },
    });

    expect(res.isError).toBe(true);
    const current = await client.callTool({
      name: 'app_get_settings',
      arguments: {},
    });
    expect(
      (current.structuredContent as { settings: { refreshIntervalMs: number } })
        .settings.refreshIntervalMs
    ).toBe(3000);
  });

  it('rejects negative prices or non-positive contextLimit in customModels at the MCP boundary', async () => {
    const { client } = await setupServerWithFixtures();

    const badPrice = await client.callTool({
      name: 'app_save_settings',
      arguments: {
        settings: {
          customModels: [
            {
              pattern: 'gemini-4-neon',
              contextLimit: 1_000_000,
              inputPer1M: -1,
              outputPer1M: 10,
              cacheReadPer1M: 0.1,
            },
          ],
        },
      },
    });
    expect(badPrice.isError).toBe(true);

    const badLimit = await client.callTool({
      name: 'app_save_settings',
      arguments: {
        settings: {
          customModels: [
            {
              pattern: 'gemini-4-neon',
              contextLimit: 0,
              inputPer1M: 1,
              outputPer1M: 10,
              cacheReadPer1M: 0.1,
            },
          ],
        },
      },
    });
    expect(badLimit.isError).toBe(true);

    const fractionalLimit = await client.callTool({
      name: 'app_save_settings',
      arguments: {
        settings: {
          customModels: [
            {
              pattern: 'gemini-4-neon',
              contextLimit: 0.5,
              inputPer1M: 1,
              outputPer1M: 10,
              cacheReadPer1M: 0.1,
            },
          ],
        },
      },
    });
    expect(fractionalLimit.isError).toBe(true);
  });

  it('returns overview and settings in app_list_sessions without redundant sessions array', async () => {
    const { client } = await setupServerWithFixtures();
    const res = await client.callTool({
      name: 'app_list_sessions',
      arguments: { range: 'all' },
    });
    const structured = res.structuredContent as Record<string, unknown>;
    expect(structured.overview).toBeDefined();
    expect(structured.settings).toBeDefined();
    expect(typeof structured.revisionKey).toBe('string');
    expect('sessions' in structured).toBe(false);

    const unchangedRes = await client.callTool({
      name: 'app_list_sessions',
      arguments: { range: 'all', knownKey: structured.revisionKey },
    });
    const unchangedStructured = unchangedRes.structuredContent as Record<
      string,
      unknown
    >;
    expect(unchangedStructured.unchanged).toBe(true);
    expect('overview' in unchangedStructured).toBe(false);
  });

  it('returns unchanged fast path in app_get_session when knownKey matches', async () => {
    const { client } = await setupServerWithFixtures();
    const first = await client.callTool({
      name: 'app_get_session',
      arguments: {},
    });
    const firstStructured = first.structuredContent as Record<string, unknown>;
    expect(firstStructured.detail).toBeDefined();
    expect(typeof firstStructured.revisionKey).toBe('string');

    const second = await client.callTool({
      name: 'app_get_session',
      arguments: { knownKey: firstStructured.revisionKey },
    });
    const secondStructured = second.structuredContent as Record<string, unknown>;
    expect(secondStructured.unchanged).toBe(true);
    expect('detail' in secondStructured).toBe(false);
  });

  it('reports configured brainDir and structuredContent when no sessions exist', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-empty-'));
    tempDirs.push(root);
    const emptyBrain = path.join(root, 'custom-brain');
    const dataDir = path.join(root, 'data');
    const uiHtmlPath = path.join(root, 'index.html');
    await fs.mkdir(emptyBrain, { recursive: true });
    await fs.writeFile(uiHtmlPath, '<html></html>', 'utf8');

    const server = createContextMonitorServer({
      parser: new TranscriptParser(emptyBrain),
      settingsStore: new SettingsStore(dataDir),
      uiHtmlPath,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-empty', version: '1.0.0' });
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    const res = await client.callTool({
      name: 'get_context_status',
      arguments: {},
    });
    const text = (res.content as Array<{ text: string }>)[0].text;
    expect(text).toContain(emptyBrain);
    expect(res.structuredContent).toEqual({ session: null });
  });

  it('falls back cleanly and prunes sessions when latest session transcript.jsonl is deleted while folder remains', async () => {
    const { client, brainDir } = await setupServerWithFixtures();

    // Warm listCache via first call (9999bbbb is latest, 1111aaaa is older)
    const first = await client.callTool({
      name: 'app_get_session',
      arguments: {},
    });
    expect(
      (first.structuredContent as { detail: { summary: { sessionId: string } } })
        .detail.summary.sessionId
    ).toBe('9999bbbb-2222-3333-4444-555566667777');

    // Delete latest session's transcript.jsonl while keeping its directory intact
    await fs.rm(
      path.join(
        brainDir,
        '9999bbbb-2222-3333-4444-555566667777',
        '.system_generated',
        'logs',
        'transcript.jsonl'
      )
    );

    const next = await client.callTool({
      name: 'app_get_session',
      arguments: {},
    });
    const nextStructured = next.structuredContent as {
      detail: { summary: { sessionId: string } } | null;
      sessions: Array<{ sessionId: string }>;
    };
    expect(nextStructured.detail?.summary.sessionId).toBe(
      '1111aaaa-2222-3333-4444-555566667777'
    );
    expect(nextStructured.sessions.map((s) => s.sessionId)).toEqual([
      '1111aaaa-2222-3333-4444-555566667777',
    ]);
  });
});
