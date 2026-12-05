import {
  MAX_CONTEXT_LIMIT,
  MAX_CUSTOM_MODELS,
  MAX_MODEL_PATTERN_LENGTH,
  MAX_PRICE_PER_1M,
  type Language,
  type ModelPricingRule,
} from '../../shared/types.js';
import { esc } from '../format.js';
import { t } from '../i18n.js';

export interface DraftRuleRawInput {
  pattern: string;
  contextLimit: string;
  inputPer1M: string;
  outputPer1M: string;
  cacheReadPer1M: string;
}

export function parseDraftRuleInput(raw: DraftRuleRawInput): ModelPricingRule {
  const limitNum = Number(raw.contextLimit);
  const inNum = Number(raw.inputPer1M);
  const outNum = Number(raw.outputPer1M);
  const cacheNum = Number(raw.cacheReadPer1M);
  return {
    pattern: raw.pattern.slice(0, MAX_MODEL_PATTERN_LENGTH),
    contextLimit:
      Number.isFinite(limitNum) && limitNum >= 1
        ? Math.min(Math.round(limitNum), MAX_CONTEXT_LIMIT)
        : 200_000,
    inputPer1M:
      Number.isFinite(inNum) && inNum >= 0
        ? Math.min(inNum, MAX_PRICE_PER_1M)
        : 0,
    outputPer1M:
      Number.isFinite(outNum) && outNum >= 0
        ? Math.min(outNum, MAX_PRICE_PER_1M)
        : 0,
    cacheReadPer1M:
      Number.isFinite(cacheNum) && cacheNum >= 0
        ? Math.min(cacheNum, MAX_PRICE_PER_1M)
        : 0,
  };
}

export function parseRefreshIntervalSecInput(
  raw: string,
  fallbackMs = 3000
): number {
  const sec = Number(raw);
  if (!Number.isFinite(sec) || sec <= 0) {
    return fallbackMs;
  }
  const clampedSec = Math.min(3600, Math.max(1, Math.round(sec)));
  return clampedSec * 1000;
}

export function renderSettingsModal(
  show: boolean,
  lang: Language,
  draftRules: ModelPricingRule[],
  errorMsg = '',
  saving = false,
  refreshIntervalMs = 3000
): string {
  if (!show) return '';
  const s = t(lang);
  const intervalSec = Math.min(
    3600,
    Math.max(1, Math.round((refreshIntervalMs || 3000) / 1000))
  );
  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title">
        <div class="card-title" style="font-size: 13px; margin-bottom: 8px;">
          <span id="settings-modal-title">${esc(s.settingsTitle)}</span>
        </div>
        <div class="settings-field-row">
          <label for="input-refresh-interval" class="settings-field-label">
            <span>${esc(s.refreshIntervalLabel)}</span>
            <span class="settings-field-hint">${esc(s.refreshIntervalHint)}</span>
          </label>
          <input id="input-refresh-interval" type="number" min="1" max="3600" step="1" value="${intervalSec}" />
        </div>
        <p style="font-size: 11px; color: var(--text-secondary); margin-bottom: 10px;">
          ${esc(s.customModelsHint)}
        </p>
        <div class="rule-row" style="font-size: 10px; color: var(--text-tertiary);">
          <span>${esc(s.patternColumnLabel)}</span>
          <span>${esc(s.contextLimitLabel)}</span>
          <span>${esc(s.inputPriceLabel)}</span>
          <span>${esc(s.outputPriceLabel)}</span>
          <span>${esc(s.cachePriceLabel)}</span>
          <span></span>
        </div>
        <div id="rules-container">
          ${draftRules
            .map(
              (r, idx) => `
            <div class="rule-row" data-rule-idx="${idx}">
              <input class="rule-pattern" type="text" maxlength="${MAX_MODEL_PATTERN_LENGTH}" placeholder="${esc(
                s.patternPlaceholder
              )}" value="${esc(r.pattern)}" />
              <input class="rule-limit" type="number" min="1" max="${MAX_CONTEXT_LIMIT}" value="${r.contextLimit}" />
              <input class="rule-in" type="number" step="any" min="0" max="${MAX_PRICE_PER_1M}" value="${
                r.inputPer1M
              }" />
              <input class="rule-out" type="number" step="any" min="0" max="${MAX_PRICE_PER_1M}" value="${
                r.outputPer1M
              }" />
              <input class="rule-cache" type="number" step="any" min="0" max="${MAX_PRICE_PER_1M}" value="${
                r.cacheReadPer1M
              }" />
              <button class="btn-del-rule" data-idx="${idx}">${esc(
                s.deleteRule
              )}</button>
            </div>
          `
            )
            .join('')}
        </div>
        <div id="modal-error" class="modal-error" role="alert"${
          errorMsg ? '' : ' hidden'
        }>${esc(errorMsg)}</div>
        <div style="display: flex; justify-content: space-between; margin-top: 12px;">
          <button id="btn-add-rule"${
            draftRules.length >= MAX_CUSTOM_MODELS ? ' disabled' : ''
          }>${esc(s.addModelRule)}</button>
          <div style="display: flex; gap: 6px;">
            <button id="btn-cancel-settings"${
              saving ? ' disabled' : ''
            }>${esc(s.cancel)}</button>
            <button id="btn-save-settings" class="primary"${
              saving ? ' disabled' : ''
            }>${esc(
              s.saveSettings
            )}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function readRefreshIntervalMsFromDom(fallbackMs = 3000): number {
  const input = document.getElementById(
    'input-refresh-interval'
  ) as HTMLInputElement | null;
  if (!input) return fallbackMs;
  return parseRefreshIntervalSecInput(input.value, fallbackMs);
}

function isValidFiniteRange(
  raw: string,
  min: number,
  max: number,
  integerOnly = false
): boolean {
  if (raw.trim() === '') return false;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) return false;
  return integerOnly ? Number.isInteger(num) : true;
}

