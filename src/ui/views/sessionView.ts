import type {
  AppViewMode,
  CompactMessage,
  Language,
  MessageDetail,
  SessionDetail,
} from '../../shared/types.js';
import { esc, fmtCost, fmtNum, fmtTime } from '../format.js';
import { t } from '../i18n.js';

export interface SessionOption {
  sessionId: string;
  title: string;
}

export interface SessionViewContext {
  mode: AppViewMode;
  lang: Language;
  sessions: SessionOption[];
  selectedSessionId: string;
  selectedModelFilter: string;
  showAllSteps: boolean;
  copiedFlag: boolean;
  exportNotice: string;
  expandedSteps: Set<number>;
  loadingSteps: Set<number>;
  failedSteps?: Set<number>;
  messageDetails: Map<number, MessageDetail>;
}

export function renderSessionSelectBar(
  sessions: SessionOption[],
  selectedSessionId: string,
  lang: Language = 'en'
): string {
  return `
    <div class="session-bar">
      <select id="select-session" class="session-select" aria-label="${esc(
        t(lang).sessionLabel
      )}">
        ${sessions
          .map(
            (opt) => `
          <option value="${esc(opt.sessionId)}" ${
              opt.sessionId === selectedSessionId ? 'selected' : ''
            }>
            ${esc(opt.title)} (${esc(opt.sessionId.slice(0, 8))})
          </option>
        `
          )
          .join('')}
      </select>
    </div>
  `;
}

interface DisplayMetrics {
  provider: string;
  model: string;
  contextLimit: number;
  totalTokens: number;
  contextUsed: number;
  contextPercent: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheRead: number;
  cacheHit: number;
  assistantMsgs: number;
  totalMsgs: number;
  cost: number;
  pricingFallback: boolean;
}

function resolveDisplayMetrics(
  sum: SessionDetail['summary'],
  activeMb: SessionDetail['summary']['modelBreakdown'][number] | undefined
): DisplayMetrics {
  const contextLimit = activeMb ? activeMb.contextLimit : sum.contextLimit;
  const contextUsed = activeMb ? activeMb.lastContextUsed : sum.contextUsedTokens;
  const assistantMsgs = activeMb
    ? (activeMb.assistantMessages ?? activeMb.turns)
    : sum.assistantMessages;
  return {
    provider: activeMb ? activeMb.provider : sum.provider,
    model: activeMb ? activeMb.model : sum.model,
    contextLimit,
    totalTokens: activeMb ? activeMb.totalTokens : sum.totalTokens,
    contextUsed,
    contextPercent:
      contextLimit > 0 ? Math.min(100, (contextUsed / contextLimit) * 100) : 0,
    inputTokens: activeMb ? activeMb.inputTokens : sum.inputTokens,
    outputTokens: activeMb ? activeMb.outputTokens : sum.outputTokens,
    reasoningTokens: activeMb ? activeMb.reasoningTokensEst : sum.reasoningTokensEst,
    cacheRead: activeMb ? activeMb.cacheReadTokens : sum.cacheReadTokens,
    cacheHit: activeMb ? activeMb.cacheHitRate : sum.cacheHitRate,
    assistantMsgs,
    totalMsgs: sum.userMessages + assistantMsgs,
    cost: activeMb ? activeMb.estimatedCostUsd : sum.estimatedCostUsd,
    pricingFallback: activeMb ? activeMb.pricingFallback : sum.pricingFallback,
  };
}

