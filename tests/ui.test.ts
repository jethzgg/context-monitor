import { describe, expect, it } from 'vitest';
import {
  MAX_CONTEXT_LIMIT,
  MAX_CUSTOM_MODELS,
  MAX_MODEL_PATTERN_LENGTH,
  MAX_PRICE_PER_1M,
  type SessionDetail,
  type StatsOverview,
} from '../src/shared/types.js';
import {
  applyToolResult,
  createInitialState,
  isUserInteracting,
  resetSessionViewState,
  syncSettingsFromPoll,
} from '../src/ui/controller.js';
import { esc, fmtCost, fmtDuration, fmtNum, fmtTime } from '../src/ui/format.js';
import {
  renderSessionDetailView,
  type SessionViewContext,
} from '../src/ui/views/sessionView.js';
import {
  parseDraftRuleInput,
  parseRefreshIntervalSecInput,
  renderSettingsModal,
} from '../src/ui/views/settingsModal.js';
import { renderStatsView } from '../src/ui/views/statsView.js';

describe('UI format helpers', () => {
  it('escapes HTML special characters safely', () => {
    expect(esc(`<script>"a" & 'b'</script>`)).toBe(
      '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;'
    );
    expect(esc(undefined)).toBe('');
  });

  it('formats costs in Vietnamese and English including sub-0.0001 values', () => {
    expect(fmtCost(0.00005, 'vi')).toBe('<0,0001 US$');
    expect(fmtCost(0.00005, 'en')).toBe('<$0.0001');
    expect(fmtCost(1.25, 'vi')).toBe('1,2500 US$');
    expect(fmtCost(1.25, 'en')).toBe('$1.2500');
    expect(fmtCost(0, 'en')).toBe('$0.0000');
  });

  it('formats numbers and missing or invalid timestamps gracefully', () => {
    expect(fmtNum(undefined)).toBe('0');
    expect(fmtTime(undefined, 'en')).toBe('-');
    expect(fmtTime('not-a-date', 'en')).toBe('not-a-date');
  });

  it('formats durations across seconds, minutes, hours, days, and invalid inputs', () => {
    expect(fmtDuration(undefined, '2026-12-03T10:00:00Z')).toBe('-');
    expect(fmtDuration('2026-12-03T10:00:00Z', undefined)).toBe('-');
    expect(fmtDuration('bad', '2026-12-03T10:00:00Z')).toBe('-');
    expect(fmtDuration('2026-12-03T10:05:00Z', '2026-12-03T10:00:00Z')).toBe('-');
    expect(fmtDuration('2026-12-03T10:00:00Z', '2026-12-03T10:00:00Z')).toBe('0s');
    expect(fmtDuration('2026-12-03T10:00:00Z', '2026-12-03T10:00:45Z')).toBe('45s');
    expect(fmtDuration('2026-12-03T10:00:00Z', '2026-12-03T10:05:00Z')).toBe('5m');
    expect(fmtDuration('2026-12-03T10:00:00Z', '2026-12-03T10:05:12Z')).toBe('5m 12s');
    expect(fmtDuration('2026-12-03T10:00:00Z', '2026-12-03T11:02:00Z')).toBe('1h 2m');
    expect(fmtDuration('2026-12-03T10:00:00Z', '2026-12-04T12:00:00Z')).toBe('1d 2h');
  });
});

