import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  AnalyticsViewMode,
  BreakdownRow,
  RecentEventItem,
} from '@/services/api/analytics';
import { maskEmailText } from '@/features/quota/ledgerModel';
import {
  formatDurationMs,
  formatPercent,
  formatPlanBadge,
  formatProviderLabel,
  formatRelativeTime,
  formatTokensCompact,
  formatUsd,
  getProviderColor,
} from '../analyticsModel';
import styles from './AnalyticsBreakdownTable.module.scss';

export type BreakdownTab = 'accounts' | 'models' | 'providers' | 'recent';
type SortColumn = 'cost' | 'tokens' | 'cacheHit' | 'requests' | 'ttft';

export interface AnalyticsBreakdownTableProps {
  activeTab: BreakdownTab;
  onTabChange: (tab: BreakdownTab) => void;
  byAccount: readonly BreakdownRow[];
  byModel: readonly BreakdownRow[];
  byProvider: readonly BreakdownRow[];
  recentEvents: readonly RecentEventItem[];
  viewMode: AnalyticsViewMode;
  showEmails: boolean;
  selectedProvider: string;
  selectedAccount: string;
  selectedModel: string;
  onSelectProvider: (key: string) => void;
  onSelectAccount: (key: string) => void;
  onSelectModel: (key: string) => void;
  nowMs: number;
}

