import './styles.css';
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type {
  InitialToolPayload,
  MessageDetail,
  PluginSettings,
  SessionDetail,
  StatsOverview,
} from '../shared/types.js';
import {
  applyToolResult,
  createInitialState,
  isUserInteracting,
  resetSessionViewState,
  syncSettingsFromPoll,
} from './controller.js';
import { bindEvents } from './events.js';
import { esc } from './format.js';
import { t } from './i18n.js';
import {
  renderSessionDetailView,
  renderSessionSelectBar,
  type SessionOption,
} from './views/sessionView.js';
import { renderSettingsModal } from './views/settingsModal.js';
import { renderStatsView } from './views/statsView.js';

const state = createInitialState();
const app = new App({ name: 'Context Monitor', version: '1.0.0' }, {});
let refreshTimer: number | null = null;
let exportNoticeTimer: number | null = null;
let topbarNoticeTimer: number | null = null;
let copiedTimer: number | null = null;
let settingsVersion = 0;
let appliedSettingsVersion = 0;
let exporting = false;

async function callAppTool<T>(
  name: string,
  args: Record<string, unknown> = {}
): Promise<T | null> {
  try {
    const res = await app.callServerTool({ name, arguments: args });
    if (res.isError) {
      console.error(`Tool ${name} error:`, res.content);
      return null;
    }
    return (res.structuredContent as T) ?? null;
  } catch (err) {
    console.error(`Tool ${name} failed:`, err);
    return null;
  }
}

async function loadSettings(): Promise<void> {
  const res = await callAppTool<{ settings: PluginSettings }>('app_get_settings');
  if (res?.settings) {
    state.settings = res.settings;
  }
}

async function saveSettings(
  partial: Partial<PluginSettings>
): Promise<boolean> {
  const myVersion = ++settingsVersion;
  state.lastServerKey = '';
  const res = await callAppTool<{ settings: PluginSettings }>('app_save_settings', {
    settings: partial,
  });
  if (res?.settings) {
    if (myVersion > appliedSettingsVersion) {
      appliedSettingsVersion = myVersion;
      state.settings = res.settings;
    }
    return true;
  }
  return false;
}

function renderIfIdle(): void {
  if (isUserInteracting(state)) {
    state.pendingRender = true;
    return;
  }
  render();
}

function setExportNotice(msg: string): void {
  state.exportNotice = msg;
  if (exportNoticeTimer !== null) {
    window.clearTimeout(exportNoticeTimer);
  }
  exportNoticeTimer = window.setTimeout(() => {
    state.exportNotice = '';
    exportNoticeTimer = null;
    renderIfIdle();
  }, 2500);
  render();
}

function setTopbarNotice(msg: string): void {
  state.topbarNotice = msg;
  if (topbarNoticeTimer !== null) {
    window.clearTimeout(topbarNoticeTimer);
  }
  topbarNoticeTimer = window.setTimeout(() => {
    state.topbarNotice = '';
    topbarNoticeTimer = null;
    renderIfIdle();
  }, 2500);
  render();
}

async function refreshStatsView(
  reqSettingsVersion: number,
  knownKey: string | undefined,
  forceRender: boolean
): Promise<string | null> {
  const reqMode = state.mode;
  const reqSubView = state.subView;
  const reqRange = state.statsRange;
  const res = await callAppTool<{
    unchanged?: boolean;
    revisionKey?: string;
    overview?: StatsOverview;
    settings?: PluginSettings;
  }>('app_list_sessions', { range: reqRange, knownKey });
  if (
    state.mode !== reqMode ||
    state.subView !== reqSubView ||
    state.statsRange !== reqRange
  ) {
    return null;
  }
  if (settingsVersion !== reqSettingsVersion) {
    if (forceRender || state.loadingSession) {
      state.queuedForceRefresh = true;
    }
    return null;
  }
  if (!res) {
    state.loadingSession = false;
    state.statsRange = state.statsOverview?.range ?? state.statsRange;
    if (forceRender) {
      state.loadError = t(state.settings.language).loadFailed;
      render();
    }
    return null;
  }
  state.loadError = '';
  state.loadingSession = false;
  if (res.unchanged) {
    if (state.pendingRender && !isUserInteracting(state)) {
      state.pendingRender = false;
      render();
    }
    return null;
  }
  if (
    syncSettingsFromPoll(
      state,
      res.settings,
      reqSettingsVersion,
      settingsVersion
    )
  ) {
    restartTimer();
  }
  if (res.overview) {
    state.statsOverview = res.overview;
    state.lastServerKey = res.revisionKey || '';
    return `${state.mode}|${state.subView}|${state.selectedSessionId}|${res.revisionKey || ''}`;
  }
  return '';
}