export function validateSettingsDomInputs(): boolean {
  const intervalInput = document.getElementById(
    'input-refresh-interval'
  ) as HTMLInputElement | null;
  if (intervalInput && !isValidFiniteRange(intervalInput.value, 1, 3600)) {
    return false;
  }

  const rows = document.querySelectorAll('#rules-container .rule-row');
  for (const row of Array.from(rows)) {
    const pattern =
      (row.querySelector('.rule-pattern') as HTMLInputElement)?.value || '';
    if (pattern.trim().length === 0) continue;
    const limitRaw =
      (row.querySelector('.rule-limit') as HTMLInputElement)?.value || '';
    const inRaw =
      (row.querySelector('.rule-in') as HTMLInputElement)?.value || '';
    const outRaw =
      (row.querySelector('.rule-out') as HTMLInputElement)?.value || '';
    const cacheRaw =
      (row.querySelector('.rule-cache') as HTMLInputElement)?.value || '';
    if (
      !isValidFiniteRange(limitRaw, 1, MAX_CONTEXT_LIMIT, true) ||
      !isValidFiniteRange(inRaw, 0, MAX_PRICE_PER_1M) ||
      !isValidFiniteRange(outRaw, 0, MAX_PRICE_PER_1M) ||
      !isValidFiniteRange(cacheRaw, 0, MAX_PRICE_PER_1M)
    ) {
      return false;
    }
  }
  return true;
}

export function readDraftRulesFromDom(): ModelPricingRule[] {
  const rows = document.querySelectorAll('#rules-container .rule-row');
  const next: ModelPricingRule[] = [];
  rows.forEach((row) => {
    next.push(
      parseDraftRuleInput({
        pattern:
          (row.querySelector('.rule-pattern') as HTMLInputElement)?.value || '',
        contextLimit:
          (row.querySelector('.rule-limit') as HTMLInputElement)?.value || '',
        inputPer1M:
          (row.querySelector('.rule-in') as HTMLInputElement)?.value || '',
        outputPer1M:
          (row.querySelector('.rule-out') as HTMLInputElement)?.value || '',
        cacheReadPer1M:
          (row.querySelector('.rule-cache') as HTMLInputElement)?.value || '',
      })
    );
  });
  return next;
}
