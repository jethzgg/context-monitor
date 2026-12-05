import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../src/ui/controller.js';
import { bindEvents, type EventDeps } from '../src/ui/events.js';

type Listener = (ev: unknown) => void;

class MockElement {
  id = '';
  value = '';
  textContent = '';
  hidden = false;
  dataset: Record<string, string> = {};
  private listeners = new Map<string, Listener[]>();
  private childrenBySelector = new Map<string, MockElement[]>();

  constructor(opts?: {
    id?: string;
    value?: string;
    hidden?: boolean;
    dataset?: Record<string, string>;
  }) {
    if (opts?.id) this.id = opts.id;
    if (opts?.value !== undefined) this.value = opts.value;
    if (opts?.hidden !== undefined) this.hidden = opts.hidden;
    if (opts?.dataset) this.dataset = opts.dataset;
  }

  removeAttribute(name: string): void {
    if (name === 'hidden') this.hidden = false;
  }

  focus = vi.fn();
  blur = vi.fn();

  addEventListener(type: string, cb: Listener): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }

  dispatch(type: string, ev: Record<string, unknown> = {}): void {
    const eventObj = {
      target: this,
      currentTarget: this,
      preventDefault: vi.fn(),
      ...ev,
    };
    for (const cb of this.listeners.get(type) ?? []) {
      cb(eventObj);
    }
  }

  setChild(selector: string, el: MockElement): void {
    this.childrenBySelector.set(selector, [el]);
  }

  querySelector(selector: string): MockElement | null {
    return this.childrenBySelector.get(selector)?.[0] ?? null;
  }
}

class MockDocument {
  private byId = new Map<string, MockElement>();
  private bySelectorAll = new Map<string, MockElement[]>();

  registerId(el: MockElement): MockElement {
    this.byId.set(el.id, el);
    return el;
  }

  registerAll(selector: string, els: MockElement[]): void {
    this.bySelectorAll.set(selector, els);
  }

  getElementById(id: string): MockElement | null {
    return this.byId.get(id) ?? null;
  }

  querySelectorAll(selector: string): MockElement[] {
    return this.bySelectorAll.get(selector) ?? [];
  }
}

function makeDeps(overrides: Partial<EventDeps> = {}): EventDeps {
  return {
    state: createInitialState(),
    render: vi.fn(),
    refreshData: vi.fn().mockResolvedValue(undefined),
    saveSettings: vi.fn().mockResolvedValue(true),
    restartTimer: vi.fn(),
    fetchMessageDetail: vi.fn().mockResolvedValue(undefined),
    toggleMessage: vi.fn().mockResolvedValue(undefined),
    handleExport: vi.fn().mockResolvedValue(undefined),
    copySessionId: vi.fn().mockResolvedValue(undefined),
    setTopbarNotice: vi.fn(),
    closeSettingsModal: vi.fn(),
    ...overrides,
  };
}

const originalDocument = globalThis.document;

afterEach(() => {
  if (originalDocument === undefined) {
    delete (globalThis as { document?: unknown }).document;
  } else {
    globalThis.document = originalDocument;
  }
});