async function refreshSessionView(
  reqSettingsVersion: number,
  knownKey: string | undefined,
  forceRender: boolean
): Promise<string | null> {
  const reqMode = state.mode;
  const reqSubView = state.subView;
  const reqSessionId = state.selectedSessionId;
  const res = await callAppTool<{
    unchanged?: boolean;
    revisionKey?: string;
    detail?: SessionDetail | null;
    sessions?: SessionOption[];
    settings?: PluginSettings;
  }>('app_get_session', {
    sessionId: reqSessionId || undefined,
    knownKey,
  });
  if (
    state.mode !== reqMode ||
    state.subView !== reqSubView ||
    state.selectedSessionId !== reqSessionId
  ) {
    return null;
  }
  if (settingsVersion !== reqSettingsVersion) {
    if (forceRender || state.loadingSession) {
      state.queuedForceRefresh = true;
    }
    return null;
  }
  if (!res) {
    state.loadingSession = false;
    if (forceRender) {
      state.loadError = t(state.settings.language).loadFailed;
      render();
    }
    return null;
  }
  state.loadError = '';
  state.loadingSession = false;
  if (res.unchanged) {
    if (state.pendingRender && !isUserInteracting(state)) {
      state.pendingRender = false;
      render();
    }
    return null;
  }
  if (
    syncSettingsFromPoll(
      state,
      res.settings,
      reqSettingsVersion,
      settingsVersion
    )
  ) {
    restartTimer();
  }
  state.sessions = res.sessions || [];
  const detail = res.detail ?? null;
  const resolvedId = detail?.summary.sessionId ?? '';
  if (resolvedId !== state.selectedSessionId) {
    state.selectedSessionId = resolvedId;
    resetSessionViewState(state);
  }
  state.sessionDetail = detail;
  state.lastServerKey = res.revisionKey || '';
  return `${state.mode}|${state.subView}|${state.selectedSessionId}|${res.revisionKey || ''}`;
}

async function refreshData(forceRender = false): Promise<void> {
  if (state.inFlight) {
    if (forceRender) {
      state.queuedForceRefresh = true;
    }
    return;
  }
  state.inFlight = true;
  const reqSettingsVersion = settingsVersion;
  const knownKey = forceRender ? undefined : state.lastServerKey || undefined;
  try {
    const nextHash =
      state.mode === 'stats' && state.subView === 'main'
        ? await refreshStatsView(reqSettingsVersion, knownKey, forceRender)
        : await refreshSessionView(reqSettingsVersion, knownKey, forceRender);
    if (nextHash === null) {
      return;
    }

    if (!forceRender && !state.pendingRender && nextHash === state.lastDataHash) {
      return;
    }

    state.lastDataHash = nextHash;

    if (state.showSettingsModal || (!forceRender && isUserInteracting(state))) {
      state.pendingRender = true;
      return;
    }

    state.pendingRender = false;
    render();
  } finally {
    state.inFlight = false;
    if (state.queuedForceRefresh) {
      state.queuedForceRefresh = false;
      void refreshData(true);
    } else {
      state.loadingSession = false;
    }
  }
}

function restartTimer(): void {
  if (refreshTimer !== null) {
    window.clearInterval(refreshTimer);
    refreshTimer = null;
  }
  if (!state.settings.paused) {
    refreshTimer = window.setInterval(() => {
      void refreshData();
    }, state.settings.refreshIntervalMs || 3000);
  }
}

async function fetchMessageDetail(stepIndex: number): Promise<void> {
  const reqSessionId = state.selectedSessionId;
  if (
    !reqSessionId ||
    state.messageDetails.has(stepIndex) ||
    state.loadingSteps.has(stepIndex)
  ) {
    return;
  }
  state.failedSteps.delete(stepIndex);
  state.loadingSteps.add(stepIndex);
  render();
  const res = await callAppTool<{ message: MessageDetail | null }>(
    'app_get_message_detail',
    {
      sessionId: reqSessionId,
      stepIndex,
    }
  );
  if (state.selectedSessionId !== reqSessionId) {
    return;
  }
  state.loadingSteps.delete(stepIndex);
  if (res?.message && state.expandedSteps.has(stepIndex)) {
    state.failedSteps.delete(stepIndex);
    state.messageDetails.set(stepIndex, res.message);
  } else if (state.expandedSteps.has(stepIndex)) {
    state.failedSteps.add(stepIndex);
  }
  render();
}

