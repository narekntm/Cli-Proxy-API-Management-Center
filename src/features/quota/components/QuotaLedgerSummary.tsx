import { useTranslation } from 'react-i18next';
import { ProviderArtwork } from '@/components/common/ProviderArtwork';
import { IconTimer } from '@/components/ui/icons';
import type { ResolvedTheme } from '@/types';
import {
  getAuthFileIcon,
  getThemeSurfaceIconBackground,
  getTypeLabel,
  isThemeSurfaceIconProvider,
} from '@/features/authFiles/constants';
import { formatTokensCompact, formatUsdCompact } from '@/features/analytics/analyticsModel';
import { formatInstantShort } from '@/utils/quota';
import { formatLedgerResetDisplay, type LedgerProviderSummary } from '../ledgerModel';
import type { QuotaTabId } from '../constants';
import { LEDGER_TONE_COLOR } from './ledgerTone';
import styles from './QuotaLedgerSummary.module.scss';

export type QuotaLedgerSummaryProps = {
  summaries: readonly LedgerProviderSummary[];
  activeTab: QuotaTabId;
  resolvedTheme: ResolvedTheme;
  nowMs: number;
  onSelectTab: (tab: QuotaTabId) => void;
};

/** Every weekly limit has reset by then, so a longer runway says nothing more. */
const MAX_RUNWAY_DAYS = 7;

export function QuotaLedgerSummary(props: QuotaLedgerSummaryProps) {
  const { summaries, activeTab, resolvedTheme, nowMs, onSelectTab } = props;
  const { t, i18n } = useTranslation();

  return (
    <section className={styles.cards} aria-label={t('quota_management.ledger_pool_summary_label')}>
      {summaries.map((summary) => {
        const typeLabel = getTypeLabel(t, summary.type);
        const isActive = activeTab === summary.type;
        const { remainingPercent, remainingValue, last24h, dailyAverage, runwayDays } = summary;
        const reset =
          summary.soonestResetAtMs !== null
            ? formatLedgerResetDisplay(null, summary.soonestResetAtMs, nowMs, i18n.resolvedLanguage)
            : null;
        const percentText = remainingPercent === null ? '--' : `${remainingPercent}%`;

        return (
          <article
            key={summary.type}
            className={`${styles.card} ${isActive ? styles.cardActive : ''}`}
          >
            <header className={styles.header}>
              <button
                type="button"
                className={styles.provider}
                onClick={() => onSelectTab(isActive ? 'all' : summary.type)}
                aria-pressed={isActive}
              >
                <span
                  className={styles.iconWrap}
                  style={
                    isThemeSurfaceIconProvider(summary.type)
                      ? { background: getThemeSurfaceIconBackground(resolvedTheme) }
                      : undefined
                  }
                >
                  <ProviderArtwork
                    provider={summary.type}
                    src={getAuthFileIcon(summary.type, resolvedTheme)}
                    className={styles.icon}
                  >
                    <span className={styles.iconFallback}>
                      {typeLabel.slice(0, 1).toUpperCase()}
                    </span>
                  </ProviderArtwork>
                </span>
                {typeLabel}
              </button>
              {summary.promotion && (
                <span
                  className={styles.promotion}
                  title={t('quota_management.promotion_hint')}
                >
                  {summary.promotion.endsAtMs === null
                    ? t('quota_management.promotion', { factor: summary.promotion.factor })
                    : t('quota_management.promotion_until', {
                        factor: summary.promotion.factor,
                        date: formatInstantShort(summary.promotion.endsAtMs),
                      })}
                </span>
              )}
            </header>

            <div>
              <div className={styles.hero}>
                <strong className={styles.heroValue}>
                  {remainingValue ? `≈ ${formatUsdCompact(remainingValue.usd)}` : percentText}
                </strong>
                <span className={styles.heroLabel}>{t('quota_management.left_this_week')}</span>
              </div>
              <p className={styles.heroSub}>
                {remainingValue
                  ? t('quota_management.pool_left', {
                      tokens: formatTokensCompact(remainingValue.tokens),
                      percent: percentText,
                    })
                  : summary.metricLabel}
              </p>
            </div>

            <ul className={styles.segments}>
              {summary.segments.map((segment) => (
                <li key={segment.key} style={{ flexGrow: segment.weight }}>
                  <span className={styles.segmentTrack} aria-hidden="true">
                    <span
                      className={styles.segmentFill}
                      style={{
                        width: `${segment.remainingPercent ?? 0}%`,
                        backgroundColor: LEDGER_TONE_COLOR[segment.tone],
                      }}
                    />
                  </span>
                  <span className={styles.segmentLabel} title={segment.label}>
                    <span className={styles.segmentName}>{segment.label}</span>
                    <strong>
                      {segment.remainingPercent === null ? '--' : `${segment.remainingPercent}%`}
                    </strong>
                  </span>
                </li>
              ))}
            </ul>

            <dl className={styles.stats}>
              {last24h && (
                <div>
                  <dt>{t('quota_management.used_last_24h')}</dt>
                  <dd>
                    {formatUsdCompact(last24h.usd)}
                    <span>
                      {t('quota_management.token_amount', {
                        tokens: formatTokensCompact(last24h.tokens),
                      })}
                    </span>
                  </dd>
                </div>
              )}
              {runwayDays !== null && dailyAverage && (
                <div>
                  <dt>{t('quota_management.runway')}</dt>
                  <dd>
                    {runwayDays >= MAX_RUNWAY_DAYS
                      ? t('quota_management.runway_over_week')
                      : t('quota_management.runway_days', {
                          days: runwayDays.toLocaleString(i18n.resolvedLanguage, {
                            maximumFractionDigits: 1,
                          }),
                        })}
                    <span>
                      {t('quota_management.runway_rate', {
                        cost: formatUsdCompact(dailyAverage.usd),
                      })}
                    </span>
                  </dd>
                </div>
              )}
              <div>
                <dt>{t('quota_management.next_reset')}</dt>
                <dd>
                  {reset
                    ? (reset.relative ?? reset.absolute)
                    : summary.loadedCount > 0
                      ? t('quota_management.ledger_no_reset_pending')
                      : t('quota_management.ledger_waiting_load')}
                  {reset && summary.soonestResetLabel && (
                    <span>{summary.soonestResetLabel}</span>
                  )}
                </dd>
              </div>
            </dl>

            {(summary.expiring || summary.runsOutAtMs !== null) && (
              <p className={styles.alert}>
                <IconTimer size={15} aria-hidden="true" />
                {summary.expiring
                  ? t('quota_management.expiring', {
                      cost: formatUsdCompact(summary.expiring.value.usd),
                      account: summary.expiring.label,
                      time: formatInstantShort(summary.expiring.atMs),
                    })
                  : t('quota_management.pool_runs_out', {
                      time: formatInstantShort(summary.runsOutAtMs as number),
                    })}
              </p>
            )}
          </article>
        );
      })}
    </section>
  );
}