describe('UI bindEvents', () => {
  it('handles pause toggle, language change, and refresh with expanded steps', async () => {
    const doc = new MockDocument();
    const btnPause = doc.registerId(new MockElement({ id: 'btn-toggle-pause' }));
    const selectLang = doc.registerId(
      new MockElement({ id: 'select-lang', value: 'en' })
    );
    const selectSession = doc.registerId(
      new MockElement({ id: 'select-session', value: 'sess-2' })
    );
    const btnRefresh = doc.registerId(new MockElement({ id: 'btn-refresh' }));
    globalThis.document = doc as unknown as Document;

    const deps = makeDeps();
    deps.state.expandedSteps.add(2);
    deps.state.expandedSteps.add(5);
    bindEvents(deps);

    btnPause.dispatch('click');
    await Promise.resolve();
    await Promise.resolve();
    expect(deps.saveSettings).toHaveBeenCalledWith({ paused: true });
    expect(deps.restartTimer).toHaveBeenCalledTimes(1);

    // Resuming (paused: false) triggers immediate refreshData(true)
    deps.state.settings.paused = true;
    (deps.saveSettings as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
      deps.state.settings.paused = false;
      return true;
    });
    btnPause.dispatch('click');
    await Promise.resolve();
    await Promise.resolve();
    expect(deps.saveSettings).toHaveBeenCalledWith({ paused: false });
    expect(deps.refreshData).toHaveBeenCalledWith(true);

    selectLang.dispatch('change');
    await Promise.resolve();
    await Promise.resolve();
    expect(selectLang.blur).toHaveBeenCalledTimes(1);
    expect(deps.saveSettings).toHaveBeenCalledWith({ language: 'en' });

    btnRefresh.dispatch('click');
    await new Promise((r) => setTimeout(r, 10));
    expect(deps.refreshData).toHaveBeenCalledWith(true);
    expect(deps.fetchMessageDetail).toHaveBeenCalledWith(2);
    expect(deps.fetchMessageDetail).toHaveBeenCalledWith(5);

    selectSession.dispatch('change');
    expect(selectSession.blur).toHaveBeenCalledTimes(1);
    expect(deps.state.selectedSessionId).toBe('sess-2');
    expect(deps.state.expandedSteps.size).toBe(0);
  });

  it('handles range switch and keyboard Enter/Space activation on clickable elements', async () => {
    const doc = new MockDocument();
    const rangeBtn = new MockElement({ dataset: { range: '30d' } });
    const row = new MockElement({ dataset: { sessionId: 'sess-xyz' } });
    const copyId = doc.registerId(new MockElement({ id: 'btn-copy-id' }));
    const msgRow = new MockElement({ dataset: { step: '3' } });
    doc.registerAll('.range-btn', [rangeBtn]);
    doc.registerAll('tr.clickable-row', [row]);
    doc.registerAll('.msg-summary', [msgRow]);
    globalThis.document = doc as unknown as Document;

    const deps = makeDeps();
    deps.state.statsModelFilter = 'gemini-4-neon';
    bindEvents(deps);

    rangeBtn.dispatch('click');
    expect(deps.state.statsRange).toBe('30d');
    expect(deps.state.statsModelFilter).toBe('');
    expect(deps.render).toHaveBeenCalledTimes(1);
    expect(deps.refreshData).toHaveBeenCalledWith(true);

    // Space activates copySessionId
    const preventDefault = vi.fn();
    copyId.dispatch('keydown', { key: ' ', preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(deps.copySessionId).toHaveBeenCalledTimes(1);

    // Enter activates message toggle
    msgRow.dispatch('keydown', { key: 'Enter' });
    expect(deps.toggleMessage).toHaveBeenCalledWith(3);

    // Enter drills into stats-detail session view
    deps.state.statsModelFilter = 'claude-sonnet-4';
    row.dispatch('keydown', { key: 'Enter' });
    expect(deps.state.selectedSessionId).toBe('sess-xyz');
    expect(deps.state.subView).toBe('stats-detail');
    expect(deps.state.selectedModelFilter).toBe('claude-sonnet-4');
  });

  it('saves customModels + refreshIntervalMs, guards concurrent clicks, and restarts timer', async () => {
    const doc = new MockDocument();
    const intervalInput = doc.registerId(
      new MockElement({ id: 'input-refresh-interval', value: '15' })
    );
    const btnAdd = doc.registerId(new MockElement({ id: 'btn-add-rule' }));
    const btnDel = new MockElement({ dataset: { idx: '0' } });
    const btnSave = doc.registerId(new MockElement({ id: 'btn-save-settings' }));

    const ruleRow = new MockElement();
    ruleRow.setChild('.rule-pattern', new MockElement({ value: 'my-model' }));
    ruleRow.setChild('.rule-limit', new MockElement({ value: '500000' }));
    ruleRow.setChild('.rule-in', new MockElement({ value: '1.5' }));
    ruleRow.setChild('.rule-out', new MockElement({ value: '6' }));
    ruleRow.setChild('.rule-cache', new MockElement({ value: '0.15' }));

    doc.registerAll('#rules-container .rule-row', [ruleRow]);
    doc.registerAll('.btn-del-rule', [btnDel]);
    globalThis.document = doc as unknown as Document;

    let resolveSave!: (ok: boolean) => void;
    const saveSettings = vi.fn().mockImplementation(
      () =>
        new Promise<boolean>((r) => {
          resolveSave = r;
        })
    );
    const deps = makeDeps({ saveSettings });
    deps.state.showSettingsModal = true;
    bindEvents(deps);

    // Adding a rule preserves draftRefreshIntervalMs
    btnAdd.dispatch('click');
    expect(deps.state.draftRefreshIntervalMs).toBe(15_000);
    expect(deps.state.draftRules).toHaveLength(2);

    // Deleting rule 0 removes it from draftRules
    btnDel.dispatch('click');
    expect(deps.state.draftRules).toHaveLength(0);

    // Trigger save and test double-click guard
    intervalInput.value = '10';
    btnSave.dispatch('click');
    expect(deps.state.savingSettings).toBe(true);
    btnSave.dispatch('click');
    expect(saveSettings).toHaveBeenCalledTimes(1);
    expect(saveSettings).toHaveBeenCalledWith({
      customModels: [
        {
          pattern: 'my-model',
          contextLimit: 500_000,
          inputPer1M: 1.5,
          outputPer1M: 6,
          cacheReadPer1M: 0.15,
        },
      ],
      refreshIntervalMs: 10_000,
    });

    resolveSave(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(deps.state.savingSettings).toBe(false);
    expect(deps.state.showSettingsModal).toBe(false);
    expect(deps.restartTimer).toHaveBeenCalledTimes(1);
    expect(deps.refreshData).toHaveBeenCalledWith(true);
  });

  it('ignores invalid or out-of-bounds dataset.idx on .btn-del-rule', () => {
    const doc = new MockDocument();
    const badNaN = new MockElement({ dataset: { idx: 'not-a-number' } });
    const badNeg = new MockElement({ dataset: { idx: '-1' } });
    const badOob = new MockElement({ dataset: { idx: '5' } });
    const ruleRow = new MockElement();
    ruleRow.setChild('.rule-pattern', new MockElement({ value: 'keep-me' }));
    ruleRow.setChild('.rule-limit', new MockElement({ value: '200000' }));
    ruleRow.setChild('.rule-in', new MockElement({ value: '1' }));
    ruleRow.setChild('.rule-out', new MockElement({ value: '2' }));
    ruleRow.setChild('.rule-cache', new MockElement({ value: '0.1' }));

    doc.registerAll('#rules-container .rule-row', [ruleRow]);
    doc.registerAll('.btn-del-rule', [badNaN, badNeg, badOob]);
    globalThis.document = doc as unknown as Document;

    const deps = makeDeps();
    bindEvents(deps);

    badNaN.dispatch('click');
    badNeg.dispatch('click');
    badOob.dispatch('click');

    expect(deps.state.draftRules).toHaveLength(1);
    expect(deps.state.draftRules[0].pattern).toBe('keep-me');
    expect(deps.render).not.toHaveBeenCalled();
  });

  it('shows validation error in-place without calling render or overwriting draft inputs, and guards Pause double-click', async () => {
    const doc = new MockDocument();
    const intervalInput = doc.registerId(
      new MockElement({ id: 'input-refresh-interval', value: '0' })
    );
    const modalError = doc.registerId(
      new MockElement({ id: 'modal-error', hidden: true })
    );
    const btnSave = doc.registerId(new MockElement({ id: 'btn-save-settings' }));
    const btnPause = doc.registerId(new MockElement({ id: 'btn-toggle-pause' }));

    const ruleRow = new MockElement();
    ruleRow.setChild('.rule-pattern', new MockElement({ value: 'gemini-4-neon' }));
    ruleRow.setChild('.rule-limit', new MockElement({ value: '200000' }));
    ruleRow.setChild('.rule-in', new MockElement({ value: '1' }));
    ruleRow.setChild('.rule-out', new MockElement({ value: '2' }));
    ruleRow.setChild('.rule-cache', new MockElement({ value: '0.1' }));

    doc.registerAll('#rules-container .rule-row', [ruleRow]);
    globalThis.document = doc as unknown as Document;

    let resolvePause!: (ok: boolean) => void;
    const saveSettings = vi.fn().mockImplementation(
      () =>
        new Promise<boolean>((r) => {
          resolvePause = r;
        })
    );
    const deps = makeDeps({ saveSettings });
    deps.state.settings.language = 'en';
    deps.state.draftRefreshIntervalMs = 3000;
    bindEvents(deps);

    // Invalid interval (0 < 1): updates #modal-error in place without calling render() or overwriting drafts
    btnSave.dispatch('click');
    expect(deps.saveSettings).not.toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
    expect(deps.state.settingsError).toContain('Invalid settings input');
    expect(modalError.hidden).toBe(false);
    expect(modalError.textContent).toContain('Invalid settings input');
    expect(intervalInput.value).toBe('0');
    expect(deps.state.draftRefreshIntervalMs).toBe(3000);
    expect(deps.state.savingSettings).toBe(false);

    // Valid interval, but negative price in rule row
    intervalInput.value = '5';
    ruleRow.querySelector('.rule-in')!.value = '-2';
    deps.state.settingsError = '';
    modalError.hidden = true;
    btnSave.dispatch('click');
    expect(deps.saveSettings).not.toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
    expect(modalError.hidden).toBe(false);
    expect(ruleRow.querySelector('.rule-in')!.value).toBe('-2');

    // Double-clicking Pause while in-flight triggers only one saveSettings call
    btnPause.dispatch('click');
    btnPause.dispatch('click');
    expect(saveSettings).toHaveBeenCalledTimes(1);
    expect(deps.state.togglingPause).toBe(true);
    resolvePause(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(deps.state.togglingPause).toBe(false);
  });

  it('focuses #input-refresh-interval when opening Settings Modal', () => {
    const doc = new MockDocument();
    const btnSettings = doc.registerId(new MockElement({ id: 'btn-settings' }));
    const intervalInput = doc.registerId(
      new MockElement({ id: 'input-refresh-interval', value: '3' })
    );
    globalThis.document = doc as unknown as Document;

    const deps = makeDeps();
    bindEvents(deps);

    btnSettings.dispatch('click');
    expect(deps.state.showSettingsModal).toBe(true);
    expect(deps.render).toHaveBeenCalledTimes(1);
    expect(intervalInput.focus).toHaveBeenCalledTimes(1);
  });
});