function renderKvGrid(
  sum: SessionDetail['summary'],
  m: DisplayMetrics,
  ctx: SessionViewContext
): string {
  const { lang } = ctx;
  const s = t(lang);
  return `
    <div class="kv-grid">
      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.sessionLabel)}</span>
        <span id="btn-copy-id" class="kv-cell-val mono clickable" role="button" tabindex="0" title="${esc(
          s.clickToCopy
        )}">${esc(
          sum.sessionId
        )}${ctx.copiedFlag ? ` (${esc(s.copied)})` : ''}</span>
      </div>
      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.totalMessages)}</span>
        <span class="kv-cell-val">${fmtNum(m.totalMsgs, lang)}</span>
      </div>

      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.provider)}</span>
        <span class="kv-cell-val">${esc(m.provider)}</span>
      </div>
      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.model)}</span>
        <span class="kv-cell-val">${esc(m.model)}</span>
      </div>

      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.contextWindow)}</span>
        <span class="kv-cell-val">${fmtNum(m.contextLimit, lang)}</span>
      </div>
      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.totalTokens)}</span>
        <span class="kv-cell-val">${fmtNum(m.totalTokens, lang)}</span>
      </div>

      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.usagePercent)}</span>
        <span class="kv-cell-val">${m.contextPercent.toFixed(
          1
        )}%<span class="kv-sub-muted">(${fmtNum(
          m.contextUsed,
          lang
        )})</span></span>
      </div>
      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.inputTokens)}</span>
        <span class="kv-cell-val">${fmtNum(m.inputTokens, lang)}</span>
      </div>

      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.outputTokens)}</span>
        <span class="kv-cell-val">${fmtNum(m.outputTokens, lang)}</span>
      </div>
      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.reasoningTokens)}</span>
        <span class="kv-cell-val">~${fmtNum(m.reasoningTokens, lang)}</span>
      </div>

      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.cacheReadLabel)}</span>
        <span class="kv-cell-val">${fmtNum(
          m.cacheRead,
          lang
        )}<span class="kv-sub-muted">(${m.cacheHit.toFixed(
          1
        )}%)</span></span>
      </div>
      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.userMessagesLabel)}</span>
        <span class="kv-cell-val">${fmtNum(sum.userMessages, lang)}</span>
      </div>

      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.assistantMessagesLabel)}</span>
        <span class="kv-cell-val">${fmtNum(m.assistantMsgs, lang)}</span>
      </div>
      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.totalCostLabel)}</span>
        <span class="kv-cell-val">${esc(fmtCost(m.cost, lang))}${
          m.pricingFallback
            ? `<span class="pricing-fallback">(${esc(s.defaultPricing)})</span>`
            : ''
        }</span>
      </div>

      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.createdSessionLabel)}</span>
        <span class="kv-cell-val">${esc(fmtTime(sum.createdAt, lang))}</span>
      </div>
      <div class="kv-cell">
        <span class="kv-cell-label">${esc(s.lastActiveLabel)}</span>
        <span class="kv-cell-val">${esc(fmtTime(sum.lastActiveAt, lang))}</span>
      </div>
    </div>
  `;
}

