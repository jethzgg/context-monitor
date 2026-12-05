import {
  MAX_CUSTOM_MODELS,
  type Language,
  type PluginSettings,
  type TimeRange,
} from '../shared/types.js';
import { resetSessionViewState, type AppState } from './controller.js';
import { t } from './i18n.js';
import {
  readDraftRulesFromDom,
  readRefreshIntervalMsFromDom,
  validateSettingsDomInputs,
} from './views/settingsModal.js';

export interface EventDeps {
  state: AppState;
  render: () => void;
  refreshData: (forceRender?: boolean) => Promise<void>;
  saveSettings: (partial: Partial<PluginSettings>) => Promise<boolean>;
  restartTimer: () => void;
  fetchMessageDetail: (stepIndex: number) => Promise<void>;
  toggleMessage: (stepIndex: number) => Promise<void>;
  handleExport: (
    format: 'json' | 'markdown',
    mode: 'download' | 'copy'
  ) => Promise<void>;
  copySessionId: () => Promise<void>;
  setTopbarNotice: (msg: string) => void;
  closeSettingsModal: () => void;
}

function onActivate(
  el: Element | null,
  handler: () => void
): void {
  if (!el) return;
  el.addEventListener('click', handler);
  el.addEventListener('keydown', (e) => {
    const ke = e as KeyboardEvent;
    if (ke.key === 'Enter' || ke.key === ' ') {
      ke.preventDefault();
      handler();
    }
  });
}

function bindTopbarEvents(deps: EventDeps): void {
  const { state } = deps;

  document.getElementById('btn-toggle-pause')?.addEventListener('click', () => {
    if (state.togglingPause) return;
    state.togglingPause = true;
    void (async () => {
      try {
        const ok = await deps.saveSettings({ paused: !state.settings.paused });
        if (ok) {
          deps.restartTimer();
          deps.render();
          if (!state.settings.paused) {
            void deps.refreshData(true);
          }
        } else {
          deps.setTopbarNotice(t(state.settings.language).saveFailed);
        }
      } finally {
        state.togglingPause = false;
      }
    })();
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    const isStatsMain = state.mode === 'stats' && state.subView === 'main';
    void deps.refreshData(true);
    if (!isStatsMain && state.expandedSteps.size > 0) {
      state.messageDetails.clear();
      const steps = Array.from(state.expandedSteps);
      void (async () => {
        let cursor = 0;
        const workers = Array.from(
          { length: Math.min(2, steps.length) },
          async () => {
            while (cursor < steps.length) {
              const step = steps[cursor++];
              if (state.expandedSteps.has(step)) {
                await deps.fetchMessageDetail(step);
              }
            }
          }
        );
        await Promise.all(workers);
      })();
    }
  });

  document.getElementById('select-lang')?.addEventListener('change', (e) => {
    const selectEl = e.target as HTMLSelectElement;
    const lang = selectEl.value as Language;
    selectEl.blur?.();
    void (async () => {
      const ok = await deps.saveSettings({ language: lang });
      if (ok) {
        deps.render();
      } else {
        deps.setTopbarNotice(t(state.settings.language).saveFailed);
      }
    })();
  });

  document.getElementById('select-lang')?.addEventListener('blur', () => {
    if (state.pendingRender) {
      state.pendingRender = false;
      deps.render();
    }
  });

  document.getElementById('btn-settings')?.addEventListener('click', () => {
    state.draftRules = state.settings.customModels.map((r) => ({ ...r }));
    state.draftRefreshIntervalMs = state.settings.refreshIntervalMs;
    state.settingsError = '';
    state.showSettingsModal = true;
    deps.render();
    (
      document.getElementById('input-refresh-interval') as HTMLElement | null
    )?.focus?.();
  });

  document.getElementById('btn-back-stats')?.addEventListener('click', () => {
    state.subView = 'main';
    state.loadError = '';
    state.lastServerKey = '';
    resetSessionViewState(state);
    deps.render();
    void deps.refreshData(true);
  });
}

function bindSessionEvents(deps: EventDeps): void {
  const { state } = deps;

  document.getElementById('select-session')?.addEventListener('change', (e) => {
    const selectEl = e.target as HTMLSelectElement;
    state.selectedSessionId = selectEl.value;
    selectEl.blur?.();
    state.sessionDetail = null;
    state.loadError = '';
    state.loadingSession = true;
    state.lastServerKey = '';
    resetSessionViewState(state);
    deps.render();
    void deps.refreshData(true);
  });

  document.getElementById('select-session')?.addEventListener('blur', () => {
    if (state.pendingRender) {
      state.pendingRender = false;
      deps.render();
    }
  });

  document.querySelectorAll('.model-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedModelFilter = (btn as HTMLElement).dataset.modelTab ?? '';
      deps.render();
    });
  });

  document.getElementById('btn-toggle-steps')?.addEventListener('click', () => {
    state.showAllSteps = !state.showAllSteps;
    deps.render();
  });

  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    void deps.handleExport('json', 'download');
  });

  document.getElementById('btn-export-md')?.addEventListener('click', () => {
    void deps.handleExport('markdown', 'download');
  });

  document.getElementById('btn-copy-json')?.addEventListener('click', () => {
    void deps.handleExport('json', 'copy');
  });

  document.getElementById('btn-copy-md')?.addEventListener('click', () => {
    void deps.handleExport('markdown', 'copy');
  });

  onActivate(document.getElementById('btn-copy-id'), () => {
    void deps.copySessionId();
  });

  document.querySelectorAll('.msg-summary').forEach((el) => {
    onActivate(el, () => {
      const step = Number((el as HTMLElement).dataset.step);
      if (!Number.isNaN(step)) {
        void deps.toggleMessage(step);
      }
    });
  });
}

