import type { Language, StatsOverview, TimeRange } from '../../shared/types.js';
import { esc, fmtCost, fmtNum, fmtTime } from '../format.js';
import { t } from '../i18n.js';

export function renderStatsView(
  overview: StatsOverview,
  lang: Language,
  statsRange: TimeRange,
  statsModelFilter: string
): string {
  const s = t(lang);
  const ranges: Array<{ id: TimeRange; label: string }> = [
    { id: 'today', label: s.rangeToday },
    { id: '7d', label: s.range7d },
    { id: '30d', label: s.range30d },
    { id: 'all', label: s.rangeAll },
  ];

  const filteredSessions = statsModelFilter
    ? overview.sessions.filter(
        (sess) =>
          sess.model === statsModelFilter ||
          sess.modelBreakdown?.some((mb) => mb.model === statsModelFilter)
      )
    : overview.sessions;

  const hasPricingFallback = overview.sessions.some(
    (sess) => sess.pricingFallback
  );
  const isRangeLoading = overview.range !== statsRange;

  return `
    <div class="session-bar">
      <div class="filter-pills">
        ${ranges
          .map(
            (r) =>
              `<button class="range-btn ${
                statsRange === r.id ? 'active-pill' : ''
              }" data-range="${r.id}">${esc(r.label)}</button>`
          )
          .join('')}
      </div>
      ${
        isRangeLoading
          ? `<span class="export-notice" role="status" aria-live="polite">${esc(
              s.loading
            )}</span>`
          : ''
      }
    </div>

    <div class="kpi-grid${isRangeLoading ? ' is-loading' : ''}">
      <div class="kpi-card">
        <div class="kpi-label">${esc(s.totalTokens)}</div>
        <div class="kpi-value">${fmtNum(overview.totals.totalTokens, lang)}</div>
        <div class="kpi-sub">${fmtNum(overview.totals.inputTokens, lang)} in · ${fmtNum(
          overview.totals.outputTokens,
          lang
        )} out</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${esc(s.cacheHit)}</div>
        <div class="kpi-value">${overview.totals.cacheHitRate.toFixed(1)}%</div>
        <div class="kpi-sub">${fmtNum(overview.totals.cacheReadTokens, lang)} read</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${esc(s.estimatedCost)}</div>
        <div class="kpi-value">${esc(
          fmtCost(overview.totals.estimatedCostUsd, lang)
        )}</div>
        <div class="kpi-sub">${
          hasPricingFallback
            ? `${esc(s.configuredPricing)} · <span class="pricing-fallback" style="margin-left: 0;">${esc(
                s.defaultPricing
              )}</span>`
            : esc(s.configuredPricing)
        }</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${esc(s.totalSessions)}</div>
        <div class="kpi-value">${fmtNum(overview.totals.sessions, lang)}</div>
        <div class="kpi-sub">${fmtNum(overview.totals.userMessages, lang)} ${esc(
          s.userCount
        )} / ${fmtNum(overview.totals.assistantMessages, lang)} ${esc(
          s.assistantCount
        )}</div>
      </div>
    </div>

    <div class="card" style="margin-bottom: 14px;">
      <div class="card-title">
        <span>${esc(s.modelBreakdown)}</span>
        ${
          statsModelFilter
            ? `<button id="btn-clear-model-filter" class="copy-btn">${esc(
                s.allModelsTab
              )} ✕</button>`
            : ''
        }
      </div>
      ${
        overview.byModel.length === 0
          ? `<div class="empty-state">${esc(
              statsRange === 'all' ? s.noSessions : s.noSessionsInRange
            )}</div>`
          : overview.byModel
              .map(
                (m) => `
          <div class="model-bar-row clickable ${
            statsModelFilter === m.model ? 'active-model-row' : ''
          }" role="button" tabindex="0" data-model-row="${esc(m.model)}">
            <div class="model-bar-meta">
              <span><strong>${esc(m.model)}</strong> (${esc(
                  m.provider
                )}) · ${m.sessions} ${esc(s.sessionUnit)} · ${m.turns} ${esc(
                  s.turnUnit
                )}</span>
              <span>${fmtNum(m.totalTokens, lang)} tok (${m.sharePercent.toFixed(
                  1
                )}%) · ${m.cacheHitRate.toFixed(1)}% cache · ${esc(
                  fmtCost(m.estimatedCostUsd, lang)
                )}</span>
            </div>
            <div class="progress-track" style="height: 6px; margin-bottom: 2px;">
              <div class="progress-fill fill-ok" style="width: ${Math.max(
                2,
                m.sharePercent
              ).toFixed(1)}%"></div>
            </div>
          </div>
        `
              )
              .join('')
      }
    </div>

    <div class="card">
      <div class="card-title">${esc(s.sessionsList)} (${
        filteredSessions.length
      })</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${esc(s.sessionLabel)}</th>
              <th>${esc(s.model)}</th>
              <th>${esc(s.contextWindow)}</th>
              <th>${esc(s.totalTokens)}</th>
              <th>${esc(s.cacheHit)}</th>
              <th>${esc(s.estimatedCost)}</th>
              <th>${esc(s.lastActive)}</th>
            </tr>
          </thead>
          <tbody>
            ${
              filteredSessions.length === 0
                ? `<tr><td colspan="7" class="empty-state">${esc(
                    statsRange === 'all' ? s.noSessions : s.noSessionsInRange
                  )}</td></tr>`
                : filteredSessions
                    .map(
                      (sess) => `
              <tr class="clickable-row" role="button" tabindex="0" data-session-id="${esc(sess.sessionId)}">
                <td>${esc(sess.title)}</td>
                <td class="mono">${esc(
                  sess.isOrchestrator
                    ? sess.modelBreakdown.map((mb) => mb.model).join(' + ')
                    : sess.model
                )}</td>
                <td>${sess.contextPercent.toFixed(1)}%</td>
                <td>${fmtNum(sess.totalTokens, lang)}</td>
                <td>${sess.cacheHitRate.toFixed(1)}%</td>
                <td>${esc(fmtCost(sess.estimatedCostUsd, lang))}</td>
                <td>${esc(fmtTime(sess.lastActiveAt, lang))}</td>
              </tr>
            `
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}