export function AnalyticsBreakdownTable({
  activeTab,
  onTabChange,
  byAccount,
  byModel,
  byProvider,
  recentEvents,
  viewMode,
  showEmails,
  selectedProvider,
  selectedAccount,
  selectedModel,
  onSelectProvider,
  onSelectAccount,
  onSelectModel,
  nowMs,
}: AnalyticsBreakdownTableProps) {
  const { t } = useTranslation();
  const [sortBy, setSortBy] = useState<SortColumn>('cost');
  const [sortDesc, setSortDesc] = useState(true);

  const handleSort = (col: SortColumn) => {
    if (sortBy === col) {
      setSortDesc((prev) => !prev);
    } else {
      setSortBy(col);
      setSortDesc(true);
    }
  };

  const sortedRows = useMemo(() => {
    const rawRows: readonly BreakdownRow[] =
      activeTab === 'accounts'
        ? byAccount
        : activeTab === 'models'
          ? byModel
          : activeTab === 'providers'
            ? byProvider
            : [];
    const copy = [...rawRows];
    copy.sort((a, b) => {
      let delta = 0;
      switch (sortBy) {
        case 'cost':
          delta = a.costTotal - b.costTotal;
          break;
        case 'tokens':
          delta = a.totalTokens - b.totalTokens;
          break;
        case 'cacheHit':
          delta = a.cacheHitRate - b.cacheHitRate;
          break;
        case 'requests':
          delta = a.requests - b.requests;
          break;
        case 'ttft':
          delta = a.avgTtftMs - b.avgTtftMs;
          break;
      }
      if (delta === 0) delta = a.totalTokens - b.totalTokens;
      return sortDesc ? -delta : delta;
    });
    return copy;
  }, [activeTab, byAccount, byModel, byProvider, sortBy, sortDesc]);

  const isRowSelected = (row: BreakdownRow): boolean => {
    if (activeTab === 'accounts') return selectedAccount === row.key;
    if (activeTab === 'models') return selectedModel === row.key;
    if (activeTab === 'providers') return selectedProvider === row.key;
    return false;
  };

  const handleRowClick = (row: BreakdownRow) => {
    if (activeTab === 'accounts') {
      onSelectAccount(selectedAccount === row.key ? '' : row.key);
    } else if (activeTab === 'models') {
      onSelectModel(selectedModel === row.key ? '' : row.key);
    } else if (activeTab === 'providers') {
      onSelectProvider(selectedProvider === row.key ? '' : row.key);
    }
  };

  const tabs: Array<{ id: BreakdownTab; label: string; count: number }> = [
    { id: 'accounts', label: t('analytics.tab_accounts'), count: byAccount.length },
    { id: 'models', label: t('analytics.tab_models'), count: byModel.length },
    { id: 'providers', label: t('analytics.tab_providers'), count: byProvider.length },
    { id: 'recent', label: t('analytics.tab_recent'), count: recentEvents.length },
  ];

  const sortIndicator = (col: SortColumn) => {
    if (sortBy !== col) return '';
    return sortDesc ? ' ↓' : ' ↑';
  };

  return (
    <section className={styles.card}>
      <div className={styles.header}>
        <div className={styles.tabs} role="tablist" aria-label={t('analytics.breakdown_aria')}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`${styles.tabBtn} ${activeTab === tab.id ? styles.tabBtnActive : ''}`}
              onClick={() => onTabChange(tab.id)}
            >
              <span>{tab.label}</span>
              <span className={styles.tabCount}>{tab.count}</span>
            </button>
          ))}
        </div>
        {activeTab !== 'recent' && (
          <div className={styles.hint}>{t('analytics.click_row_to_filter')}</div>
        )}
      </div>

      {activeTab === 'recent' ? (
        <div className={styles.tableWrap}>
          {recentEvents.length === 0 ? (
            <div className={styles.empty}>{t('analytics.no_data')}</div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t('analytics.col_time')}</th>
                  <th>{t('analytics.col_account')}</th>
                  <th>{t('analytics.col_model')}</th>
                  <th className={styles.numCol}>{t('analytics.col_tokens')}</th>
                  <th className={styles.numCol}>{t('analytics.col_cache_hit')}</th>
                  <th className={styles.numCol}>{t('analytics.col_latency')}</th>
                  <th className={styles.numCol}>{t('analytics.col_status')}</th>
                  <th className={styles.numCol}>{t('analytics.col_cost')}</th>
                </tr>
              </thead>
              <tbody>
                {recentEvents.map((ev) => {
                  const totalIn = ev.inputUncached + ev.cacheRead + ev.cacheWrite;
                  const hitRate = totalIn > 0 ? ev.cacheRead / totalIn : 0;
                  const emailText = ev.accountEmail
                    ? showEmails
                      ? ev.accountEmail
                      : maskEmailText(ev.accountEmail)
                    : '';
                  return (
                    <tr key={ev.id} className={ev.failed ? styles.rowFailed : undefined}>
                      <td className={styles.timeCell} title={new Date(ev.tsMs).toLocaleString()}>
                        <span
                          className={`${styles.sourceBadge} ${
                            ev.sourceKind === 'live' ? styles.sourceLive : styles.sourceBackfill
                          }`}
                        >
                          {ev.sourceKind === 'live' ? 'LIVE' : 'HIST'}
                        </span>
                        <span>{formatRelativeTime(ev.tsMs, nowMs)}</span>
                      </td>
                      <td>
                        <div className={styles.entityCell}>
                          <span
                            className={styles.dot}
                            style={{ backgroundColor: getProviderColor(ev.provider) }}
                          />
                          <div className={styles.entityText}>
                            <span className={styles.entityTitle}>{ev.accountLabel}</span>
                            {(emailText || ev.clientName) && (
                              <span className={styles.entitySub}>
                                {[emailText, ev.clientName].filter(Boolean).join(' · ')}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className={styles.modelCell}>
                          <span className={styles.modelName}>{ev.model}</span>
                          {ev.reasoningEffort && (
                            <span className={styles.effortPill}>{ev.reasoningEffort}</span>
                          )}
                        </div>
                      </td>
                      <td className={styles.numCol}>
                        <div className={styles.numStack}>
                          <strong>{formatTokensCompact(ev.totalTokens)}</strong>
                          <span className={styles.numSub}>
                            in {formatTokensCompact(ev.inputUncached)} · out{' '}
                            {formatTokensCompact(ev.outputNonReasoning + ev.reasoningTokens)}
                          </span>
                        </div>
                      </td>
                      <td className={styles.numCol}>
                        <div className={styles.numStack}>
                          <span>{formatPercent(hitRate)}</span>
                          {ev.costCacheSavings > 0 && (
                            <span className={styles.savedSub}>
                              -{formatUsd(ev.costCacheSavings)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={styles.numCol}>
                        <div className={styles.numStack}>
                          <span>{formatDurationMs(ev.ttftMs)}</span>
                          {ev.latencyMs > 0 && (
                            <span className={styles.numSub}>
                              {formatDurationMs(ev.latencyMs)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={styles.numCol}>
                        <span
                          className={`${styles.statusPill} ${
                            ev.failed ? styles.statusFail : styles.statusOk
                          }`}
                        >
                          {ev.statusCode}
                        </span>
                      </td>
                      <td className={styles.numCol}>
                        <strong>{formatUsd(ev.costTotal)}</strong>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className={styles.tableWrap}>
          {sortedRows.length === 0 ? (
            <div className={styles.empty}>{t('analytics.no_data')}</div>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>
                    {activeTab === 'accounts'
                      ? t('analytics.col_account')
                      : activeTab === 'models'
                        ? t('analytics.col_model')
                        : t('analytics.col_provider')}
                  </th>
                  <th className={styles.shareCol}>{t('analytics.col_share')}</th>
                  <th className={styles.numCol}>
                    <button
                      type="button"
                      className={styles.sortBtn}
                      onClick={() => handleSort('requests')}
                    >
                      {t('analytics.col_requests')}
                      {sortIndicator('requests')}
                    </button>
                  </th>
                  <th className={styles.numCol}>
                    <button
                      type="button"
                      className={styles.sortBtn}
                      onClick={() => handleSort('tokens')}
                    >
                      {t('analytics.col_tokens')}
                      {sortIndicator('tokens')}
                    </button>
                  </th>
                  <th className={styles.numCol}>
                    <button
                      type="button"
                      className={styles.sortBtn}
                      onClick={() => handleSort('cacheHit')}
                    >
                      {t('analytics.col_cache_hit')}
                      {sortIndicator('cacheHit')}
                    </button>
                  </th>
                  <th className={styles.numCol}>
                    <button
                      type="button"
                      className={styles.sortBtn}
                      onClick={() => handleSort('ttft')}
                    >
                      {t('analytics.col_ttft')}
                      {sortIndicator('ttft')}
                    </button>
                  </th>
                  <th className={styles.numCol}>
                    <button
                      type="button"
                      className={styles.sortBtn}
                      onClick={() => handleSort('cost')}
                    >
                      {t('analytics.col_cost')}
                      {sortIndicator('cost')}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row) => {
                  const selected = isRowSelected(row);
                  const share = viewMode === 'tokens' ? row.shareOfTokens : row.shareOfCost;
                  const provColor = getProviderColor(row.provider ?? row.key);
                  const emailText = row.email
                    ? showEmails
                      ? row.email
                      : maskEmailText(row.email)
                    : '';
                  return (
                    <tr
                      key={row.key}
                      className={`${styles.clickableRow} ${selected ? styles.selectedRow : ''}`}
                      onClick={() => handleRowClick(row)}
                    >
                      <td>
                        <div className={styles.entityCell}>
                          <span
                            className={styles.dot}
                            style={{ backgroundColor: provColor }}
                          />
                          <div className={styles.entityText}>
                            <div className={styles.entityTitleLine}>
                              <span className={styles.entityTitle}>{row.label}</span>
                              {row.plan && (
                                <span className={styles.planPill}>{formatPlanBadge(row.plan)}</span>
                              )}
                            </div>
                            {(emailText || (activeTab === 'models' && row.provider)) && (
                              <span className={styles.entitySub}>
                                {activeTab === 'models'
                                  ? formatProviderLabel(row.provider ?? '')
                                  : emailText}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className={styles.shareCol}>
                        <div className={styles.shareWrap}>
                          <div className={styles.shareTrack}>
                            <span
                              className={styles.shareFill}
                              style={{
                                width: `${Math.max(share > 0 ? 2 : 0, Math.min(100, share * 100))}%`,
                                backgroundColor: provColor,
                              }}
                            />
                          </div>
                          <span className={styles.sharePct}>{formatPercent(share, 0)}</span>
                        </div>
                      </td>
                      <td className={styles.numCol}>
                        <div className={styles.numStack}>
                          <span>{row.requests.toLocaleString('en-US')}</span>
                          {row.failedRequests > 0 && (
                            <span className={styles.errSub}>
                              {row.failedRequests} err ({formatPercent(row.errorRate)})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={styles.numCol}>
                        <div className={styles.numStack}>
                          <strong>{formatTokensCompact(row.totalTokens)}</strong>
                          <span className={styles.numSub}>
                            in {formatTokensCompact(row.inputUncached)} · out{' '}
                            {formatTokensCompact(row.outputNonReasoning + row.reasoningTokens)}
                          </span>
                        </div>
                      </td>
                      <td className={styles.numCol}>
                        <div className={styles.numStack}>
                          <span>{formatPercent(row.cacheHitRate)}</span>
                          {row.costCacheSavings > 0 && (
                            <span className={styles.savedSub}>
                              {t('analytics.saved_inline', {
                                amount: formatUsd(row.costCacheSavings),
                              })}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={styles.numCol}>
                        <div className={styles.numStack}>
                          <span>{formatDurationMs(row.avgTtftMs)}</span>
                          {row.avgLatencyMs > 0 && (
                            <span className={styles.numSub}>
                              {formatDurationMs(row.avgLatencyMs)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={styles.numCol}>
                        <strong className={styles.costStrong}>
                          {formatUsd(row.costTotal)}
                        </strong>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
