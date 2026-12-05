import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_CONTEXT_LIMIT,
  MAX_CUSTOM_MODELS,
  MAX_MODEL_PATTERN_LENGTH,
  MAX_PRICE_PER_1M,
  type ModelPricingRule,
  type PluginSettings,
} from '../shared/types.js';

export const MIN_REFRESH_INTERVAL_MS = 1000;
export const MAX_REFRESH_INTERVAL_MS = 3_600_000;

export const DEFAULT_SETTINGS: PluginSettings = {
  language: 'vi',
  refreshIntervalMs: 3000,
  paused: false,
  customModels: [],
};

function defaultSettings(): PluginSettings {
  return { ...DEFAULT_SETTINGS, customModels: [] };
}

function isValidRefreshInterval(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= MIN_REFRESH_INTERVAL_MS &&
    value <= MAX_REFRESH_INTERVAL_MS
  );
}

export function resolveDataDir(cliArgs: string[] = process.argv.slice(2)): string {
  for (let i = 0; i < cliArgs.length; i++) {
    const arg = cliArgs[i];
    if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length);
      if (value) return value;
    }
    if (arg === '--data-dir' && cliArgs[i + 1]) {
      return cliArgs[i + 1];
    }
  }
  return (
    process.env.CONTEXT_MONITOR_DATA_DIR ||
    path.join(os.homedir(), '.gemini', 'config', 'plugins', 'context-monitor', 'data')
  );
}

function sanitizeCustomModels(raw: unknown): ModelPricingRule[] {
  if (!Array.isArray(raw)) return [];
  const result: ModelPricingRule[] = [];
  for (const item of raw) {
    if (result.length >= MAX_CUSTOM_MODELS) break;
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const pattern =
      typeof obj.pattern === 'string'
        ? obj.pattern.trim().slice(0, MAX_MODEL_PATTERN_LENGTH)
        : '';
    if (!pattern) continue;
    result.push({
      pattern,
      contextLimit:
        typeof obj.contextLimit === 'number' &&
        Number.isFinite(obj.contextLimit) &&
        obj.contextLimit >= 1
          ? Math.min(Math.round(obj.contextLimit), MAX_CONTEXT_LIMIT)
          : 200_000,
      inputPer1M:
        typeof obj.inputPer1M === 'number' &&
        Number.isFinite(obj.inputPer1M) &&
        obj.inputPer1M >= 0
          ? Math.min(obj.inputPer1M, MAX_PRICE_PER_1M)
          : 0,
      outputPer1M:
        typeof obj.outputPer1M === 'number' &&
        Number.isFinite(obj.outputPer1M) &&
        obj.outputPer1M >= 0
          ? Math.min(obj.outputPer1M, MAX_PRICE_PER_1M)
          : 0,
      cacheReadPer1M:
        typeof obj.cacheReadPer1M === 'number' &&
        Number.isFinite(obj.cacheReadPer1M) &&
        obj.cacheReadPer1M >= 0
          ? Math.min(obj.cacheReadPer1M, MAX_PRICE_PER_1M)
          : 0,
    });
  }
  return result;
}

export class SettingsStore {
  private readonly filePath: string;
  private writeChain: Promise<unknown> = Promise.resolve();
  private tmpSeq = 0;

  constructor(private readonly dataDir: string) {
    this.filePath = path.join(dataDir, 'settings.json');
  }

  async load(): Promise<PluginSettings> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return defaultSettings();
      }
      throw err;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      try {
        await fs.rename(this.filePath, `${this.filePath}.bad`);
      } catch (renameErr) {
        if ((renameErr as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw renameErr;
        }
      }
      return defaultSettings();
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaultSettings();
    }
    const settings = parsed as Record<string, unknown>;
    return {
      language: settings.language === 'en' ? 'en' : 'vi',
      refreshIntervalMs: isValidRefreshInterval(settings.refreshIntervalMs)
        ? settings.refreshIntervalMs
        : DEFAULT_SETTINGS.refreshIntervalMs,
      paused: typeof settings.paused === 'boolean' ? settings.paused : false,
      customModels: sanitizeCustomModels(settings.customModels),
    };
  }

  async save(partial: Partial<PluginSettings>): Promise<PluginSettings> {
    const run = this.writeChain.then(() => this.saveInternal(partial));
    this.writeChain = run.catch(() => {});
    return run;
  }

  private async saveInternal(
    partial: Partial<PluginSettings>
  ): Promise<PluginSettings> {
    const current = await this.load();
    const next: PluginSettings = {
      language:
        partial.language === 'en' || partial.language === 'vi'
          ? partial.language
          : current.language,
      refreshIntervalMs: isValidRefreshInterval(partial.refreshIntervalMs)
        ? partial.refreshIntervalMs
        : current.refreshIntervalMs,
      paused:
        typeof partial.paused === 'boolean' ? partial.paused : current.paused,
      customModels:
        partial.customModels !== undefined
          ? sanitizeCustomModels(partial.customModels)
          : current.customModels,
    };

    await fs.mkdir(this.dataDir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.${++this.tmpSeq}.tmp`;
    try {
      await fs.writeFile(tmpPath, JSON.stringify(next, null, 2), 'utf8');
      await fs.rename(tmpPath, this.filePath);
    } catch (err) {
      await fs.rm(tmpPath, { force: true }).catch(() => {});
      throw err;
    }
    return next;
  }
}
