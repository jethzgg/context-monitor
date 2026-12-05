import type {
  AppViewMode,
  InitialToolPayload,
  MessageDetail,
  ModelPricingRule,
  PluginSettings,
  SessionDetail,
  StatsOverview,
  TimeRange,
} from '../shared/types.js';
import type { SessionOption } from './views/sessionView.js';

export interface AppState {
  mode: AppViewMode;
  subView: 'main' | 'stats-detail';
  settings: PluginSettings;
  sessions: SessionOption[];
  selectedSessionId: string;
  sessionDetail: SessionDetail | null;
  statsRange: TimeRange;
  statsOverview: StatsOverview | null;
  showAllSteps: boolean;
  expandedSteps: Set<number>;
  messageDetails: Map<number, MessageDetail>;
  loadingSteps: Set<number>;
  failedSteps: Set<number>;
  showSettingsModal: boolean;
  draftRules: ModelPricingRule[];
  draftRefreshIntervalMs: number;
  settingsError: string;
  loadError: string;
  loadingSession: boolean;
  savingSettings: boolean;
  togglingPause: boolean;
  copiedFlag: boolean;
  exportNotice: string;
  topbarNotice: string;
  inFlight: boolean;
  bootstrapped: boolean;
  queuedForceRefresh: boolean;
  selectedModelFilter: string;
  statsModelFilter: string;
  lastDataHash: string;
  lastServerKey: string;
  pendingRender: boolean;
}

export interface InteractionDocLike {
  hasFocus(): boolean;
  activeElement: { tagName: string } | null;
}

export interface InteractionWinLike {
  getSelection(): { toString(): string } | null;
}

export function createInitialState(): AppState {
  return {
    mode: 'side-pane',
    subView: 'main',
    settings: {
      language: 'vi',
      refreshIntervalMs: 3000,
      paused: false,
      customModels: [],
    },
    sessions: [],
    selectedSessionId: '',
    sessionDetail: null,
    statsRange: '7d',
    statsOverview: null,
    showAllSteps: false,
    expandedSteps: new Set(),
    messageDetails: new Map(),
    loadingSteps: new Set(),
    failedSteps: new Set(),
    showSettingsModal: false,
    draftRules: [],
    draftRefreshIntervalMs: 3000,
    settingsError: '',
    loadError: '',
    loadingSession: false,
    savingSettings: false,
    togglingPause: false,
    copiedFlag: false,
    exportNotice: '',
    topbarNotice: '',
    inFlight: false,
    bootstrapped: false,
    queuedForceRefresh: false,
    selectedModelFilter: '',
    statsModelFilter: '',
    lastDataHash: '',
    lastServerKey: '',
    pendingRender: false,
  };
}

export function resetSessionViewState(state: AppState): void {
  state.selectedModelFilter = '';
  state.copiedFlag = false;
  state.exportNotice = '';
  state.expandedSteps.clear();
  state.messageDetails.clear();
  state.loadingSteps.clear();
  state.failedSteps.clear();
}

export function isUserInteracting(
  state: AppState,
  doc: InteractionDocLike | undefined = typeof document !== 'undefined'
    ? document
    : undefined,
  win: InteractionWinLike | undefined = typeof window !== 'undefined'
    ? window
    : undefined
): boolean {
  if (state.showSettingsModal) return true;
  if (!doc || !doc.hasFocus()) return false;
  if (win?.getSelection()?.toString()) return true;
  const active = doc.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  return tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA';
}

export function syncSettingsFromPoll(
  state: AppState,
  incoming: PluginSettings | undefined,
  reqSettingsVersion: number,
  currentSettingsVersion: number
): boolean {
  if (!incoming || currentSettingsVersion !== reqSettingsVersion) {
    return false;
  }
  const timingChanged =
    incoming.paused !== state.settings.paused ||
    incoming.refreshIntervalMs !== state.settings.refreshIntervalMs;
  state.settings = incoming;
  return timingChanged;
}

export function applyToolResult(
  state: AppState,
  payload: InitialToolPayload | undefined
): void {
  if (payload?.view) {
    state.mode = payload.view;
    state.subView = 'main';
    state.lastServerKey = '';
  }
  if (payload?.sessionId && payload.sessionId !== state.selectedSessionId) {
    state.selectedSessionId = payload.sessionId;
    state.sessionDetail = null;
    state.loadError = '';
    state.loadingSession = true;
    state.lastServerKey = '';
    resetSessionViewState(state);
  }
  if (payload?.range) {
    if (payload.range !== state.statsRange) {
      state.statsModelFilter = '';
      state.lastServerKey = '';
    }
    state.statsRange = payload.range;
  }
}
