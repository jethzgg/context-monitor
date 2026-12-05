import type { ModelPricingRule } from '../shared/types.js';

// shortcut: prices are maintainer-set, not linked to a vendor page; add the source URL per model when published.
export const DEFAULT_MODEL_RULES: ModelPricingRule[] = [
  {
    pattern: 'gemini-4-neon',
    contextLimit: 1_000_000,
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.15,
  },
  {
    pattern: 'gemini-4-carbon',
    contextLimit: 1_000_000,
    inputPer1M: 4.0,
    outputPer1M: 20.0,
    cacheReadPer1M: 0.2,
  },
  {
    pattern: 'gemini-4-hydrogen',
    contextLimit: 1_000_000,
    inputPer1M: 1.5,
    outputPer1M: 7.5,
    cacheReadPer1M: 0.075,
  },
  {
    pattern: 'claude-opus-5-5',
    contextLimit: 1_000_000,
    inputPer1M: 4.0,
    outputPer1M: 20.0,
    cacheReadPer1M: 0.2,
  },
  {
    pattern: 'claude-sonnet-5-5',
    contextLimit: 1_000_000,
    inputPer1M: 2.0,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.1,
  },
];

export const FALLBACK_MODEL_RULE: ModelPricingRule = {
  pattern: 'default',
  contextLimit: 200_000,
  inputPer1M: 2.0,
  outputPer1M: 8.0,
  cacheReadPer1M: 0.2,
};

export function inferProvider(model: string): string {
  const lower = model.toLowerCase();
  if (!lower || lower === 'unknown') return 'Unknown';
  if (lower.includes('gemini') || lower.includes('gemma')) return 'Google';
  if (lower.includes('claude')) return 'Anthropic';
  if (
    lower.includes('openai') ||
    lower.includes('gpt') ||
    lower.includes('codex') ||
    /(^|[-_/:])o[134]($|[-_/:.])/.test(lower)
  ) {
    return 'OpenAI';
  }
  if (lower.includes('deepseek')) return 'DeepSeek';
  if (lower.includes('qwen')) return 'Alibaba';
  if (lower.includes('llama')) return 'Meta';
  return 'Other';
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildPatternMatcher(patternLower: string): (model: string) => boolean {
  const needsBoundary = patternLower.length <= 3 || /^o\d/.test(patternLower);
  if (needsBoundary) {
    const boundaryRegex = new RegExp(
      `(^|[-_/:])${escapeRegex(patternLower)}($|[-_/:.])`
    );
    return (model: string) => boundaryRegex.test(model);
  }
  if (/^(claude|gemini|gpt)-/.test(patternLower) && /\d[-.]\d/.test(patternLower)) {
    const dottedRegex = new RegExp(
      escapeRegex(patternLower).replace(/(\d)(?:-|\\\.)(\d)/g, '$1[-.]$2')
    );
    return (model: string) => dottedRegex.test(model);
  }
  return (model: string) => model.includes(patternLower);
}

const MAX_CUSTOM_MATCHER_CACHE = 256;
const customMatcherCache = new Map<string, (model: string) => boolean>();

export function matchesPattern(modelLower: string, patternLower: string): boolean {
  let matcher = customMatcherCache.get(patternLower);
  if (!matcher) {
    matcher = buildPatternMatcher(patternLower);
    if (customMatcherCache.size >= MAX_CUSTOM_MATCHER_CACHE) {
      const oldest = customMatcherCache.keys().next().value;
      if (oldest !== undefined) {
        customMatcherCache.delete(oldest);
      }
    }
    customMatcherCache.set(patternLower, matcher);
  }
  return matcher(modelLower);
}

const COMPILED_DEFAULT_RULES = DEFAULT_MODEL_RULES.map((rule) => ({
  rule,
  matches: buildPatternMatcher(rule.pattern.toLowerCase()),
}));

export function resolveModelRule(
  model: string,
  customRules: ModelPricingRule[] = []
): ModelPricingRule {
  const lower = model.toLowerCase();
  for (const rule of customRules) {
    const pat = rule.pattern.trim().toLowerCase();
    if (pat && matchesPattern(lower, pat)) {
      return rule;
    }
  }
  for (const entry of COMPILED_DEFAULT_RULES) {
    if (entry.matches(lower)) return entry.rule;
  }
  return FALLBACK_MODEL_RULE;
}

export function isFallbackPricing(model: string, rule: ModelPricingRule): boolean {
  return rule === FALLBACK_MODEL_RULE && model !== 'unknown';
}

export function calculateTurnCost(
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens: number,
  rule: ModelPricingRule
): number {
  const inputCost = (Math.max(0, inputTokens) / 1_000_000) * rule.inputPer1M;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * rule.outputPer1M;
  const cacheReadCost =
    (Math.max(0, cacheReadTokens) / 1_000_000) * rule.cacheReadPer1M;
  return inputCost + outputCost + cacheReadCost;
}
