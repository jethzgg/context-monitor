import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { SessionSummary } from '../shared/types.js';

export interface RawToolCall {
  name?: string;
  args?: Record<string, unknown>;
}

export interface RawTranscriptEntry {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  content?: string;
  model?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
  thinking?: string;
  tool_calls?: RawToolCall[];
  truncated_fields?: string[];
}

export const MAX_EXPORT_CHARS = 4_000_000;

/**
 * Parses a single JSONL transcript line, returning null on blank or malformed lines.
 */
export function parseJsonlLine(line: string): RawTranscriptEntry | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as RawTranscriptEntry;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/**
 * Streams a JSONL transcript file line-by-line to avoid loading huge files as one string.
 */
export async function readJsonlStream(
  filePath: string
): Promise<RawTranscriptEntry[]> {
  const { entries } = await readJsonlStreamInternal(filePath);
  return entries;
}

function estimateEntryTextChars(entry: RawTranscriptEntry): number {
  let chars =
    (typeof entry.content === 'string' ? entry.content.length : 0) +
    (typeof entry.thinking === 'string' ? entry.thinking.length : 0);
  if (Array.isArray(entry.tool_calls)) {
    for (const tc of entry.tool_calls) {
      if (tc.args && typeof tc.args === 'object') {
        for (const v of Object.values(tc.args)) {
          chars += typeof v === 'string' ? v.length : 64;
        }
      }
    }
  }
  return chars;
}

async function readJsonlStreamInternal(
  filePath: string,
  perFieldSoftCap?: number
): Promise<{ entries: RawTranscriptEntry[]; trimmed: boolean }> {
  const entries: RawTranscriptEntry[] = [];
  const stream = createReadStream(filePath, { encoding: 'utf8' });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  let cumulativeTextChars = 0;
  let anyTrimmed = false;
  try {
    for await (const line of rl) {
      const parsed = parseJsonlLine(line);
      if (parsed) {
        if (perFieldSoftCap !== undefined) {
          const effectiveCap =
            cumulativeTextChars > perFieldSoftCap * 2
              ? Math.min(perFieldSoftCap, 4096)
              : perFieldSoftCap;
          const res = trimEntryFields(parsed, effectiveCap);
          if (res.trimmed) anyTrimmed = true;
          cumulativeTextChars += estimateEntryTextChars(res.entry);
          entries.push(res.entry);
        } else {
          entries.push(parsed);
        }
      }
    }
    return { entries, trimmed: anyTrimmed };
  } finally {
    rl.close();
    stream.destroy();
  }
}

/**
 * Streams a JSONL file while bounding oversized text/tool fields in-flight to cap memory usage.
 */
export async function readJsonlStreamBounded(
  filePath: string,
  perFieldSoftCap: number
): Promise<{ entries: RawTranscriptEntry[]; trimmed: boolean }> {
  return readJsonlStreamInternal(filePath, perFieldSoftCap);
}

function hasOversizedToolCallArg(
  toolCalls: RawToolCall[],
  perFieldCap: number
): boolean {
  for (const tc of toolCalls) {
    if (!tc.args || typeof tc.args !== 'object' || Array.isArray(tc.args)) {
      continue;
    }
    for (const v of Object.values(tc.args)) {
      if (typeof v === 'string') {
        if (v.length > perFieldCap) return true;
      } else {
        const s = JSON.stringify(v);
        if (s && s.length > perFieldCap) return true;
      }
    }
  }
  return false;
}

