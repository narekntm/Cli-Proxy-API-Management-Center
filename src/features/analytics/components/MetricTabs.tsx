import { useTranslation } from 'react-i18next';
import type {
  AnalyticsRange,
  AnalyticsSummary,
  AnalyticsViewMode,
  PreviousPeriod,
} from '@/services/api/analytics';
import {
  computeChange,
  formatChange,
  formatPercent,
  formatTokensCompact,
  formatUsd,
  formatUsdCompact,
} from '../analyticsModel';
import styles from './MetricTabs.module.scss';

export interface MetricTabsProps {
  summary: AnalyticsSummary;
  previous: PreviousPeriod | null;
  range: AnalyticsRange;
  mode: AnalyticsViewMode;
  onModeChange: (mode: AnalyticsViewMode) => void;
}

/** The headline numbers. Picking one shows it in the chart, the heatmap and the table shares. */
export function MetricTabs({ summary, previous, range, mode, onModeChange }: MetricTabsProps) {
  const { t } = useTranslation();

  const metrics: Array<{
    mode: AnalyticsViewMode;
    value: string;
    detail: string;
    change: number | null;
  }> = [
    {
      mode: 'cost',
      value: formatUsd(summary.costTotal),
      detail: t('analytics.metric_cost_sub', {
        accounts: summary.activeAccounts,
        models: summary.activeModels,
      }),
      change: computeChange(summary.costTotal, previous?.costTotal),
    },
    {
      mode: 'tokens',
      value: formatTokensCompact(summary.totalTokens),
      detail: t('analytics.metric_tokens_sub', {
        input: formatTokensCompact(summary.inputUncached),
        output: formatTokensCompact(summary.outputNonReasoning + summary.reasoningTokens),
      }),
      change: computeChange(summary.totalTokens, previous?.totalTokens),
    },
    {
      mode: 'health',
      value: summary.requests.toLocaleString('en-US'),
      detail: t('analytics.metric_health_sub', {
        sessions: summary.sessions.toLocaleString('en-US'),
      }),
      change: computeChange(summary.requests, previous?.requests),
    },
    {
      mode: 'cache',
      value: formatUsdCompact(summary.costCacheSavings),
      detail: t('analytics.metric_cache_sub', { hit: formatPercent(summary.cacheHitRate) }),
      change: computeChange(summary.costCacheSavings, previous?.costCacheSavings),
    },
  ];

  return (
    <div className={styles.tabs} role="group" aria-label={t('analytics.mode_aria')}>
      {metrics.map((metric) => (
        <button
          key={metric.mode}
          type="button"
          className={`${styles.tab} ${metric.mode === mode ? styles.tabActive : ''}`}
          aria-pressed={metric.mode === mode}
          onClick={() => onModeChange(metric.mode)}
        >
          <span className={styles.label}>{t(`analytics.metric_${metric.mode}`)}</span>
          <span className={styles.value}>{metric.value}</span>
          <span className={styles.detail}>{metric.detail}</span>
          {metric.change !== null && range !== 'all' && (
            <span className={styles.change}>
              <strong>{formatChange(metric.change)}</strong> {t(`analytics.change_${range}`)}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
