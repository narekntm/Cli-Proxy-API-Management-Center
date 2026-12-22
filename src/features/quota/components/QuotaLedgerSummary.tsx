import { useTranslation } from 'react-i18next';
import { ProviderArtwork } from '@/components/common/ProviderArtwork';
import type { ResolvedTheme } from '@/types';
import {
  getAuthFileIcon,
  getThemeSurfaceIconBackground,
  getTypeLabel,
  isThemeSurfaceIconProvider,
} from '@/features/authFiles/constants';
import { formatTokensCompact, formatUsdCompact } from '@/features/analytics/analyticsModel';
import { QUOTA_PROGRESS_HIGH_THRESHOLD, QUOTA_PROGRESS_MEDIUM_THRESHOLD } from './QuotaMeter';
import { formatLedgerResetDisplay, type LedgerProviderSummary } from '../ledgerModel';
import type { QuotaTabId } from '../constants';
import styles from './QuotaLedgerSummary.module.scss';

export type QuotaLedgerSummaryProps = {
  summaries: readonly LedgerProviderSummary[];
  activeTab: QuotaTabId;
  resolvedTheme: ResolvedTheme;
  nowMs: number;
  showSecondaryClaude: boolean;
  onToggleSecondaryClaude: () => void;
  onSelectTab: (tab: QuotaTabId) => void;
};

const segmentToneClass = (percent: number | null): string => {
  if (percent === null || percent <= 0) return styles.segmentEmpty;
  if (percent >= QUOTA_PROGRESS_HIGH_THRESHOLD) return styles.segmentHigh;
  if (percent >= QUOTA_PROGRESS_MEDIUM_THRESHOLD) return styles.segmentMedium;
  return styles.segmentLow;
};

export function QuotaLedgerSummary(props: QuotaLedgerSummaryProps) {
  const {
    summaries,
    activeTab,
    resolvedTheme,
    nowMs,
    showSecondaryClaude,
    onToggleSecondaryClaude,
    onSelectTab,
  } = props;
  const { t, i18n } = useTranslation();

  if (summaries.length === 0) return null;

  return (
    <section
      className={styles.strip}
      aria-label={t('quota_management.ledger_pool_summary_label')}
    >
      {summaries.map((summary) => {
        const typeLabel = getTypeLabel(t, summary.type);
        const iconSrc = getAuthFileIcon(summary.type, resolvedTheme);
        const isActive = activeTab === summary.type;
        const resetDisplay =
          summary.soonestResetAtMs !== null
            ? formatLedgerResetDisplay(null, summary.soonestResetAtMs, nowMs, i18n.resolvedLanguage)
            : null;

        return (
          <div
            key={summary.type}
            className={`${styles.tile} ${isActive ? styles.tileActive : ''}`}
          >
            <button
              type="button"
              className={styles.tileMain}
              onClick={() => onSelectTab(isActive ? 'all' : summary.type)}
              aria-pressed={isActive}
            >
              <div className={styles.tileHeader}>
                <span className={styles.providerTitle}>
                  <span
                    className={styles.iconWrap}
                    style={
                      isThemeSurfaceIconProvider(summary.type)
                        ? { background: getThemeSurfaceIconBackground(resolvedTheme) }
                        : undefined
                    }
                  >
                    <ProviderArtwork provider={summary.type} src={iconSrc} className={styles.icon}>
                      <span className={styles.iconFallback}>
                        {typeLabel.slice(0, 1).toUpperCase()}
                      </span>
                    </ProviderArtwork>
                  </span>
                  <span className={styles.providerName}>{typeLabel}</span>
                </span>
                <span className={styles.credCount}>
                  {t('quota_management.ledger_credential_count', {
                    count: summary.credentialCount,
                  })}
                </span>
              </div>

              <div className={styles.metricLabel}>{summary.metricLabel}</div>

              <div className={styles.heroRow}>
                <span className={styles.heroValue}>
                  {summary.totalRemainingPercent === null
                    ? '--'
                    : `${summary.totalRemainingPercent}%`}
                </span>
                <span className={styles.heroMax}>
                  {t('quota_management.ledger_of_max', { max: `${summary.maxPercent}%` })}
                  {!summary.hasWeightedTiers && summary.totalRemainingPercent !== null
                    ? ` ${t('quota_management.ledger_left_suffix')}`
                    : ''}
                </span>
                {summary.hasWeightedTiers && summary.weightedRemainingPercent !== null && (
                  <span className={styles.heroShare}>
                    ({summary.weightedRemainingPercent}% {t('quota_management.ledger_left_suffix')})
                  </span>
                )}
              </div>

              <div className={styles.segments} aria-hidden="true">
                {summary.segments.map((seg) => {
                  const weightedLabel =
                    summary.hasWeightedTiers && seg.weight !== 1
                      ? `${seg.label} (${seg.weight}×)`
                      : seg.label;
                  const valuePart =
                    seg.remainingPercent === null
                      ? '--'
                      : summary.hasWeightedTiers && seg.weight > 1
                        ? `${seg.remainingPercent}% (${Math.round(seg.remainingPercent * seg.weight)}% / ${Math.round(seg.weight * 100)}%)`
                        : `${seg.remainingPercent}%`;
                  return (
                    <span
                      key={seg.key}
                      className={styles.segmentTrack}
                      style={{ flexGrow: seg.weight }}
                      title={`${weightedLabel}: ${valuePart}`}
                    >
                      <span
                        className={`${styles.segmentFill} ${segmentToneClass(seg.remainingPercent)}`}
                        style={{
                          width:
                            seg.remainingPercent === null
                              ? '0%'
                              : `${Math.max(0, Math.min(100, seg.remainingPercent))}%`,
                        }}
                      />
                    </span>
                  );
                })}
              </div>

              {summary.remainingValue && (
                <div className={styles.valueLine}>
                  {t('quota_management.ledger_value_left', {
                    cost: formatUsdCompact(summary.remainingValue.usd),
                    tokens: formatTokensCompact(summary.remainingValue.tokens),
                  })}
                </div>
              )}

              <div className={styles.resetLine}>
                {resetDisplay ? (
                  <>
                    {resetDisplay.relative && (
                      <span className={styles.resetRelative}>{resetDisplay.relative}</span>
                    )}
                    {resetDisplay.relative && (
                      <span className={styles.resetDot} aria-hidden="true">
                        ·
                      </span>
                    )}
                    <span className={styles.resetAbsolute}>{resetDisplay.absolute}</span>
                  </>
                ) : (
                  <span className={styles.resetAbsolute}>
                    {summary.loadedCount > 0
                      ? t('quota_management.ledger_no_reset_pending')
                      : t('quota_management.ledger_waiting_load')}
                  </span>
                )}
              </div>
            </button>

            {summary.secondarySummary && (
              <div className={styles.secondaryFooter}>
                <span className={styles.secondaryMetric}>
                  <span>{summary.secondarySummary.label}</span>
                  <strong className={styles.secondaryValue}>
                    {summary.secondarySummary.totalRemainingPercent}%{' '}
                    {t('quota_management.ledger_left_suffix')}
                  </strong>
                </span>
                <button
                  type="button"
                  className={styles.secondaryToggle}
                  onClick={onToggleSecondaryClaude}
                  aria-pressed={showSecondaryClaude}
                >
                  {showSecondaryClaude
                    ? t('quota_management.ledger_hide')
                    : t('quota_management.ledger_show')}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