describe('Settings modal', () => {
  it('renders sub-cent step="any" and min attributes on numeric inputs and optional error', () => {
    const html = renderSettingsModal(
      true,
      'en',
      [
        {
          pattern: 'gemini-4-hydrogen',
          contextLimit: 1_000_000,
          inputPer1M: 0.15,
          outputPer1M: 0.6,
          cacheReadPer1M: 0.0375,
        },
      ],
      'Save failed <script>'
    );

    expect(html).toContain(
      `class="rule-pattern" type="text" maxlength="${MAX_MODEL_PATTERN_LENGTH}"`
    );
    expect(html).toContain(
      `class="rule-limit" type="number" min="1" max="${MAX_CONTEXT_LIMIT}"`
    );
    expect(html).toContain(
      `class="rule-in" type="number" step="any" min="0" max="${MAX_PRICE_PER_1M}"`
    );
    expect(html).toContain(
      `class="rule-out" type="number" step="any" min="0" max="${MAX_PRICE_PER_1M}"`
    );
    expect(html).toContain(
      `class="rule-cache" type="number" step="any" min="0" max="${MAX_PRICE_PER_1M}"`
    );
    expect(html).toContain('class="modal-error"');
    expect(html).toContain('Save failed &lt;script&gt;');
    expect(html).toContain('id="btn-add-rule">');

    const fullRules = Array.from({ length: MAX_CUSTOM_MODELS }, (_, i) => ({
      pattern: `model-${i}`,
      contextLimit: 200_000,
      inputPer1M: 1,
      outputPer1M: 5,
      cacheReadPer1M: 0.1,
    }));
    const fullHtml = renderSettingsModal(true, 'en', fullRules);
    expect(fullHtml).toContain('id="btn-add-rule" disabled>');

    const savingViHtml = renderSettingsModal(true, 'vi', [], '', true, 5000);
    expect(savingViHtml).toContain('Mẫu tên');
    expect(savingViHtml).toContain('role="dialog" aria-modal="true"');
    expect(savingViHtml).toContain('id="input-refresh-interval"');
    expect(savingViHtml).toContain('value="5"');
    expect(savingViHtml).toContain('id="btn-cancel-settings" disabled>');
    expect(savingViHtml).toContain('id="btn-save-settings" class="primary" disabled>');

    expect(parseRefreshIntervalSecInput('10', 3000)).toBe(10_000);
    expect(parseRefreshIntervalSecInput('0', 3000)).toBe(3000);
    expect(parseRefreshIntervalSecInput('9999', 3000)).toBe(3_600_000);
  });

  it('clamps negative, invalid, and over-limit rule input values while preserving decimals', () => {
    expect(
      parseDraftRuleInput({
        pattern: 'gemini-4-neon',
        contextLimit: '-100',
        inputPer1M: '-5',
        outputPer1M: 'abc',
        cacheReadPer1M: '0.125',
      })
    ).toEqual({
      pattern: 'gemini-4-neon',
      contextLimit: 200_000,
      inputPer1M: 0,
      outputPer1M: 0,
      cacheReadPer1M: 0.125,
    });

    const longPattern = 'a'.repeat(MAX_MODEL_PATTERN_LENGTH + 50);
    expect(
      parseDraftRuleInput({
        pattern: longPattern,
        contextLimit: String(MAX_CONTEXT_LIMIT + 1),
        inputPer1M: String(MAX_PRICE_PER_1M + 500),
        outputPer1M: String(MAX_PRICE_PER_1M + 1),
        cacheReadPer1M: String(MAX_PRICE_PER_1M + 99),
      })
    ).toEqual({
      pattern: 'a'.repeat(MAX_MODEL_PATTERN_LENGTH),
      contextLimit: MAX_CONTEXT_LIMIT,
      inputPer1M: MAX_PRICE_PER_1M,
      outputPer1M: MAX_PRICE_PER_1M,
      cacheReadPer1M: MAX_PRICE_PER_1M,
    });
  });
});

