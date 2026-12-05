import type { ModelPricingRule } from '../shared/types.js';

export const DEFAULT_MODEL_RULES: ModelPricingRule[] = [
  // https://platform.claude.com/docs/en/models/opus-5-5/overview
  {
    pattern: 'claude-opus-5-5',
    contextLimit: 1_000_000,
    inputPer1M: 4.0,
    outputPer1M: 20.0,
    cacheReadPer1M: 0.2,
  },
  {
    pattern: 'gemini-4-flash',
    contextLimit: 1_000_000,
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    cacheReadPer1M: 0.0375,
  },
  {
    pattern: 'gemini-4',
    contextLimit: 1_000_000,
    inputPer1M: 1.25,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.125,
  },
  {
    pattern: 'gemini-3-flash',
    contextLimit: 1_000_000,
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    cacheReadPer1M: 0.0375,
  },
  {
    pattern: 'gemini-3',
    contextLimit: 1_000_000,
    inputPer1M: 1.25,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.125,
  },
  {
    pattern: 'gemini-2.5-pro',
    contextLimit: 1_000_000,
    inputPer1M: 1.25,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.31,
  },
  {
    pattern: 'gemini-2.5-flash',
    contextLimit: 1_000_000,
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    cacheReadPer1M: 0.0375,
  },
  {
    pattern: 'gemini-2.0',
    contextLimit: 1_000_000,
    inputPer1M: 0.1,
    outputPer1M: 0.4,
    cacheReadPer1M: 0.025,
  },
  {
    pattern: 'claude-opus-4-6',
    contextLimit: 200_000,
    inputPer1M: 5.0,
    outputPer1M: 25.0,
    cacheReadPer1M: 0.5,
  },
  {
    pattern: 'claude-opus-4-5',
    contextLimit: 200_000,
    inputPer1M: 5.0,
    outputPer1M: 25.0,
    cacheReadPer1M: 0.5,
  },
  {
    pattern: 'claude-opus-4',
    contextLimit: 200_000,
    inputPer1M: 15.0,
    outputPer1M: 75.0,
    cacheReadPer1M: 1.5,
  },
  {
    pattern: 'claude-sonnet-4',
    contextLimit: 200_000,
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.3,
  },
  {
    pattern: 'claude-3-7-sonnet',
    contextLimit: 200_000,
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.3,
  },
  {
    pattern: 'claude-3-5-sonnet',
    contextLimit: 200_000,
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.3,
  },
  {
    pattern: 'claude-haiku-4-5',
    contextLimit: 200_000,
    inputPer1M: 1.0,
    outputPer1M: 5.0,
    cacheReadPer1M: 0.1,
  },
  {
    pattern: 'claude-haiku-4',
    contextLimit: 200_000,
    inputPer1M: 0.8,
    outputPer1M: 4.0,
    cacheReadPer1M: 0.08,
  },
  {
    pattern: 'claude-3-5-haiku',
    contextLimit: 200_000,
    inputPer1M: 0.8,
    outputPer1M: 4.0,
    cacheReadPer1M: 0.08,
  },
  // https://platform.openai.com/docs/models/gpt-5
  {
    pattern: 'gpt-5-mini',
    contextLimit: 400_000,
    inputPer1M: 0.25,
    outputPer1M: 2.0,
    cacheReadPer1M: 0.025,
  },
  {
    pattern: 'gpt-5',
    contextLimit: 400_000,
    inputPer1M: 1.25,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.125,
  },
  {
    pattern: 'gpt-4.1-mini',
    contextLimit: 1_047_576,
    inputPer1M: 0.4,
    outputPer1M: 1.6,
    cacheReadPer1M: 0.1,
  },
  {
    pattern: 'gpt-4.1-nano',
    contextLimit: 1_047_576,
    inputPer1M: 0.1,
    outputPer1M: 0.4,
    cacheReadPer1M: 0.025,
  },
  {
    pattern: 'gpt-4.1',
    contextLimit: 1_047_576,
    inputPer1M: 2.0,
    outputPer1M: 8.0,
    cacheReadPer1M: 0.5,
  },
  {
    pattern: 'gpt-4o-mini',
    contextLimit: 128_000,
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    cacheReadPer1M: 0.075,
  },
  {
    pattern: 'gpt-4o',
    contextLimit: 128_000,
    inputPer1M: 2.5,
    outputPer1M: 10.0,
    cacheReadPer1M: 1.25,
  },
  {
    pattern: 'o1-mini',
    contextLimit: 128_000,
    inputPer1M: 1.1,
    outputPer1M: 4.4,
    cacheReadPer1M: 0.55,
  },
  {
    pattern: 'o1-pro',
    contextLimit: 200_000,
    inputPer1M: 150.0,
    outputPer1M: 600.0,
    cacheReadPer1M: 75.0,
  },
  {
    pattern: 'o1',
    contextLimit: 200_000,
    inputPer1M: 15.0,
    outputPer1M: 60.0,
    cacheReadPer1M: 7.5,
  },
  {
    pattern: 'o3-pro',
    contextLimit: 200_000,
    inputPer1M: 20.0,
    outputPer1M: 80.0,
    cacheReadPer1M: 5.0,
  },
  {
    pattern: 'o3-mini',
    contextLimit: 200_000,
    inputPer1M: 1.1,
    outputPer1M: 4.4,
    cacheReadPer1M: 0.55,
  },
  {
    pattern: 'o3',
    contextLimit: 200_000,
    inputPer1M: 2.0,
    outputPer1M: 8.0,
    cacheReadPer1M: 0.5,
  },
  {
    pattern: 'o4-mini',
    contextLimit: 200_000,
    inputPer1M: 1.1,
    outputPer1M: 4.4,
    cacheReadPer1M: 0.275,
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

const GPT5_BASE_PATTERN = /(^|[-_/:])gpt-5/;
const GPT5_BASE_SUFFIX =
  /^(?:-\d{4}-\d{2}-\d{2})?(?:-(?:minimal|low|medium|high|xhigh))?$/;

function matchesBaseGpt5(model: string): boolean {
  const match = GPT5_BASE_PATTERN.exec(model);
  if (!match) return false;
  return GPT5_BASE_SUFFIX.test(model.slice(match.index + match[0].length));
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

const COMPILED_DEFAULT_RULES = DEFAULT_MODEL_RULES.map((rule) => {
  const patternLower = rule.pattern.toLowerCase();
  if (patternLower === 'gpt-5') {
    return { rule, matches: matchesBaseGpt5 };
  }
  return { rule, matches: buildPatternMatcher(patternLower) };
});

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
