import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  AnalyticsResponse,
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
  getBreakdownValue,
  getProviderColor,
} from '../analyticsModel';
import styles from './AnalyticsBreakdownTable.module.scss';

type RowTab = 'accounts' | 'models' | 'clients' | 'effort' | 'providers';
export type BreakdownTab = RowTab | 'recent';
type SortColumn = 'share' | 'cost' | 'tokens' | 'requests' | 'cacheHit' | 'speed' | 'failed';

export interface BreakdownSelection {
  provider: string;
  account: string;
  model: string;
}

export interface AnalyticsBreakdownTableProps {
  data: AnalyticsResponse;
  activeTab: BreakdownTab;
  onTabChange: (tab: BreakdownTab) => void;
  viewMode: AnalyticsViewMode;
  showEmails: boolean;
  selection: BreakdownSelection;
  onSelect: (selection: Partial<BreakdownSelection>) => void;
  nowMs: number;
}

const COLLAPSED_ROWS = 8;
/** Below this, failures are ordinary noise and stay in neutral ink. */
const HIGH_ERROR_RATE = 0.05;

const COLUMN_LABEL_KEYS: Record<RowTab, string> = {
  accounts: 'analytics.col_account',
  models: 'analytics.col_model',
  clients: 'analytics.col_client',
  effort: 'analytics.col_effort',
  providers: 'analytics.col_provider',
};

/** Tabs whose rows can filter the page, with the filter they set. */
const FILTER_OF_TAB: Partial<Record<RowTab, keyof BreakdownSelection>> = {
  accounts: 'account',
  models: 'model',
  providers: 'provider',
};

const SORT_VALUES: Record<Exclude<SortColumn, 'share'>, (row: BreakdownRow) => number> = {
  cost: (row) => row.costTotal,
  tokens: (row) => row.totalTokens,
  requests: (row) => row.requests,
  cacheHit: (row) => row.cacheHitRate,
  speed: (row) => row.outputTokensPerSecond,
  failed: (row) => row.errorRate,
};

export function AnalyticsBreakdownTable(props: AnalyticsBreakdownTableProps) {
  const { data, activeTab, onTabChange, viewMode, showEmails, selection, onSelect, nowMs } = props;
  const { t } = useTranslation();

  const tabs: Array<{ id: BreakdownTab; label: string; count: number }> = [
    { id: 'accounts', label: t('analytics.tab_accounts'), count: data.byAccount.length },
    { id: 'models', label: t('analytics.tab_models'), count: data.byModel.length },
    { id: 'clients', label: t('analytics.tab_clients'), count: data.byClient.length },
    { id: 'effort', label: t('analytics.tab_effort'), count: data.byEffort.length },
    { id: 'providers', label: t('analytics.tab_providers'), count: data.byProvider.length },
    { id: 'recent', label: t('analytics.tab_recent'), count: data.recentEvents.length },
  ];
  const rowsByTab: Record<RowTab, readonly BreakdownRow[]> = {
    accounts: data.byAccount,
    models: data.byModel,
    clients: data.byClient,
    effort: data.byEffort,
    providers: data.byProvider,
  };
  const emailText = (email: string | undefined) =>
    email ? (showEmails ? email : maskEmailText(email)) : '';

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
        {activeTab !== 'recent' && FILTER_OF_TAB[activeTab] && (
          <div className={styles.hint}>{t('analytics.click_row_to_filter')}</div>
        )}
      </div>

      {activeTab === 'recent' ? (
        <RecentTable events={data.recentEvents} emailText={emailText} nowMs={nowMs} />
      ) : (
        <BreakdownRows
          key={activeTab}
          tab={activeTab}
          rows={rowsByTab[activeTab]}
          viewMode={viewMode}
          emailText={emailText}
          selection={selection}
          onSelect={onSelect}
        />
      )}
    </section>
  );
}

interface BreakdownRowsProps {
  tab: RowTab;
  rows: readonly BreakdownRow[];
  viewMode: AnalyticsViewMode;
  emailText: (email: string | undefined) => string;
  selection: BreakdownSelection;
  onSelect: (selection: Partial<BreakdownSelection>) => void;
}

