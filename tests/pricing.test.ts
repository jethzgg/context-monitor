import { describe, expect, it } from 'vitest';
import {
  calculateTurnCost,
  FALLBACK_MODEL_RULE,
  inferProvider,
  resolveModelRule,
} from '../src/server/pricing.js';

describe('pricing', () => {
  it('infers provider from model name', () => {
    expect(inferProvider('gemini-4-neon-medium')).toBe('Google');
    expect(inferProvider('claude-sonnet-4-20250514')).toBe('Anthropic');
    expect(inferProvider('gpt-4o')).toBe('OpenAI');
    expect(inferProvider('o3-mini')).toBe('OpenAI');
    expect(inferProvider('openai/o3')).toBe('OpenAI');
    expect(inferProvider('openai/o4-mini')).toBe('OpenAI');
    expect(inferProvider('o10-custom')).toBe('Other');
    expect(inferProvider('deepseek-r1')).toBe('DeepSeek');
    expect(inferProvider('custom-model')).toBe('Other');
  });

  it('prefers custom rules over default rules', () => {
    const rule = resolveModelRule('gemini-4-neon-medium', [
      {
        pattern: 'gemini-4',
        contextLimit: 500_000,
        inputPer1M: 9.0,
        outputPer1M: 18.0,
        cacheReadPer1M: 1.0,
      },
    ]);
    expect(rule.contextLimit).toBe(500_000);
    expect(rule.inputPer1M).toBe(9.0);
  });

  it('matches o3 on word boundaries without matching audio3 or proto3', () => {
    expect(resolveModelRule('o3').pattern).toBe('o3');
    expect(resolveModelRule('o3-mini').pattern).toBe('o3-mini');
    expect(resolveModelRule('openai/o3').pattern).toBe('o3');
    expect(resolveModelRule('audio3')).toBe(FALLBACK_MODEL_RULE);
    expect(resolveModelRule('proto3-large')).toBe(FALLBACK_MODEL_RULE);
  });

  it('uses dedicated pricing for gpt-4.1-mini, gpt-4.1-nano, and o1-mini', () => {
    expect(resolveModelRule('gpt-4.1-mini')).toMatchObject({
      pattern: 'gpt-4.1-mini',
      inputPer1M: 0.4,
      outputPer1M: 1.6,
      cacheReadPer1M: 0.1,
    });
    expect(resolveModelRule('gpt-4.1-nano')).toMatchObject({
      pattern: 'gpt-4.1-nano',
      inputPer1M: 0.1,
      outputPer1M: 0.4,
      cacheReadPer1M: 0.025,
    });
    expect(resolveModelRule('o1-mini')).toMatchObject({
      pattern: 'o1-mini',
      contextLimit: 128_000,
      inputPer1M: 1.1,
      outputPer1M: 4.4,
      cacheReadPer1M: 0.55,
    });
  });

  it('uses official rules for Claude Opus 5.5 and base GPT-5 model IDs', () => {
    expect(resolveModelRule('claude-opus-5-5-high')).toMatchObject({
      pattern: 'claude-opus-5-5',
      contextLimit: 1_000_000,
      inputPer1M: 4,
      outputPer1M: 20,
      cacheReadPer1M: 0.2,
    });
    expect(resolveModelRule('gpt-5')).toMatchObject({
      pattern: 'gpt-5',
      contextLimit: 400_000,
      inputPer1M: 1.25,
      outputPer1M: 10,
      cacheReadPer1M: 0.125,
    });
    expect(resolveModelRule('gpt-5-2025-08-07').pattern).toBe('gpt-5');
    expect(resolveModelRule('openai/gpt-5-high').pattern).toBe('gpt-5');
  });

  it('applies distinct rules for flash, haiku, mini, and o1 variants without spilling to base GPT-5', () => {
    expect(resolveModelRule('gpt-5-mini')).toMatchObject({
      pattern: 'gpt-5-mini',
      contextLimit: 400_000,
      inputPer1M: 0.25,
      outputPer1M: 2.0,
      cacheReadPer1M: 0.025,
    });
    expect(resolveModelRule('gpt-4o-mini')).toMatchObject({
      pattern: 'gpt-4o-mini',
      contextLimit: 128_000,
      inputPer1M: 0.15,
      outputPer1M: 0.6,
      cacheReadPer1M: 0.075,
    });
    expect(resolveModelRule('claude-haiku-4-5')).toMatchObject({
      pattern: 'claude-haiku-4-5',
      contextLimit: 200_000,
      inputPer1M: 1.0,
      outputPer1M: 5.0,
      cacheReadPer1M: 0.1,
    });
    expect(resolveModelRule('claude-haiku-4-20250514')).toMatchObject({
      pattern: 'claude-haiku-4',
      contextLimit: 200_000,
      inputPer1M: 0.8,
      outputPer1M: 4.0,
      cacheReadPer1M: 0.08,
    });
    expect(resolveModelRule('gemini-4-flash')).toMatchObject({
      pattern: 'gemini-4-flash',
      contextLimit: 1_000_000,
      inputPer1M: 0.15,
      outputPer1M: 0.6,
      cacheReadPer1M: 0.0375,
    });
    expect(resolveModelRule('o1-preview')).toMatchObject({
      pattern: 'o1',
      contextLimit: 200_000,
      inputPer1M: 15.0,
      outputPer1M: 60.0,
      cacheReadPer1M: 7.5,
    });
    expect(resolveModelRule('gpt-5.4')).toBe(FALLBACK_MODEL_RULE);
    expect(resolveModelRule('gpt-50')).toBe(FALLBACK_MODEL_RULE);
  });

  it('applies word-boundary matching to short custom patterns like o3', () => {
    const customRules = [
      {
        pattern: 'o3',
        contextLimit: 300_000,
        inputPer1M: 9.0,
        outputPer1M: 18.0,
        cacheReadPer1M: 0.9,
      },
    ];
    expect(resolveModelRule('openai/o3-high', customRules).contextLimit).toBe(
      300_000
    );
    expect(resolveModelRule('audio3', customRules)).toBe(FALLBACK_MODEL_RULE);
  });

  it('uses distinct pricing for Claude Opus 4.5 / 4.6 vs Opus 4', () => {
    expect(resolveModelRule('claude-opus-4-6')).toMatchObject({
      pattern: 'claude-opus-4-6',
      contextLimit: 200_000,
      inputPer1M: 5.0,
      outputPer1M: 25.0,
      cacheReadPer1M: 0.5,
    });
    expect(resolveModelRule('claude-opus-4-5-20251101')).toMatchObject({
      pattern: 'claude-opus-4-5',
      contextLimit: 200_000,
      inputPer1M: 5.0,
      outputPer1M: 25.0,
      cacheReadPer1M: 0.5,
    });
    expect(resolveModelRule('claude-opus-4-20250514')).toMatchObject({
      pattern: 'claude-opus-4',
      contextLimit: 200_000,
      inputPer1M: 15.0,
      outputPer1M: 75.0,
      cacheReadPer1M: 1.5,
    });
    expect(resolveModelRule('claude-opus-4.6').pattern).toBe('claude-opus-4-6');
    expect(resolveModelRule('claude-opus-4.5-high').pattern).toBe('claude-opus-4-5');
    expect(resolveModelRule('claude-opus-5.5').pattern).toBe('claude-opus-5-5');
  });

  it('calculates turn cost accurately', () => {
    const rule = resolveModelRule('gemini-4-neon-medium');
    const cost = calculateTurnCost(1_000_000, 500_000, 2_000_000, rule);
    // 1.25 + 5.0 + 0.25 = 6.5
    expect(cost).toBeCloseTo(6.5, 5);
  });

  it('matches custom Claude patterns bidirectionally between dotted and hyphenated versions', () => {
    const customRules = [
      {
        pattern: 'claude-3.5-sonnet',
        contextLimit: 200_000,
        inputPer1M: 9.0,
        outputPer1M: 27.0,
        cacheReadPer1M: 0.9,
      },
    ];
    expect(resolveModelRule('claude-3-5-sonnet-20241022', customRules).inputPer1M).toBe(
      9.0
    );
    expect(resolveModelRule('claude-3.5-sonnet', customRules).inputPer1M).toBe(9.0);
  });

  it('matches hyphenated and dotted version patterns for gemini and gpt models', () => {
    expect(resolveModelRule('gemini-2-5-pro').pattern).toBe('gemini-2.5-pro');
    expect(resolveModelRule('gpt-4-1-mini').pattern).toBe('gpt-4.1-mini');
  });

  it('uses dedicated pricing for o1-pro and o3-pro instead of base o1/o3', () => {
    expect(resolveModelRule('o1-pro')).toMatchObject({
      pattern: 'o1-pro',
      inputPer1M: 150.0,
      outputPer1M: 600.0,
      cacheReadPer1M: 75.0,
    });
    expect(resolveModelRule('o3-pro')).toMatchObject({
      pattern: 'o3-pro',
      inputPer1M: 20.0,
      outputPer1M: 80.0,
      cacheReadPer1M: 5.0,
    });
  });
});