function trimEntryFields(
  entry: RawTranscriptEntry,
  perFieldCap: number
): { entry: RawTranscriptEntry; trimmed: boolean } {
  const contentTooLong =
    typeof entry.content === 'string' && entry.content.length > perFieldCap;
  const thinkingTooLong =
    typeof entry.thinking === 'string' && entry.thinking.length > perFieldCap;
  const toolCallsTooLong =
    Array.isArray(entry.tool_calls) &&
    entry.tool_calls.length > 0 &&
    hasOversizedToolCallArg(entry.tool_calls, perFieldCap);
  if (!contentTooLong && !thinkingTooLong && !toolCallsTooLong) {
    return { entry, trimmed: false };
  }

  const trimmed: RawTranscriptEntry = { ...entry };
  if (contentTooLong) {
    trimmed.content = truncateText(trimmed.content as string, perFieldCap);
  }
  if (thinkingTooLong) {
    trimmed.thinking = truncateText(trimmed.thinking as string, perFieldCap);
  }
  if (toolCallsTooLong) {
    trimmed.tool_calls = truncateToolCalls(trimmed.tool_calls!, perFieldCap);
  }
  return { entry: trimmed, trimmed: true };
}

export function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 16) return text.slice(0, Math.max(0, maxLen));
  return `${text.slice(0, maxLen - 15)}\n...[truncated]`;
}

export function truncateToolCalls(
  toolCalls: RawToolCall[],
  perFieldCap: number
): RawToolCall[] {
  return toolCalls.map((tc) => {
    if (!tc.args || typeof tc.args !== 'object' || Array.isArray(tc.args)) {
      return { ...tc };
    }
    const nextArgs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(tc.args)) {
      if (typeof v === 'string') {
        nextArgs[k] =
          v.length > perFieldCap ? truncateText(v, perFieldCap) : v;
      } else {
        const s = JSON.stringify(v);
        nextArgs[k] =
          s && s.length > perFieldCap ? truncateText(s, perFieldCap) : v;
      }
    }
    return { ...tc, args: nextArgs };
  });
}

function indentedJsonLength(serialized: string): number {
  let newlines = 0;
  for (let i = 0; i < serialized.length; i++) {
    if (serialized.charCodeAt(i) === 10) newlines++;
  }
  return serialized.length + (newlines + 1) * 4 + 2;
}

