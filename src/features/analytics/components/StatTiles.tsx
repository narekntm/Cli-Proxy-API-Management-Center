import { useTranslation } from 'react-i18next';
import type { AnalyticsRange, AnalyticsResponse } from '@/services/api/analytics';
import {
  formatDurationMs,
  formatPercent,
  formatUsd,
  formatUsdCompact,
  getCoveredDays,
  groupErrors,
} from '../analyticsModel';
import styles from './StatTiles.module.scss';

export interface StatTilesProps {
  data: AnalyticsResponse;
  range: AnalyticsRange;
  nowMs: number;
}

const MAX_ERROR_KINDS = 3;

/** Averages and health derived from the same selection as the chart above them. */
export function StatTiles({ data, range, nowMs }: StatTilesProps) {
  const { t } = useTranslation();
  const { summary, previous } = data;
  const perDay = summary.costTotal / getCoveredDays(range, summary.firstEventMs, nowMs);
  const errors = groupErrors(data.errors).slice(0, MAX_ERROR_KINDS);

  return (
    <section className={styles.tiles} aria-label={t('analytics.kpis_aria')}>
      <div className={styles.tile}>
        <h3>{t('analytics.stat_daily')}</h3>
        <strong>{formatUsd(perDay)}</strong>
        <p>{t('analytics.stat_daily_sub', { cost: formatUsdCompact(perDay * 30) })}</p>
      </div>

      <div className={styles.tile}>
        <h3>{t('analytics.stat_session')}</h3>
        <strong>
          {summary.sessions > 0 ? formatUsd(summary.costTotal / summary.sessions) : '—'}
        </strong>
        {summary.sessions > 0 && (
          <p>
            {t('analytics.stat_session_sub', {
              requests: Math.round(summary.requests / summary.sessions).toLocaleString('en-US'),
            })}
          </p>
        )}
      </div>

      <div className={styles.tile}>
        <h3>{t('analytics.stat_speed')}</h3>
        <strong>
          {summary.outputTokensPerSecond > 0
            ? t('analytics.tokens_per_second', {
                speed: Math.round(summary.outputTokensPerSecond),
              })
            : '—'}
        </strong>
        <p>
          {summary.p50TtftMs > 0
            ? t('analytics.stat_speed_sub', {
                ttft: formatDurationMs(summary.p50TtftMs),
                latency: formatDurationMs(summary.p50LatencyMs),
              })
            : t('analytics.kpi_live_only')}
        </p>
      </div>

      <div className={styles.tile}>
        <h3>{t('analytics.stat_errors')}</h3>
        <strong>{formatPercent(summary.errorRate)}</strong>
        <p>
          {errors.length === 0
            ? t('analytics.kpi_no_errors')
            : errors
                .map(
                  ({ kind, count }) =>
                    `${t(`analytics.error_${kind}`)} ${count.toLocaleString('en-US')}`
                )
                .join(' · ')}
        </p>
        {/* Imported history has no failures on record, so a zero would only look like an answer. */}
        {previous && previous.errorRate > 0 && (
          <p>{t('analytics.stat_errors_before', { rate: formatPercent(previous.errorRate) })}</p>
        )}
      </div>
    </section>
  );
}