async function toggleMessage(stepIndex: number): Promise<void> {
  if (state.expandedSteps.has(stepIndex)) {
    state.expandedSteps.delete(stepIndex);
    state.messageDetails.delete(stepIndex);
    state.failedSteps.delete(stepIndex);
    render();
    return;
  }
  state.expandedSteps.add(stepIndex);
  if (state.loadingSteps.has(stepIndex)) {
    render();
    return;
  }
  await fetchMessageDetail(stepIndex);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand below
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function handleExport(
  format: 'json' | 'markdown',
  mode: 'download' | 'copy'
): Promise<void> {
  if (!state.selectedSessionId || exporting) return;
  exporting = true;
  const s = t(state.settings.language);
  try {
    const res = await callAppTool<{
      filename?: string;
      mimeType?: string;
      content?: string;
    }>('app_export_session', {
      sessionId: state.selectedSessionId,
      format,
    });
    if (!res?.content || !res.filename) {
      setExportNotice(s.exportFailed);
      return;
    }

    if (mode === 'copy') {
      const ok = await copyTextToClipboard(res.content);
      setExportNotice(ok ? s.exportCopied : s.exportFailed);
      return;
    }

    try {
      const blob = new Blob([res.content], {
        type: res.mimeType || 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportNotice(s.exportSaved);
    } catch {
      const ok = await copyTextToClipboard(res.content);
      setExportNotice(ok ? s.exportCopied : s.exportFailed);
    }
  } finally {
    exporting = false;
  }
}

function renderTopbar(): string {
  const s = t(state.settings.language);
  const isStats = state.mode === 'stats' && state.subView === 'main';
  const titleText = isStats ? s.statsTitle : s.appTitle;

  return `
    <div class="topbar">
      <div class="topbar-left">
        ${
          state.mode === 'stats' && state.subView === 'stats-detail'
            ? `<button id="btn-back-stats">${esc(s.backToStats)}</button>`
            : `<span class="title">${esc(titleText)}</span>`
        }
      </div>
      <div class="topbar-actions">
        ${
          state.topbarNotice
            ? `<span class="export-notice" role="status" aria-live="polite">${esc(state.topbarNotice)}</span>`
            : ''
        }
        <button id="btn-toggle-pause">${esc(
          state.settings.paused ? s.resume : s.pause
        )}</button>
        <button id="btn-refresh">${esc(s.refresh)}</button>
        <select id="select-lang" aria-label="${esc(s.languageLabel)}">
          <option value="vi" ${
            state.settings.language === 'vi' ? 'selected' : ''
          }>Tiếng Việt</option>
          <option value="en" ${
            state.settings.language === 'en' ? 'selected' : ''
          }>English</option>
        </select>
        <button id="btn-settings">⚙ ${esc(s.settings)}</button>
      </div>
    </div>
  `;
}

function closeSettingsModal(): void {
  if (state.savingSettings) return;
  state.showSettingsModal = false;
  state.settingsError = '';
  state.pendingRender = false;
  render();
  document.getElementById('btn-settings')?.focus();
}

async function copySessionId(): Promise<void> {
  const idToCopy = state.selectedSessionId;
  if (!idToCopy) return;
  const ok = await copyTextToClipboard(idToCopy);
  if (!ok) {
    setTopbarNotice(t(state.settings.language).copyFailed);
    return;
  }
  state.copiedFlag = true;
  if (copiedTimer !== null) {
    window.clearTimeout(copiedTimer);
  }
  render();
  copiedTimer = window.setTimeout(() => {
    state.copiedFlag = false;
    copiedTimer = null;
    renderIfIdle();
  }, 1500);
}

function escapeAttrSelector(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function captureFocusSelector(root: HTMLElement): string | null {
  const active = document.activeElement as HTMLElement | null;
  if (
    !active ||
    !root.contains(active) ||
    active === document.body ||
    active.tagName === 'SELECT'
  ) {
    return null;
  }
  if (active.id) {
    return `#${escapeAttrSelector(active.id)}`;
  }
  const attrKeys: Array<[string, string | undefined]> = [
    ['data-step', active.dataset.step],
    ['data-model-tab', active.dataset.modelTab],
    ['data-model-row', active.dataset.modelRow],
    ['data-session-id', active.dataset.sessionId],
    ['data-range', active.dataset.range],
    ['data-idx', active.dataset.idx],
  ];
  for (const [attr, val] of attrKeys) {
    if (val !== undefined) {
      return `[${attr}="${escapeAttrSelector(val)}"]`;
    }
  }
  const ruleRow = active.closest('.rule-row[data-rule-idx]') as HTMLElement | null;
  if (ruleRow?.dataset.ruleIdx !== undefined && active.classList.length > 0) {
    return `.rule-row[data-rule-idx="${escapeAttrSelector(ruleRow.dataset.ruleIdx)}"] .${escapeAttrSelector(active.classList[0])}`;
  }
  return null;
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;
  document.documentElement.lang = state.settings.language;

  const focusSelector = captureFocusSelector(root);
  const scrollPositions = new Map<string, number>();
  root.querySelectorAll<HTMLElement>('[data-scroll-key]').forEach((el) => {
    const key = el.dataset.scrollKey;
    if (key && el.scrollTop > 0) {
      scrollPositions.set(key, el.scrollTop);
    }
  });

  const s = t(state.settings.language);
  let bodyHtml = '';
  let hasBodyData = false;

  if (!state.bootstrapped) {
    bodyHtml = `<div class="empty-state">${esc(s.loading)}</div>`;
  } else if (state.mode === 'stats' && state.subView === 'main') {
    if (state.statsOverview) {
      hasBodyData = true;
      bodyHtml = renderStatsView(
        state.statsOverview,
        state.settings.language,
        state.statsRange,
        state.statsModelFilter
      );
    } else {
      bodyHtml = `<div class="empty-state">${esc(
        state.loadError || s.noSessions
      )}</div>`;
    }
  } else if (state.sessionDetail) {
    hasBodyData = true;
    bodyHtml = renderSessionDetailView(state.sessionDetail, {
      mode: state.mode,
      lang: state.settings.language,
      sessions: state.sessions,
      selectedSessionId: state.selectedSessionId,
      selectedModelFilter: state.selectedModelFilter,
      showAllSteps: state.showAllSteps,
      copiedFlag: state.copiedFlag,
      exportNotice: state.exportNotice,
      expandedSteps: state.expandedSteps,
      loadingSteps: state.loadingSteps,
      failedSteps: state.failedSteps,
      messageDetails: state.messageDetails,
    });
  } else {
    const selectBar =
      state.mode === 'side-pane' && state.sessions.length > 0
        ? renderSessionSelectBar(
            state.sessions,
            state.selectedSessionId,
            state.settings.language
          )
        : '';
    const emptyMsg = state.loadingSession
      ? s.loading
      : state.loadError || s.noSessions;
    bodyHtml = `${selectBar}<div class="empty-state">${esc(emptyMsg)}</div>`;
  }

  root.innerHTML = `
    <div class="container">
      ${renderTopbar()}
      ${
        state.loadError && hasBodyData
          ? `<div class="load-error-banner" role="alert">${esc(state.loadError)}</div>`
          : ''
      }
      ${bodyHtml}
    </div>
    ${renderSettingsModal(
      state.showSettingsModal,
      state.settings.language,
      state.draftRules,
      state.settingsError,
      state.savingSettings,
      state.draftRefreshIntervalMs
    )}
  `;

  bindEvents({
    state,
    render,
    refreshData,
    saveSettings,
    restartTimer,
    fetchMessageDetail,
    toggleMessage,
    handleExport,
    copySessionId,
    setTopbarNotice,
    closeSettingsModal,
  });

  if (scrollPositions.size > 0) {
    root.querySelectorAll<HTMLElement>('[data-scroll-key]').forEach((el) => {
      const key = el.dataset.scrollKey;
      const top = key ? scrollPositions.get(key) : undefined;
      if (top !== undefined) {
        el.scrollTop = top;
      }
    });
  }

  if (focusSelector) {
    try {
      root.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: true });
    } catch {
      // Ignore invalid selector from dynamic attributes
    }
  }
}

window.addEventListener('keydown', (e) => {
  if (!state.showSettingsModal) return;
  if (e.key === 'Escape') {
    closeSettingsModal();
    return;
  }
  if (e.key === 'Tab') {
    const modal = document.querySelector<HTMLElement>('.modal');
    if (!modal) return;
    const focusable = Array.from(
      modal.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!modal.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

window.addEventListener('blur', () => {
  if (state.pendingRender && !state.showSettingsModal) {
    state.pendingRender = false;
    render();
  }
});

// Register MCP App handlers BEFORE connect()
app.ontoolresult = (result) => {
  applyToolResult(state, result.structuredContent as InitialToolPayload | undefined);
  if (state.bootstrapped) {
    void refreshData(true);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function bootstrap(): Promise<void> {
  render();
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    await loadSettings();
    state.bootstrapped = true;
    await refreshData(true);
    restartTimer();
  } catch (err) {
    console.error('context-monitor bootstrap failed:', err);
    state.bootstrapped = true;
    state.loadError = t(state.settings.language).loadFailed;
    render();
  }
}

void bootstrap();
