import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ActivityCell,
  AnalyticsViewMode,
  CostByTypeSummary,
} from '@/services/api/analytics';
import {
  buildCostTypeSegments,
  buildHeatmap,
  formatMetricValue,
  formatPercent,
  formatUsd,
  HEATMAP_LEVELS,
  type HeatmapCell,
} from '../analyticsModel';
import styles from './UsagePatterns.module.scss';

/** What the estimated cost consists of, each part with a plain explanation. */
export function CostTypeCard({ costByType }: { costByType: CostByTypeSummary }) {
  const { t } = useTranslation();
  const segments = buildCostTypeSegments(costByType);
  const max = Math.max(...segments.map((segment) => segment.share));

  return (
    <section className={styles.card}>
      <h2 className={styles.title}>{t('analytics.cost_by_type')}</h2>
      <ul className={styles.costTypes}>
        {segments.map((segment) => (
          <li key={segment.key}>
            <div className={styles.costTypeRow}>
              <span>
                {t(segment.labelKey)} <small>{t(`${segment.labelKey}_hint`)}</small>
              </span>
              <span>
                <strong>{formatUsd(segment.amount)}</strong>
                <small>{formatPercent(segment.share, 0)}</small>
              </span>
            </div>
            <div className={styles.costTypeTrack} aria-hidden="true">
              <span style={{ width: max > 0 ? `${(segment.share / max) * 100}%` : 0 }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const pad = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** Usage by local weekday and hour, for the metric picked above. */
export function ActivityCard(props: {
  activity: readonly ActivityCell[];
  mode: AnalyticsViewMode;
}) {
  const { activity, mode } = props;
  const { t, i18n } = useTranslation();
  const [hovered, setHovered] = useState<HeatmapCell | null>(null);
  const { rows, peak } = useMemo(() => buildHeatmap(activity, mode), [activity, mode]);

  // 7 January 2024 was a Sunday, matching weekday 0.
  const weekdayName = (weekday: number, format: 'short' | 'long') =>
    new Date(2024, 0, 7 + weekday).toLocaleDateString(i18n.resolvedLanguage, { weekday: format });
  const describe = (cell: HeatmapCell) =>
    `${weekdayName(cell.weekday, 'long')} ${pad(cell.hour)}–${pad((cell.hour + 1) % 24)} · ${formatMetricValue(cell.value, mode)}`;

  return (
    <section className={styles.card}>
      <header className={styles.cardHeader}>
        <h2 className={styles.title}>{t('analytics.activity_title')}</h2>
        <span className={styles.readout} aria-live="polite">
          {hovered
            ? describe(hovered)
            : peak && t('analytics.activity_peak', { slot: describe(peak) })}
        </span>
      </header>
      <div
        className={styles.heatmap}
        role="img"
        aria-label={t('analytics.activity_aria', { slot: peak ? describe(peak) : '—' })}
        onMouseLeave={() => setHovered(null)}
      >
        {rows.map((row) => (
          <div key={row[0].weekday} className={styles.heatmapRow}>
            <span className={styles.weekday}>{weekdayName(row[0].weekday, 'short')}</span>
            {row.map((cell) => (
              <span
                key={cell.hour}
                className={styles.slot}
                data-level={cell.level}
                onMouseEnter={() => setHovered(cell)}
              />
            ))}
          </div>
        ))}
        <div className={styles.heatmapRow}>
          <span className={styles.weekday} />
          {rows[0].map(({ hour }) => (
            <span key={hour} className={styles.hour}>
              {hour % 6 === 0 ? pad(hour) : ''}
            </span>
          ))}
        </div>
      </div>
      <div className={styles.scale} aria-hidden="true">
        {t('analytics.activity_less')}
        {Array.from({ length: HEATMAP_LEVELS + 1 }, (_, level) => (
          <span key={level} className={styles.slot} data-level={level} />
        ))}
        {t('analytics.activity_more')}
      </div>
    </section>
  );
}