describe('Session & Stats views', () => {
  it('renders session view with escaped XSS, cacheHitRate, decimal context %, and model tab filtering', () => {
    const detail: SessionDetail = {
      summary: {
        sessionId: 'sess-1234',
        title: '<img src=x onerror=alert(1)>',
        model: 'claude-sonnet-4',
        provider: 'Anthropic',
        createdAt: '2026-12-03T10:00:00Z',
        lastActiveAt: '2026-12-03T10:05:00Z',
        totalTokens: 4500,
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 3000,
        cacheHitRate: 75.0,
        contextUsedTokens: 4000,
        userMessages: 1,
        assistantMessages: 2,
        toolCalls: 0,
        stepCount: 3,
        contextLimit: 1_000_000,
        contextPercent: 0.4,
        reasoningTokensEst: 0,
        pricingFallback: false,
        estimatedCostUsd: 0.01,
        isOrchestrator: true,
        modelSwitches: 1,
        modelBreakdown: [
          {
            model: 'gemini-4-neon',
            provider: 'Google',
            turns: 1,
            inputTokens: 1000,
            outputTokens: 200,
            cacheReadTokens: 3000,
            totalTokens: 4200,
            cacheHitRate: 75.0,
            reasoningTokensEst: 0,
            estimatedCostUsd: 0.005,
            lastContextUsed: 4000,
            contextLimit: 1_000_000,
            pricingFallback: false,
          },
          {
            model: 'claude-sonnet-4',
            provider: 'Anthropic',
            turns: 1,
            assistantMessages: 3,
            inputTokens: 100,
            outputTokens: 200,
            cacheReadTokens: 0,
            totalTokens: 300,
            cacheHitRate: 0,
            reasoningTokensEst: 0,
            estimatedCostUsd: 0.005,
            lastContextUsed: 100,
            contextLimit: 200_000,
            pricingFallback: false,
          },
        ],
      },
      messages: [
        {
          stepIndex: 0,
          source: 'MODEL',
          type: 'NOTIFY_USER',
          role: 'assistant',
          model: 'gemini-4-neon',
          contentPreview: 'Notify from gemini',
        },
        {
          stepIndex: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          role: 'assistant',
          model: 'claude-sonnet-4',
          contentPreview: 'Reply from claude <script>',
        },
        {
          stepIndex: 2,
          source: 'MODEL',
          type: 'TOOL_RESULT',
          role: 'tool',
          model: 'gemini-4-neon',
          contentPreview: 'Tool result from gemini',
        },
        {
          stepIndex: 3,
          source: 'MODEL',
          type: 'TOOL_RESULT',
          role: 'tool',
          model: 'claude-sonnet-4',
          contentPreview: 'Tool result from claude',
        },
      ],
    };

    const ctx: SessionViewContext = {
      mode: 'side-pane',
      lang: 'en',
      sessions: [
        {
          sessionId: 'sess-1234',
          title: '<img src=x onerror=alert(1)>',
        },
      ],
      selectedSessionId: 'sess-1234',
      selectedModelFilter: 'claude-sonnet-4',
      showAllSteps: false,
      copiedFlag: false,
      exportNotice: '',
      expandedSteps: new Set(),
      loadingSteps: new Set(),
      messageDetails: new Map(),
    };
    const html = renderSessionDetailView(detail, ctx);

    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('0.1%'); // 100 / 200_000 = 0.05% -> 0.1%
    expect(html).toContain('(0.0%)'); // claude-sonnet-4 cacheHitRate
    expect(html).toContain('id="btn-copy-json"');
    expect(html).toContain('id="btn-copy-md"');
    expect(html).toContain('id="select-session" class="session-select" aria-label="Session"');
    expect(html).toContain('id="btn-copy-id" class="kv-cell-val mono clickable" role="button" tabindex="0"');
    expect(html).toContain('role="button" tabindex="0" aria-expanded="false" data-step="1"');
    expect(html).toContain('step_1');
    expect(html).not.toContain('step_0');
    expect(html).not.toContain('step_2');
    expect(html).not.toContain('step_3');

    // When showAllSteps is true under active model filter, only that model's tool steps show
    const allStepsHtml = renderSessionDetailView(detail, {
      ...ctx,
      showAllSteps: true,
    });
    expect(allStepsHtml).toContain('step_3');
    expect(allStepsHtml).not.toContain('step_2');

    // Failed detail fetch renders inline error notice with role="alert", and exportNotice uses role="status"
    const failedStepHtml = renderSessionDetailView(detail, {
      ...ctx,
      exportNotice: 'Exported',
      expandedSteps: new Set([1]),
      failedSteps: new Set([1]),
    });
    expect(failedStepHtml).toContain('role="alert"');
    expect(failedStepHtml).toContain('Could not load full message (showing preview).');
    expect(failedStepHtml).toContain('role="status" aria-live="polite"');
    expect(failedStepHtml).toContain('Reply from claude &lt;script&gt;');
    expect(html).not.toContain('class="pricing-fallback"');
    expect(html).not.toContain('/ 0');
    // Uses activeMb.assistantMessages (3) rather than turns (1), so total messages = 1 user + 3 assistant = 4
    expect(html).toContain('>4<');

    const fallbackDetail: SessionDetail = {
      ...detail,
      summary: {
        ...detail.summary,
        pricingFallback: true,
        modelBreakdown: detail.summary.modelBreakdown.map((mb) =>
          mb.model === 'gemini-4-neon'
            ? { ...mb, pricingFallback: true }
            : mb
        ),
      },
    };
    // "All" tab shows fallback warning when any model in breakdown uses fallback pricing.
    expect(
      renderSessionDetailView(fallbackDetail, {
        ...ctx,
        selectedModelFilter: '',
      })
    ).toContain('class="pricing-fallback"');
    // Filter on the fallback model -> warning shown.
    const fallbackHtml = renderSessionDetailView(fallbackDetail, {
      ...ctx,
      selectedModelFilter: 'gemini-4-neon',
    });
    expect(fallbackHtml).toContain('class="pricing-fallback"');
    expect(fallbackHtml).toContain('default pricing');
    expect(fallbackHtml).toContain('Cache Tokens (read)');
    // Filter on the known model -> no warning.
    expect(
      renderSessionDetailView(fallbackDetail, {
        ...ctx,
        selectedModelFilter: 'claude-sonnet-4',
      })
    ).not.toContain('class="pricing-fallback"');
  });

  it('restricts orchestrator "All" tab to session and aggregate fields while keeping full grid for single-model and model tabs', () => {
    const baseSummary: SessionDetail['summary'] = {
      sessionId: 'sess-orch',
      title: 'Orchestrator Run',
      model: 'claude-sonnet-4',
      provider: 'Anthropic',
      createdAt: '2026-12-03T10:00:00Z',
      lastActiveAt: '2026-12-03T10:05:00Z',
      totalTokens: 4500,
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 3000,
      cacheHitRate: 75.0,
      contextUsedTokens: 4000,
      userMessages: 1,
      assistantMessages: 2,
      toolCalls: 0,
      stepCount: 3,
      contextLimit: 1_000_000,
      contextPercent: 0.4,
      reasoningTokensEst: 120,
      pricingFallback: false,
      estimatedCostUsd: 0.01,
      isOrchestrator: true,
      modelSwitches: 1,
      modelBreakdown: [
        {
          model: 'gemini-4-neon',
          provider: 'Google',
          turns: 1,
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadTokens: 3000,
          totalTokens: 4200,
          cacheHitRate: 75.0,
          reasoningTokensEst: 100,
          estimatedCostUsd: 0.005,
          lastContextUsed: 4000,
          contextLimit: 1_000_000,
          pricingFallback: false,
        },
        {
          model: 'claude-sonnet-4',
          provider: 'Anthropic',
          turns: 1,
          inputTokens: 0,
          outputTokens: 300,
          cacheReadTokens: 0,
          totalTokens: 300,
          cacheHitRate: 0,
          reasoningTokensEst: 20,
          estimatedCostUsd: 0.005,
          lastContextUsed: 0,
          contextLimit: 200_000,
          pricingFallback: false,
        },
      ],
    };

    const baseCtx: SessionViewContext = {
      mode: 'side-pane',
      lang: 'en',
      sessions: [{ sessionId: 'sess-orch', title: 'Orchestrator Run' }],
      selectedSessionId: 'sess-orch',
      selectedModelFilter: '',
      showAllSteps: false,
      copiedFlag: false,
      exportNotice: '',
      expandedSteps: new Set(),
      loadingSteps: new Set(),
      messageDetails: new Map(),
    };

    const totalHtml = renderSessionDetailView(
      { summary: baseSummary, messages: [] },
      baseCtx
    );
    expect(totalHtml).toContain('id="btn-copy-id"');
    expect(totalHtml).toContain('sess-orch');
    expect(totalHtml).toContain('Messages');
    expect(totalHtml).toContain('Total Tokens');
    expect(totalHtml).toContain('Total Cost');
    expect(totalHtml).toContain('Total Cache Rate');
    expect(totalHtml).toContain('75.0%');
    expect(totalHtml).toContain('Duration');
    expect(totalHtml).toContain('5m');
    expect(totalHtml).toContain('User Messages');
    expect(totalHtml).toContain('Assistant Messages');
    expect(totalHtml).toContain('Created');
    expect(totalHtml).toContain('Last Active');
    expect(totalHtml).toContain('cache rate is computed from total cache read over total input + cache');

    expect(totalHtml).not.toContain('<span class="kv-cell-label">Provider</span>');
    expect(totalHtml).not.toContain('<span class="kv-cell-label">Model</span>');
    expect(totalHtml).not.toContain('<span class="kv-cell-label">Context Window</span>');
    expect(totalHtml).not.toContain('<span class="kv-cell-label">Usage</span>');
    expect(totalHtml).not.toContain('<span class="kv-cell-label">Input Tokens</span>');
    expect(totalHtml).not.toContain('<span class="kv-cell-label">Output Tokens</span>');
    expect(totalHtml).not.toContain('<span class="kv-cell-label">Reasoning Tokens (est.)</span>');

    const modelTabHtml = renderSessionDetailView(
      { summary: baseSummary, messages: [] },
      { ...baseCtx, selectedModelFilter: 'claude-sonnet-4' }
    );
    expect(modelTabHtml).toContain('<span class="kv-cell-label">Provider</span>');
    expect(modelTabHtml).toContain('<span class="kv-cell-label">Model</span>');
    expect(modelTabHtml).toContain('<span class="kv-cell-label">Context Window</span>');
    expect(modelTabHtml).toContain('<span class="kv-cell-label">Usage</span>');
    expect(modelTabHtml).toContain('<span class="kv-cell-label">Input Tokens</span>');
    expect(modelTabHtml).toContain('<span class="kv-cell-label">Output Tokens</span>');
    expect(modelTabHtml).toContain('<span class="kv-cell-label">Reasoning Tokens (est.)</span>');

    const singleModelHtml = renderSessionDetailView(
      {
        summary: {
          ...baseSummary,
          isOrchestrator: false,
          modelBreakdown: [baseSummary.modelBreakdown[0]],
        },
        messages: [],
      },
      baseCtx
    );
    expect(singleModelHtml).toContain('<span class="kv-cell-label">Provider</span>');
    expect(singleModelHtml).toContain('<span class="kv-cell-label">Context Window</span>');
    expect(singleModelHtml).toContain('<span class="kv-cell-label">Reasoning Tokens (est.)</span>');
  });

  it('renders stats view with XSS escaping and model filtering', () => {
    const overview: StatsOverview = {
      range: '7d',
      totals: {
        sessions: 2,
        totalTokens: 300,
        inputTokens: 200,
        outputTokens: 100,
        cacheReadTokens: 0,
        cacheHitRate: 0,
        reasoningTokensEst: 0,
        estimatedCostUsd: 0.01,
        userMessages: 1,
        assistantMessages: 2,
      },
      byModel: [
        {
          model: 'gemini-4-neon',
          provider: 'Google',
          sessions: 1,
          turns: 1,
          totalTokens: 200,
          inputTokens: 150,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheHitRate: 0,
          estimatedCostUsd: 0.005,
          sharePercent: 66.7,
        },
        {
          model: 'claude-sonnet-4',
          provider: 'Anthropic',
          sessions: 1,
          turns: 1,
          totalTokens: 100,
          inputTokens: 50,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheHitRate: 0,
          estimatedCostUsd: 0.005,
          sharePercent: 33.3,
        },
      ],
      sessions: [
        {
          sessionId: 's1',
          title: '<b>Safe?</b>',
          model: 'gemini-4-neon',
          provider: 'Google',
          createdAt: '2026-12-03T10:00:00Z',
          lastActiveAt: '2026-12-03T10:00:00Z',
          totalTokens: 200,
          inputTokens: 150,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheHitRate: 0,
          contextUsedTokens: 150,
          userMessages: 1,
          assistantMessages: 1,
          toolCalls: 0,
          stepCount: 2,
          contextLimit: 1_000_000,
          contextPercent: 0.015,
          reasoningTokensEst: 0,
          pricingFallback: false,
          estimatedCostUsd: 0.005,
          isOrchestrator: false,
          modelSwitches: 0,
          modelBreakdown: [],
        },
        {
          sessionId: 's2',
          title: 'Other session',
          model: 'claude-sonnet-4',
          provider: 'Anthropic',
          createdAt: '2026-12-03T10:00:00Z',
          lastActiveAt: '2026-12-03T10:00:00Z',
          totalTokens: 100,
          inputTokens: 50,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheHitRate: 0,
          contextUsedTokens: 50,
          userMessages: 0,
          assistantMessages: 1,
          toolCalls: 0,
          stepCount: 1,
          contextLimit: 200_000,
          contextPercent: 0.025,
          reasoningTokensEst: 0,
          pricingFallback: false,
          estimatedCostUsd: 0.005,
          isOrchestrator: false,
          modelSwitches: 0,
          modelBreakdown: [],
        },
      ],
    };

    const html = renderStatsView(overview, 'en', '7d', 'gemini-4-neon');
    expect(html).not.toContain('<b>Safe?</b>');
    expect(html).toContain('&lt;b&gt;Safe?&lt;/b&gt;');
    expect(html).toContain('data-session-id="s1"');
    expect(html).toContain('role="button" tabindex="0" data-model-row="gemini-4-neon"');
    expect(html).toContain('role="button" tabindex="0" data-session-id="s1"');
    expect(html).not.toContain('data-session-id="s2"');
    expect(html).not.toContain('class="pricing-fallback"');

    const fallbackOverview: StatsOverview = {
      ...overview,
      sessions: overview.sessions.map((sess, idx) =>
        idx === 0 ? { ...sess, pricingFallback: true } : sess
      ),
    };
    const fallbackStatsHtml = renderStatsView(fallbackOverview, 'en', '7d', '');
    expect(fallbackStatsHtml).toContain('class="pricing-fallback"');
    expect(fallbackStatsHtml).toContain('default pricing');
  });
});