function BreakdownRows(props: BreakdownRowsProps) {
  const { tab, rows, viewMode, emailText, selection, onSelect } = props;
  const { t } = useTranslation();
  const [sort, setSort] = useState<{ by: SortColumn; desc: boolean }>({ by: 'share', desc: true });
  const [expanded, setExpanded] = useState(false);
  const filter = FILTER_OF_TAB[tab];

  const total = rows.reduce((sum, row) => sum + getBreakdownValue(row, viewMode), 0);
  const sortedRows = useMemo(() => {
    const valueOf =
      sort.by === 'share'
        ? (row: BreakdownRow) => getBreakdownValue(row, viewMode)
        : SORT_VALUES[sort.by];
    return [...rows].sort((a, b) => {
      const delta = valueOf(a) - valueOf(b) || a.totalTokens - b.totalTokens;
      return sort.desc ? -delta : delta;
    });
  }, [rows, sort, viewMode]);

  if (rows.length === 0) return <div className={styles.empty}>{t('analytics.no_data')}</div>;

  const visibleRows = expanded ? sortedRows : sortedRows.slice(0, COLLAPSED_ROWS);
  const sortHeader = (column: SortColumn, label: string, className: string) => (
    <th
      className={className}
      aria-sort={sort.by === column ? (sort.desc ? 'descending' : 'ascending') : undefined}
    >
      <button
        type="button"
        className={styles.sortBtn}
        onClick={() => setSort({ by: column, desc: sort.by === column ? !sort.desc : true })}
      >
        {label}
        {sort.by === column && (sort.desc ? ' ↓' : ' ↑')}
      </button>
    </th>
  );

  return (
    <>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>{t(COLUMN_LABEL_KEYS[tab])}</th>
              {sortHeader('share', t(`analytics.col_share_${viewMode}`), styles.shareCol)}
              {sortHeader('cost', t('analytics.col_cost'), styles.numCol)}
              {sortHeader('tokens', t('analytics.col_tokens'), styles.numCol)}
              {sortHeader('requests', t('analytics.col_requests'), styles.numCol)}
              {sortHeader('cacheHit', t('analytics.col_cache_hit'), styles.numCol)}
              {sortHeader('speed', t('analytics.col_speed'), styles.numCol)}
              {sortHeader('failed', t('analytics.col_failed'), styles.numCol)}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const selected = Boolean(filter) && selection[filter!] === row.key;
              const share = total > 0 ? getBreakdownValue(row, viewMode) / total : 0;
              const color = filter
                ? getProviderColor(row.provider ?? row.key)
                : 'var(--primary-color)';
              const name = row.label || t('analytics.not_reported');
              const detail =
                tab === 'models' ? formatProviderLabel(row.provider ?? '') : emailText(row.email);
              return (
                <tr
                  key={row.key}
                  className={
                    filter
                      ? `${styles.clickableRow} ${selected ? styles.selectedRow : ''}`
                      : undefined
                  }
                  onClick={filter ? () => onSelect({ [filter]: selected ? '' : row.key }) : undefined}
                >
                  <td>
                    <div className={styles.entityCell}>
                      {filter && <span className={styles.dot} style={{ backgroundColor: color }} />}
                      <div className={styles.entityText}>
                        <div className={styles.entityTitleLine}>
                          {filter ? (
                            // Clicks bubble to the row; the button makes it reachable by keyboard.
                            <button
                              type="button"
                              className={styles.entityButton}
                              aria-pressed={selected}
                            >
                              {name}
                            </button>
                          ) : (
                            <span className={styles.entityTitle}>{name}</span>
                          )}
                          {row.plan && (
                            <span className={styles.planPill}>{formatPlanBadge(row.plan)}</span>
                          )}
                        </div>
                        {detail && <span className={styles.entitySub}>{detail}</span>}
                      </div>
                    </div>
                  </td>
                  <td className={styles.shareCol}>
                    <div className={styles.shareWrap}>
                      <div className={styles.shareTrack} aria-hidden="true">
                        <span
                          className={styles.shareFill}
                          style={{
                            width: share > 0 ? `${Math.max(2, share * 100)}%` : 0,
                            backgroundColor: color,
                          }}
                        />
                      </div>
                      <span className={styles.sharePct}>{formatPercent(share, 0)}</span>
                    </div>
                  </td>
                  <td className={styles.numCol}>
                    <strong className={styles.costStrong}>{formatUsd(row.costTotal)}</strong>
                  </td>
                  <td className={styles.numCol}>
                    <div className={styles.numStack}>
                      <span>{formatTokensCompact(row.totalTokens)}</span>
                      <span className={styles.numSub}>
                        {t('analytics.tokens_in_out', {
                          input: formatTokensCompact(row.inputUncached),
                          output: formatTokensCompact(row.outputNonReasoning + row.reasoningTokens),
                        })}
                      </span>
                    </div>
                  </td>
                  <td className={styles.numCol}>{row.requests.toLocaleString('en-US')}</td>
                  <td className={styles.numCol}>
                    <div className={styles.numStack}>
                      <span>{formatPercent(row.cacheHitRate)}</span>
                      {row.costCacheSavings > 0 && (
                        <span className={styles.numSub}>
                          {t('analytics.saved_inline', { amount: formatUsd(row.costCacheSavings) })}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={styles.numCol}>
                    <div className={styles.numStack}>
                      <span>
                        {row.outputTokensPerSecond > 0
                          ? t('analytics.tokens_per_second', {
                              speed: Math.round(row.outputTokensPerSecond),
                            })
                          : '—'}
                      </span>
                      {row.avgTtftMs > 0 && (
                        <span className={styles.numSub}>
                          {t('analytics.first_token_after', {
                            ttft: formatDurationMs(row.avgTtftMs),
                          })}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={styles.numCol}>
                    <div className={styles.numStack}>
                      <span className={row.errorRate >= HIGH_ERROR_RATE ? styles.errHigh : undefined}>
                        {formatPercent(row.errorRate)}
                      </span>
                      {row.failedRequests > 0 && (
                        <span className={styles.numSub}>
                          {row.failedRequests.toLocaleString('en-US')}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {sortedRows.length > COLLAPSED_ROWS && (
        <button
          type="button"
          className={styles.moreBtn}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? t('analytics.show_less')
            : t('analytics.show_more', { hidden: sortedRows.length - COLLAPSED_ROWS })}
        </button>
      )}
    </>
  );
}

interface RecentTableProps {
  events: readonly RecentEventItem[];
  emailText: (email: string | undefined) => string;
  nowMs: number;
}

function RecentTable({ events, emailText, nowMs }: RecentTableProps) {
  const { t } = useTranslation();
  if (events.length === 0) return <div className={styles.empty}>{t('analytics.no_data')}</div>;

  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>{t('analytics.col_time')}</th>
            <th>{t('analytics.col_account')}</th>
            <th>{t('analytics.col_model')}</th>
            <th className={styles.numCol}>{t('analytics.col_cost')}</th>
            <th className={styles.numCol}>{t('analytics.col_tokens')}</th>
            <th className={styles.numCol}>{t('analytics.col_cache_hit')}</th>
            <th className={styles.numCol}>{t('analytics.col_latency')}</th>
            <th className={styles.numCol}>{t('analytics.col_status')}</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => {
            const totalIn = event.inputUncached + event.cacheRead + event.cacheWrite;
            const detail = [emailText(event.accountEmail), event.clientName]
              .filter(Boolean)
              .join(' · ');
            return (
              <tr key={event.id} className={event.failed ? styles.rowFailed : undefined}>
                <td className={styles.timeCell} title={new Date(event.tsMs).toLocaleString()}>
                  {formatRelativeTime(event.tsMs, nowMs)}
                </td>
                <td>
                  <div className={styles.entityCell}>
                    <span
                      className={styles.dot}
                      style={{ backgroundColor: getProviderColor(event.provider) }}
                    />
                    <div className={styles.entityText}>
                      <span className={styles.entityTitle}>{event.accountLabel}</span>
                      {detail && <span className={styles.entitySub}>{detail}</span>}
                    </div>
                  </div>
                </td>
                <td>
                  <div className={styles.modelCell}>
                    <span className={styles.modelName}>{event.model}</span>
                    {event.reasoningEffort && (
                      <span className={styles.effortPill}>{event.reasoningEffort}</span>
                    )}
                  </div>
                </td>
                <td className={styles.numCol}>
                  <strong className={styles.costStrong}>{formatUsd(event.costTotal)}</strong>
                </td>
                <td className={styles.numCol}>
                  <div className={styles.numStack}>
                    <span>{formatTokensCompact(event.totalTokens)}</span>
                    <span className={styles.numSub}>
                      {t('analytics.tokens_in_out', {
                        input: formatTokensCompact(event.inputUncached),
                        output: formatTokensCompact(
                          event.outputNonReasoning + event.reasoningTokens
                        ),
                      })}
                    </span>
                  </div>
                </td>
                <td className={styles.numCol}>
                  {formatPercent(totalIn > 0 ? event.cacheRead / totalIn : 0)}
                </td>
                <td className={styles.numCol}>
                  <div className={styles.numStack}>
                    <span>{formatDurationMs(event.ttftMs)}</span>
                    {event.latencyMs > 0 && (
                      <span className={styles.numSub}>{formatDurationMs(event.latencyMs)}</span>
                    )}
                  </div>
                </td>
                <td className={styles.numCol}>
                  <span
                    className={`${styles.statusPill} ${
                      event.failed ? styles.statusFail : styles.statusOk
                    }`}
                  >
                    {event.statusCode}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