function buildJsonExport(
  summary: SessionSummary,
  rawEntries: RawTranscriptEntry[],
  maxChars: number,
  streamTrimmed = false
): string {
  const untruncatedOverhead =
    JSON.stringify({ summary, entries: [] }, null, 2).length + 4;
  let untruncatedLen = untruncatedOverhead;
  let exceedsMax = untruncatedLen > maxChars;

  if (!exceedsMax && !streamTrimmed) {
    for (const e of rawEntries) {
      const serialized = JSON.stringify(e, null, 2);
      const indentedLen = indentedJsonLength(serialized);
      untruncatedLen += indentedLen;
      if (untruncatedLen > maxChars) {
        exceedsMax = true;
        break;
      }
    }
  }

  if (!exceedsMax && !streamTrimmed) {
    return JSON.stringify({ summary, entries: rawEntries }, null, 2);
  }

  const baseOverhead =
    JSON.stringify(
      { summary, truncated: true, totalEntries: rawEntries.length, entries: [] },
      null,
      2
    ).length + 4;
  let usedChars = baseOverhead;
  const kept: RawTranscriptEntry[] = [];
  const perFieldCap = Math.max(
    256,
    Math.floor((maxChars - baseOverhead) / Math.max(1, rawEntries.length) / 2)
  );

  for (const e of rawEntries) {
    const candidate: RawTranscriptEntry = { ...e };
    if (typeof candidate.content === 'string' && candidate.content.length > perFieldCap) {
      candidate.content = truncateText(candidate.content, perFieldCap);
    }
    if (typeof candidate.thinking === 'string' && candidate.thinking.length > perFieldCap) {
      candidate.thinking = truncateText(candidate.thinking, perFieldCap);
    }
    if (Array.isArray(candidate.tool_calls) && candidate.tool_calls.length > 0) {
      candidate.tool_calls = truncateToolCalls(candidate.tool_calls, perFieldCap);
    }
    const serialized = JSON.stringify(candidate, null, 2);
    const indentedLen = indentedJsonLength(serialized);
    if (usedChars + indentedLen > maxChars) {
      break;
    }
    kept.push(candidate);
    usedChars += indentedLen;
  }

  const buildPayload = (entries: RawTranscriptEntry[]): string =>
    JSON.stringify(
      {
        summary,
        truncated: true,
        totalEntries: rawEntries.length,
        entries,
      },
      null,
      2
    );

  let out = buildPayload(kept);
  if (out.length > maxChars && kept.length > 0) {
    let lo = 0;
    let hi = kept.length - 1;
    let bestOut = buildPayload([]);
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidateOut = buildPayload(kept.slice(0, mid));
      if (candidateOut.length <= maxChars) {
        bestOut = candidateOut;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    out = bestOut;
  }
  return out;
}

function buildMarkdownExport(
  s: SessionSummary,
  rawEntries: RawTranscriptEntry[],
  maxChars: number
): string {
  const lines: string[] = [
    `# Session ${s.sessionId}`,
    '',
    `- **Title:** ${s.title}`,
    `- **Model:** ${s.model} (${s.provider})`,
    `- **Created:** ${s.createdAt}`,
    `- **Last Active:** ${s.lastActiveAt}`,
    `- **Context Used:** ${s.contextUsedTokens.toLocaleString()} / ${s.contextLimit.toLocaleString()} (${s.contextPercent.toFixed(1)}%)`,
    `- **Total Tokens:** ${s.totalTokens.toLocaleString()} (Input: ${s.inputTokens.toLocaleString()}, Output: ${s.outputTokens.toLocaleString()}, Cache Read: ${s.cacheReadTokens.toLocaleString()}, Cache Hit: ${s.cacheHitRate.toFixed(1)}%)`,
    `- **Reasoning (est.):** ~${s.reasoningTokensEst.toLocaleString()} tokens`,
    `- **Estimated Cost:** $${s.estimatedCostUsd.toFixed(4)}`,
    '',
    '---',
    '',
    '## Messages',
    '',
  ];

  let charCount = lines.join('\n').length;
  const noticeReserve = 96;

  for (let i = 0; i < rawEntries.length; i++) {
    const e = rawEntries[i];
    const idx = typeof e.step_index === 'number' ? e.step_index : i;
    const stepLines: string[] = [
      `### Step ${idx} — ${e.type || 'UNKNOWN'} (${e.source || 'UNKNOWN'})`,
    ];
    if (e.created_at) stepLines.push(`*${e.created_at}*`);
    if (e.model) stepLines.push(`Model: \`${e.model}\``);
    if (
      typeof e.input_tokens === 'number' ||
      typeof e.output_tokens === 'number'
    ) {
      stepLines.push(
        `Tokens: in=${e.input_tokens ?? 0}, out=${e.output_tokens ?? 0}, cache_read=${e.cache_read_tokens ?? 0}`
      );
    }
    stepLines.push('');

    const headerLen = stepLines.join('\n').length + 1;
    if (charCount + headerLen + noticeReserve > maxChars) {
      lines.push(
        `> *[Export truncated at ${maxChars.toLocaleString()} characters; ${rawEntries.length - i} remaining steps omitted]*`
      );
      break;
    }

    const toolCallsLine =
      Array.isArray(e.tool_calls) && e.tool_calls.length > 0
        ? '**Tool Calls:** ' +
          e.tool_calls.map((t) => `\`${t.name || 'unknown'}\``).join(', ')
        : '';
    const toolCallsReserve = toolCallsLine ? toolCallsLine.length + 2 : 0;

    const thinkingText = typeof e.thinking === 'string' ? e.thinking : '';
    const contentText = typeof e.content === 'string' ? e.content : '';
    const remainingForBody = Math.max(
      0,
      maxChars - charCount - headerLen - noticeReserve
    );
    if (thinkingText.length > 0) {
      const thinkWrapperLen =
        '<details><summary>Thinking</summary>\n\n\n\n</details>\n'.length + 2;
      const bodyBudget = Math.max(0, remainingForBody - toolCallsReserve);
      const thinkBudget = contentText.length > 0
        ? Math.max(0, Math.floor((bodyBudget - thinkWrapperLen - 2) / 2))
        : Math.max(0, bodyBudget - thinkWrapperLen);
      stepLines.push(
        '<details><summary>Thinking</summary>',
        '',
        truncateText(thinkingText, thinkBudget),
        '',
        '</details>',
        ''
      );
    }
    if (contentText.length > 0) {
      const usedSoFar = stepLines.join('\n').length + 1;
      const contentBudget = Math.max(
        0,
        maxChars - charCount - usedSoFar - noticeReserve - 2 - toolCallsReserve
      );
      stepLines.push(truncateText(contentText, contentBudget), '');
    }
    if (toolCallsLine) {
      stepLines.push(toolCallsLine, '');
    }

    const block = stepLines.join('\n');
    if (charCount + block.length + 1 + noticeReserve > maxChars) {
      lines.push(
        `> *[Export truncated at ${maxChars.toLocaleString()} characters; ${rawEntries.length - i} remaining steps omitted]*`
      );
      break;
    }
    lines.push(...stepLines);
    charCount += block.length + 1;
  }

  return lines.join('\n');
}

/**
 * Exports a session transcript by streaming full/compact JSONL files with a size budget.
 */
export async function exportSessionTranscript(
  summary: SessionSummary,
  messageCount: number,
  fullPath: string,
  compactPath: string,
  format: 'json' | 'markdown',
  maxChars: number = MAX_EXPORT_CHARS
): Promise<{ filename: string; mimeType: string; content: string } | null> {
  const perFieldSoftCap = Math.max(4096, maxChars);
  let rawEntries: RawTranscriptEntry[] = [];
  let streamTrimmed = false;
  try {
    const res = await readJsonlStreamBounded(fullPath, perFieldSoftCap);
    rawEntries = res.entries;
    streamTrimmed = res.trimmed;
  } catch {
    // Fall back to compact transcript below
  }

  if (rawEntries.length < messageCount) {
    try {
      const compactRes = await readJsonlStreamBounded(
        compactPath,
        perFieldSoftCap
      );
      if (rawEntries.length === 0) {
        rawEntries = compactRes.entries;
        streamTrimmed = compactRes.trimmed;
      } else {
        streamTrimmed = streamTrimmed || compactRes.trimmed;
        const seenSteps = new Set<number>();
        const merged: Array<{ stepIdx: number; entry: RawTranscriptEntry }> =
          rawEntries.map((entry, idx) => {
            const stepIdx =
              typeof entry.step_index === 'number' ? entry.step_index : idx;
            seenSteps.add(stepIdx);
            return { stepIdx, entry };
          });
        compactRes.entries.forEach((entry, idx) => {
          const stepIdx =
            typeof entry.step_index === 'number' ? entry.step_index : idx;
          if (!seenSteps.has(stepIdx)) {
            merged.push({ stepIdx, entry });
            seenSteps.add(stepIdx);
          }
        });
        merged.sort((a, b) => a.stepIdx - b.stepIdx);
        rawEntries = merged.map((x) => x.entry);
      }
    } catch {
      if (rawEntries.length === 0) {
        return null;
      }
    }
  }

  const shortId = summary.sessionId.slice(0, 8);
  if (format === 'json') {
    return {
      filename: `session-${shortId}.json`,
      mimeType: 'application/json',
      content: buildJsonExport(summary, rawEntries, maxChars, streamTrimmed),
    };
  }

  return {
    filename: `session-${shortId}.md`,
    mimeType: 'text/markdown',
    content: buildMarkdownExport(summary, rawEntries, maxChars),
  };
}