describe('UI controller', () => {
  it('stops blocking renders when iframe loses focus even with focused select or selection', () => {
    const state = createInitialState();
    const focusedDoc = {
      hasFocus: () => true,
      activeElement: { tagName: 'SELECT' },
    };
    const blurredDoc = {
      hasFocus: () => false,
      activeElement: { tagName: 'SELECT' },
    };
    const winWithSelection = {
      getSelection: () => ({ toString: () => 'selected text' }),
    };

    expect(isUserInteracting(state, focusedDoc, winWithSelection)).toBe(true);
    expect(isUserInteracting(state, blurredDoc, winWithSelection)).toBe(false);

    state.showSettingsModal = true;
    expect(isUserInteracting(state, blurredDoc, winWithSelection)).toBe(true);
  });

  it('ignores stale poll settings when settingsVersion advanced', () => {
    const state = createInitialState();
    state.settings.paused = true;
    state.settings.language = 'en';

    // Stale poll (version 1 < current 2) must be ignored
    const restartedStale = syncSettingsFromPoll(
      state,
      { language: 'vi', paused: false, refreshIntervalMs: 5000, customModels: [] },
      1,
      2
    );
    expect(restartedStale).toBe(false);
    expect(state.settings.paused).toBe(true);
    expect(state.settings.language).toBe('en');

    // Fresh poll (version 2 === current 2) applies update and flags timer restart
    const restartedFresh = syncSettingsFromPoll(
      state,
      { language: 'vi', paused: false, refreshIntervalMs: 5000, customModels: [] },
      2,
      2
    );
    expect(restartedFresh).toBe(true);
    expect(state.settings.paused).toBe(false);
    expect(state.settings.language).toBe('vi');
  });

  it('resets sessionDetail and statsModelFilter appropriately in applyToolResult', () => {
    const state = createInitialState();
    state.selectedSessionId = 's1';
    state.statsRange = '7d';
    state.statsModelFilter = 'gemini-4-neon';
    state.lastServerKey = 'old-key';

    applyToolResult(state, {
      view: 'stats',
      sessionId: 's2',
      range: 'today',
    });

    expect(state.mode).toBe('stats');
    expect(state.selectedSessionId).toBe('s2');
    expect(state.loadingSession).toBe(true);
    expect(state.statsModelFilter).toBe('');
    expect(state.statsRange).toBe('today');
    expect(state.lastServerKey).toBe('');
  });

  it('clears copiedFlag and exportNotice in resetSessionViewState', () => {
    const state = createInitialState();
    state.selectedModelFilter = 'gemini-4-neon';
    state.copiedFlag = true;
    state.exportNotice = 'Exported';
    state.expandedSteps.add(1);

    resetSessionViewState(state);

    expect(state.selectedModelFilter).toBe('');
    expect(state.copiedFlag).toBe(false);
    expect(state.exportNotice).toBe('');
    expect(state.expandedSteps.size).toBe(0);
  });

  it('renders noSessionsInRange for empty time-filtered statsView and formats numbers by locale', () => {
    const emptyToday: StatsOverview = {
      range: 'today',
      totals: {
        sessions: 0,
        totalTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheHitRate: 0,
        reasoningTokensEst: 0,
        estimatedCostUsd: 0,
        userMessages: 0,
        assistantMessages: 0,
      },
      byModel: [],
      sessions: [],
    };
    const htmlToday = renderStatsView(emptyToday, 'en', 'today', '');
    expect(htmlToday).toContain('No sessions in this time range.');
    expect(htmlToday).toContain('<td colspan="7" class="empty-state">No sessions in this time range.</td>');

    const htmlAll = renderStatsView({ ...emptyToday, range: 'all' }, 'en', 'all', '');
    expect(htmlAll).toContain('No Antigravity transcript sessions found');

    expect(fmtNum(1234567, 'en')).toBe((1234567).toLocaleString('en-US'));
    expect(fmtNum(1234567, 'vi')).toBe((1234567).toLocaleString('vi-VN'));

    const loadingRangeHtml = renderStatsView(emptyToday, 'en', '7d', '');
    expect(loadingRangeHtml).toContain('kpi-grid is-loading');
    expect(loadingRangeHtml).toContain('Loading...');
  });
});