function bindStatsEvents(deps: EventDeps): void {
  const { state } = deps;

  document.querySelectorAll('.model-bar-row.clickable').forEach((row) => {
    onActivate(row, () => {
      const model = (row as HTMLElement).dataset.modelRow || '';
      state.statsModelFilter = state.statsModelFilter === model ? '' : model;
      deps.render();
    });
  });

  document
    .getElementById('btn-clear-model-filter')
    ?.addEventListener('click', () => {
      state.statsModelFilter = '';
      deps.render();
    });

  document.querySelectorAll('.range-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.statsRange = (btn as HTMLElement).dataset.range as TimeRange;
      state.statsModelFilter = '';
      state.lastServerKey = '';
      deps.render();
      void deps.refreshData(true);
    });
  });

  document.querySelectorAll('tr.clickable-row').forEach((row) => {
    onActivate(row, () => {
      const id = (row as HTMLElement).dataset.sessionId;
      if (id) {
        state.selectedSessionId = id;
        state.sessionDetail = null;
        state.loadError = '';
        state.loadingSession = true;
        state.lastServerKey = '';
        resetSessionViewState(state);
        state.selectedModelFilter = state.statsModelFilter || '';
        state.subView = 'stats-detail';
        deps.render();
        void deps.refreshData(true);
      }
    });
  });
}

function bindSettingsModalEvents(deps: EventDeps): void {
  const { state } = deps;

  document.getElementById('btn-add-rule')?.addEventListener('click', () => {
    state.draftRules = readDraftRulesFromDom();
    state.draftRefreshIntervalMs = readRefreshIntervalMsFromDom(
      state.draftRefreshIntervalMs
    );
    if (state.draftRules.length >= MAX_CUSTOM_MODELS) {
      return;
    }
    state.draftRules.push({
      pattern: '',
      contextLimit: 200_000,
      inputPer1M: 1.0,
      outputPer1M: 5.0,
      cacheReadPer1M: 0.1,
    });
    deps.render();
  });

  document.querySelectorAll('.btn-del-rule').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.draftRules = readDraftRulesFromDom();
      state.draftRefreshIntervalMs = readRefreshIntervalMsFromDom(
        state.draftRefreshIntervalMs
      );
      const idx = Number((btn as HTMLElement).dataset.idx);
      if (
        !Number.isInteger(idx) ||
        idx < 0 ||
        idx >= state.draftRules.length
      ) {
        return;
      }
      state.draftRules.splice(idx, 1);
      deps.render();
    });
  });

  document
    .getElementById('modal-backdrop')
    ?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) {
        deps.closeSettingsModal();
      }
    });

  document
    .getElementById('btn-cancel-settings')
    ?.addEventListener('click', () => {
      deps.closeSettingsModal();
    });

  document.getElementById('btn-save-settings')?.addEventListener('click', () => {
    if (state.savingSettings) return;
    if (!validateSettingsDomInputs()) {
      const errMsg = t(state.settings.language).invalidSettingsInput;
      state.settingsError = errMsg;
      const errEl = document.getElementById('modal-error');
      if (errEl) {
        errEl.textContent = errMsg;
        errEl.removeAttribute('hidden');
      } else {
        deps.render();
      }
      return;
    }
    const rawDrafts = readDraftRulesFromDom();
    const refreshIntervalMs = readRefreshIntervalMsFromDom(
      state.settings.refreshIntervalMs
    );
    state.draftRules = rawDrafts;
    state.draftRefreshIntervalMs = refreshIntervalMs;
    state.savingSettings = true;
    state.settingsError = '';
    const cleaned = rawDrafts
      .filter((r) => r.pattern.trim().length > 0)
      .slice(0, MAX_CUSTOM_MODELS);
    deps.render();
    void (async () => {
      try {
        const ok = await deps.saveSettings({
          customModels: cleaned,
          refreshIntervalMs,
        });
        if (!ok) {
          state.savingSettings = false;
          state.draftRules = rawDrafts;
          state.settingsError = t(state.settings.language).saveFailed;
          deps.render();
          return;
        }
        state.savingSettings = false;
        state.showSettingsModal = false;
        state.settingsError = '';
        deps.restartTimer();
        deps.render();
        await deps.refreshData(true);
      } catch {
        state.savingSettings = false;
        state.settingsError = t(state.settings.language).saveFailed;
        deps.render();
      }
    })();
  });
}

export function bindEvents(deps: EventDeps): void {
  bindTopbarEvents(deps);
  bindSessionEvents(deps);
  bindStatsEvents(deps);
  bindSettingsModalEvents(deps);
}
