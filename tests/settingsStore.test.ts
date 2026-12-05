import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_REFRESH_INTERVAL_MS,
  resolveDataDir,
  SettingsStore,
} from '../src/server/settingsStore.js';
import {
  MAX_CONTEXT_LIMIT,
  MAX_CUSTOM_MODELS,
  MAX_MODEL_PATTERN_LENGTH,
  MAX_PRICE_PER_1M,
} from '../src/shared/types.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.map((d) => fs.rm(d, { recursive: true, force: true }))
  );
  tempDirs.length = 0;
});

describe('SettingsStore', () => {
  it('returns defaults when file does not exist', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-settings-'));
    tempDirs.push(dir);
    const store = new SettingsStore(dir);
    const loaded = await store.load();
    expect(loaded.language).toBe('vi');
    expect(loaded.refreshIntervalMs).toBe(3000);
    expect(loaded.paused).toBe(false);
    expect(loaded.customModels).toEqual([]);
  });

  it('persists partial updates atomically without leaving tmp files', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-settings-'));
    tempDirs.push(dir);
    const store1 = new SettingsStore(dir);
    await store1.save({ language: 'en', paused: true });

    const files = await fs.readdir(dir);
    expect(files).toEqual(['settings.json']);

    const store2 = new SettingsStore(dir);
    const loaded = await store2.load();
    expect(loaded.language).toBe('en');
    expect(loaded.paused).toBe(true);
    expect(loaded.refreshIntervalMs).toBe(3000);
  });

  it('serializes concurrent saves without lost updates or ENOENT', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-settings-'));
    tempDirs.push(dir);
    const store = new SettingsStore(dir);

    await Promise.all([
      store.save({ language: 'en' }),
      store.save({ paused: true }),
      store.save({ refreshIntervalMs: 5000 }),
    ]);

    const files = await fs.readdir(dir);
    expect(files).toEqual(['settings.json']);

    const loaded = await store.load();
    expect(loaded.language).toBe('en');
    expect(loaded.paused).toBe(true);
    expect(loaded.refreshIntervalMs).toBe(5000);
  });

  it('sanitizes invalid custom model rules and intervals', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-settings-'));
    tempDirs.push(dir);
    const store = new SettingsStore(dir);

    const saved = await store.save({
      refreshIntervalMs: 100,
      customModels: [
        {
          pattern: '   ',
          contextLimit: 100_000,
          inputPer1M: 1,
          outputPer1M: 2,
          cacheReadPer1M: 0.1,
        },
        {
          pattern: ' my-model ',
          contextLimit: -50,
          inputPer1M: -1,
          outputPer1M: Number.NaN,
          cacheReadPer1M: 0.125,
        },
      ],
    });

    expect(saved.refreshIntervalMs).toBe(3000);
    expect(saved.customModels).toEqual([
      {
        pattern: 'my-model',
        contextLimit: 200_000,
        inputPer1M: 0,
        outputPer1M: 0,
        cacheReadPer1M: 0.125,
      },
    ]);
  });

  it('backs up a corrupted settings file before overwriting it', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-settings-'));
    tempDirs.push(dir);
    const corrupted = '{ "customModels": [{ "pattern": "my-model" }], }';
    await fs.writeFile(path.join(dir, 'settings.json'), corrupted, 'utf8');
    const store = new SettingsStore(dir);

    await store.save({ paused: true });

    const backup = await fs.readFile(path.join(dir, 'settings.json.bad'), 'utf8');
    expect(backup).toBe(corrupted);
    const loaded = await store.load();
    expect(loaded.paused).toBe(true);
  });

  it('handles concurrent loads on a corrupted settings file without ENOENT', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-settings-'));
    tempDirs.push(dir);
    const corrupted = '{ invalid json';
    await fs.writeFile(path.join(dir, 'settings.json'), corrupted, 'utf8');
    const store = new SettingsStore(dir);

    const [a, b] = await Promise.all([store.load(), store.load()]);
    expect(a.language).toBe('vi');
    expect(b.language).toBe('vi');
    expect(await fs.readFile(path.join(dir, 'settings.json.bad'), 'utf8')).toBe(
      corrupted
    );
  });

  it('rejects refresh intervals above the maximum', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-settings-'));
    tempDirs.push(dir);
    await fs.writeFile(
      path.join(dir, 'settings.json'),
      JSON.stringify({ refreshIntervalMs: 3_000_000_000 }),
      'utf8'
    );
    const store = new SettingsStore(dir);

    expect((await store.load()).refreshIntervalMs).toBe(3000);
    const saved = await store.save({ refreshIntervalMs: MAX_REFRESH_INTERVAL_MS + 1 });
    expect(saved.refreshIntervalMs).toBe(3000);
    const ok = await store.save({ refreshIntervalMs: MAX_REFRESH_INTERVAL_MS });
    expect(ok.refreshIntervalMs).toBe(MAX_REFRESH_INTERVAL_MS);
  });

  it('resolves data dir from CLI flags or environment variable', () => {
    expect(resolveDataDir(['--data-dir=/tmp/x'])).toBe('/tmp/x');
    expect(resolveDataDir(['--data-dir', '/tmp/y'])).toBe('/tmp/y');

    const prev = process.env.CONTEXT_MONITOR_DATA_DIR;
    process.env.CONTEXT_MONITOR_DATA_DIR = '/tmp/env-dir';
    try {
      expect(resolveDataDir([])).toBe('/tmp/env-dir');
    } finally {
      if (prev === undefined) {
        delete process.env.CONTEXT_MONITOR_DATA_DIR;
      } else {
        process.env.CONTEXT_MONITOR_DATA_DIR = prev;
      }
    }
  });

  it('enforces upper bounds on customModels loaded from disk', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-settings-'));
    tempDirs.push(dir);
    const overLimitRules = Array.from(
      { length: MAX_CUSTOM_MODELS + 10 },
      (_, idx) => ({
        pattern: `${'x'.repeat(MAX_MODEL_PATTERN_LENGTH + 20)}-${idx}`,
        contextLimit: MAX_CONTEXT_LIMIT + 1000,
        inputPer1M: MAX_PRICE_PER_1M + 50,
        outputPer1M: MAX_PRICE_PER_1M + 100,
        cacheReadPer1M: MAX_PRICE_PER_1M + 10,
      })
    );
    await fs.writeFile(
      path.join(dir, 'settings.json'),
      JSON.stringify({ customModels: overLimitRules }),
      'utf8'
    );

    const store = new SettingsStore(dir);
    const loaded = await store.load();
    expect(loaded.customModels).toHaveLength(MAX_CUSTOM_MODELS);
    expect(loaded.customModels[0].pattern).toHaveLength(MAX_MODEL_PATTERN_LENGTH);
    expect(loaded.customModels[0].contextLimit).toBe(MAX_CONTEXT_LIMIT);
    expect(loaded.customModels[0].inputPer1M).toBe(MAX_PRICE_PER_1M);
    expect(loaded.customModels[0].outputPer1M).toBe(MAX_PRICE_PER_1M);
    expect(loaded.customModels[0].cacheReadPer1M).toBe(MAX_PRICE_PER_1M);
  });
});
