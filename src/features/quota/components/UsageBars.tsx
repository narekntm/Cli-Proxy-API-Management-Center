import { useTranslation } from 'react-i18next';
import { formatTokensCompact, formatUsd } from '@/features/analytics/analyticsModel';
import type { LedgerSeat } from '../ledgerModel';
import { USAGE_SPLIT_COLOR } from './usageSplit';
import styles from './UsageBars.module.scss';

/** Cost per day as small columns, through the proxy and outside it; the last one is today. */
export function UsageBars(props: { usage: NonNullable<LedgerSeat['usage']>; className?: string }) {
  const { usage, className } = props;
  const { t } = useTranslation();
  const outsideByDay = new Map(usage.outside?.days?.map((day) => [day.day, day.usd]));
  const outsideOf = (day: string) => outsideByDay.get(day) ?? 0;
  const max = Math.max(...usage.days.map((day) => day.usd + outsideOf(day.day)));

  return (
    <div
      className={`${styles.days} ${className ?? ''}`}
      role="img"
      aria-label={t('quota_management.days_chart', { days: usage.days.length })}
    >
      {usage.days.map((day) => (
        <span
          key={day.day}
          title={`${day.day} · ${formatUsd(day.usd)} · ${t('quota_management.token_amount', {
            tokens: formatTokensCompact(day.tokens),
          })}${
            usage.outside
              ? ` · ${t('quota_management.split_outside')} ≈ ${formatUsd(outsideOf(day.day))}`
              : ''
          }`}
        >
          {outsideOf(day.day) > 0 && (
            <i
              style={{
                height: `${(outsideOf(day.day) / max) * 100}%`,
                background: USAGE_SPLIT_COLOR.outside,
              }}
            />
          )}
          {day.usd > 0 && (
            <i
              style={{
                height: `${(day.usd / max) * 100}%`,
                background: USAGE_SPLIT_COLOR.proxy,
              }}
            />
          )}
        </span>
      ))}
    </div>
  );
}