function renderMessageList(
  visibleMsgs: CompactMessage[],
  isOrchestrator: boolean,
  ctx: SessionViewContext
): string {
  const { lang } = ctx;
  const s = t(lang);
  return `
    <div class="ref-msg-box">
      ${visibleMsgs
        .map((m) => {
          const isOpen = ctx.expandedSteps.has(m.stepIndex);
          const isLoading = ctx.loadingSteps.has(m.stepIndex);
          const full = ctx.messageDetails.get(m.stepIndex);

          return `
            <div class="ref-msg-item">
              <div class="ref-msg-row msg-summary" role="button" tabindex="0" aria-expanded="${isOpen}" data-step="${m.stepIndex}">
                <div class="ref-msg-left">
                  <span class="ref-role">${esc(m.role)}</span>
                  <span class="ref-dot">•</span>
                  <span class="ref-step-id">step_${m.stepIndex}${
                    isOrchestrator && m.model ? ` · ${esc(m.model)}` : ''
                  }</span>
                </div>
                <div class="ref-msg-right">
                  <span>${esc(fmtTime(m.createdAt, lang))}</span>
                  <span>${isOpen ? '⌃' : '⌄'}</span>
                </div>
              </div>
              ${
                isOpen
                  ? `
                <div class="msg-detail">
                  ${
                    isLoading
                      ? `<div class="kv-label">${esc(s.loadingDetail)}</div>`
                      : full
                      ? `
                        ${
                          full.thinking
                            ? `<div>
                                <div class="detail-block-title">${esc(
                                  s.thinkingLabel
                                )}</div>
                                <div class="pre-box" data-scroll-key="step-${m.stepIndex}-thinking">${esc(full.thinking)}</div>
                              </div>`
                            : ''
                        }
                        ${
                          full.toolCalls.length > 0
                            ? `<div>
                                <div class="detail-block-title">${esc(
                                  s.toolCallsLabel
                                )}</div>
                                <div class="pre-box" data-scroll-key="step-${m.stepIndex}-tools">${esc(
                                  JSON.stringify(full.toolCalls, null, 2)
                                )}</div>
                              </div>`
                            : ''
                        }
                        <div>
                          <div class="detail-block-title">${esc(
                            s.contentLabel
                          )}</div>
                          <div class="pre-box" data-scroll-key="step-${m.stepIndex}-content">${esc(full.content || s.emptyContent)}</div>
                        </div>
                      `
                      : `${
                          ctx.failedSteps?.has(m.stepIndex)
                            ? `<div class="modal-error" role="alert" style="margin-top: 0; margin-bottom: 4px;">${esc(
                                s.detailLoadFailed
                              )}</div>`
                            : ''
                        }<div class="pre-box" data-scroll-key="step-${m.stepIndex}-preview">${esc(m.contentPreview)}</div>`
                  }
                </div>
              `
                  : ''
              }
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

export function renderSessionDetailView(
  detail: SessionDetail,
  ctx: SessionViewContext
): string {
  const s = t(ctx.lang);
  const sum = detail.summary;

  const activeMb =
    sum.isOrchestrator && ctx.selectedModelFilter
      ? sum.modelBreakdown.find((m) => m.model === ctx.selectedModelFilter)
      : undefined;

  const metrics = resolveDisplayMetrics(sum, activeMb);

  const visibleMsgs = detail.messages.filter((m: CompactMessage) => {
    if (!ctx.showAllSteps && m.role !== 'user' && m.role !== 'assistant') {
      return false;
    }
    if (activeMb && m.role !== 'user' && m.model && m.model !== activeMb.model) {
      return false;
    }
    return true;
  });

  return `
    ${
      ctx.mode === 'side-pane'
        ? renderSessionSelectBar(ctx.sessions, ctx.selectedSessionId, ctx.lang)
        : `
      <div class="session-bar">
        <span class="title">${esc(sum.title)}</span>
      </div>
    `
    }

    ${
      sum.isOrchestrator
        ? `
      <div class="model-tabs">
        <button class="model-tab ${!activeMb ? 'active' : ''}" data-model-tab="">${esc(
            s.allModelsTab
          )}</button>
        ${sum.modelBreakdown
          .map(
            (mb) => `
          <button class="model-tab ${
            activeMb?.model === mb.model ? 'active' : ''
          }" data-model-tab="${esc(mb.model)}">${esc(mb.model)} (${
              mb.turns
            })</button>
        `
          )
          .join('')}
      </div>
    `
        : ''
    }

    ${renderKvGrid(sum, metrics, ctx)}

    <div class="ref-note">${esc(s.noteConfiguredEst)}</div>
    ${
      metrics.pricingFallback
        ? `<div class="ref-note pricing-fallback-note">${esc(
            s.pricingFallbackNote
          )}</div>`
        : ''
    }

    <div class="section-header" style="margin-top: 4px;">
      <span class="kv-cell-label" style="font-size: 12px; font-weight: 500; color: var(--text-secondary);">${esc(
        s.rawMessages
      )}</span>
      <div class="export-wrap">
        ${
          ctx.exportNotice
            ? `<span class="export-notice" role="status" aria-live="polite">${esc(ctx.exportNotice)}</span>`
            : ''
        }
        <button id="btn-toggle-steps" class="${
          ctx.showAllSteps ? 'active-pill' : ''
        }">${esc(s.showAllSteps)}</button>
        <button id="btn-export-json">↓ JSON</button>
        <button id="btn-export-md">↓ MD</button>
        <button id="btn-copy-json">⧉ JSON</button>
        <button id="btn-copy-md">⧉ MD</button>
      </div>
    </div>

    ${renderMessageList(visibleMsgs, sum.isOrchestrator, ctx)}
  `;
}
