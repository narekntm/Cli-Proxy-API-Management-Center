import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { IconRefreshCw } from '@/components/ui/icons';
import { Skeleton } from '@/components/ui/Skeleton';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { getTypeLabel } from '@/features/authFiles/constants';
import { deriveAuthFileIdentity } from '@/features/authFiles/identity';
import { QUOTA_TAB_ORDER, type QuotaSortMode } from '../constants';
import { isQuotaRefreshDisabled, type QuotaFileEntry } from '../logic';
import { evaluateSmartQuota } from '../smartSort';
import { QUOTA_ADAPTERS, type QuotaCardState } from '../providers';
import type { QuotaProviderType } from '../providers/types';
import { useClaudeResetGrants } from '../providers/claude/ClaudeResetGrants';
import { ClaudeResetGrantDialog } from '../providers/claude/ClaudeResetGrantDialog';
import { QuotaErrorMessage } from './QuotaErrorMessage';
import { QUOTA_PROGRESS_HIGH_THRESHOLD, QUOTA_PROGRESS_MEDIUM_THRESHOLD } from './QuotaMeter';
import {
  computeLedgerPacePercent,
  extractLedgerRow,
  formatLedgerResetDisplay,
  maskEmailText,
  resolveLedgerPlanSubtitle,
  type LedgerWindowMetric,
} from '../ledgerModel';
import styles from './QuotaLedger.module.scss';

export type QuotaLedgerProps = {
  entries: readonly QuotaFileEntry[];
  getQuota: (entry: QuotaFileEntry) => QuotaCardState | undefined;
  nowMs: number;
  canRefresh: boolean;
  resettingQuotaName: string | null;
  showEmails: boolean;
  showSecondaryClaude: boolean;
  sortMode?: QuotaSortMode;
  onRefresh: (entry: QuotaFileEntry) => void;
  onReset: (entry: QuotaFileEntry) => void;
};

const barToneClass = (percent: number | null): string => {
  if (percent === null || percent <= 0) return styles.barEmpty;
  if (percent >= QUOTA_PROGRESS_HIGH_THRESHOLD) return styles.barHigh;
  if (percent >= QUOTA_PROGRESS_MEDIUM_THRESHOLD) return styles.barMedium;
  return styles.barLow;
};

type QuotaLedgerRowProps = {
  entry: QuotaFileEntry;
  quota?: QuotaCardState;
  nowMs: number;
  canRefresh: boolean;
  resetting: boolean;
  showEmails: boolean;
  showSecondaryClaude: boolean;
  sortMode?: QuotaSortMode;
  onRefresh: () => void;
  onReset: () => void;
};

function QuotaLedgerMetricCell(props: {
  metric: LedgerWindowMetric;
  nowMs: number;
  locale: string | undefined;
  dimmed: boolean;
}) {
  const { metric, nowMs, locale, dimmed } = props;
  const { t } = useTranslation();
  const resetDisplay = formatLedgerResetDisplay(metric.resetLabel, metric.resetAtMs, nowMs, locale);
  const pacePercent = computeLedgerPacePercent(metric, nowMs);

  return (
    <div className={`${styles.metricCell} ${dimmed ? styles.metricCellDimmed : ''}`}>
      <div className={styles.metricTop}>
        <span className={styles.metricLabel} title={metric.label}>
          {metric.label}
        </span>
        <span className={styles.metricPercent}>
          {metric.remainingPercent === null ? (
            '--'
          ) : (
            <>
              {metric.remainingPercent}%
              <span className={styles.metricUnit}>
                {' '}
                {t('quota_management.ledger_left_suffix')}
              </span>
            </>
          )}
        </span>
      </div>
      <div className={styles.barTrack} aria-hidden="true">
        <span
          className={`${styles.barFill} ${barToneClass(metric.remainingPercent)}`}
          style={{
            width:
              metric.remainingPercent === null
                ? '0%'
                : `${Math.max(0, Math.min(100, metric.remainingPercent))}%`,
          }}
        />
        {pacePercent !== null && (
          <span
            className={styles.paceTick}
            style={{ left: `${pacePercent}%` }}
            title={`Time left in window: ${pacePercent}%`}
          />
        )}
      </div>
      <div className={styles.metricReset}>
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
            {t('quota_management.ledger_no_reset_pending')}
          </span>
        )}
      </div>
    </div>
  );
}

function QuotaLedgerRow(props: QuotaLedgerRowProps) {
  const {
    entry,
    quota,
    nowMs,
    canRefresh,
    resetting,
    showEmails,
    showSecondaryClaude,
    sortMode,
    onRefresh,
    onReset,
  } = props;
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const adapter = QUOTA_ADAPTERS[entry.type];
  const file = entry.file;
  const status = quota?.status ?? 'idle';
  const loading = status === 'loading';

  const identity = deriveAuthFileIdentity(file);
  const rawTitle = identity.primary || file.name;
  const displayTitle = showEmails ? rawTitle : maskEmailText(rawTitle);

  const planSubtitle = resolveLedgerPlanSubtitle(entry, quota, nowMs, locale, t);
  const secondaryEmail =
    identity.kind === 'note' && identity.secondary
      ? showEmails
        ? identity.secondary
        : maskEmailText(identity.secondary)
      : null;
  const subtitleParts = [planSubtitle, secondaryEmail].filter(Boolean);
  const subtitle = subtitleParts.join(' · ');

  const rowModel = useMemo(() => extractLedgerRow(entry, quota, t), [entry, quota, t]);
  const smartSignal = useMemo(
    () => (sortMode === 'smart' ? evaluateSmartQuota(entry, quota, nowMs) : null),
    [entry, nowMs, quota, sortMode]
  );

  const claudeReset = useClaudeResetGrants(
    file,
    entry.type === 'claude' && status !== 'idle',
    !canRefresh || loading || resetting,
    quota,
    onRefresh
  );

  const showCodexReset =
    entry.type === 'codex' &&
    status === 'success' &&
    Boolean(adapter.resetQuota) &&
    quota !== undefined &&
    Boolean(adapter.canResetQuota?.(quota));

  const showClaudeResetButton =
    entry.type === 'claude' && status === 'success' && (claudeReset.count ?? 0) > 0;

  const manualResetDisplay =
    rowModel.manualResets?.nextResetAtMs != null
      ? formatLedgerResetDisplay(
          rowModel.manualResets.nextResetLabel,
          rowModel.manualResets.nextResetAtMs,
          nowMs,
          locale
        )
      : null;

  return (
    <div className={`${styles.row} ${file.disabled ? styles.rowDisabled : ''}`}>
      <div className={styles.identityCol}>
        <div className={styles.accountTitleRow}>
          <div className={styles.accountTitle} title={displayTitle}>
            {displayTitle}
          </div>
          {smartSignal?.expiringSoon && (
            <span className={styles.smartBadgeUrgent}>
              {t('quota_management.smart_use_soon')}
            </span>
          )}
          {smartSignal?.weeklyExhausted && (
            <span className={styles.smartBadgeExhausted}>
              {t('quota_management.smart_weekly_done')}
            </span>
          )}
        </div>
        {subtitle && (
          <div className={styles.accountSubtitle} title={subtitle}>
            {subtitle}
          </div>
        )}
      </div>

      <div className={styles.metricsCol}>
        {status === 'loading' && rowModel.windows.length === 0 ? (
          <div className={styles.loadingRow} aria-busy="true">
            <Skeleton height={34} rounded={6} />
            <Skeleton height={34} rounded={6} />
            <Skeleton height={34} rounded={6} />
          </div>
        ) : status === 'error' && quota && rowModel.windows.length === 0 ? (
          <div className={styles.errorCell} role="alert">
            <QuotaErrorMessage quota={quota} i18nPrefix={adapter.i18nPrefix} />
          </div>
        ) : status === 'idle' ? (
          <div className={styles.idleCell}>{t(`${adapter.i18nPrefix}.idle`)}</div>
        ) : (
          <div className={styles.metricsWrap}>
            <div className={styles.metricsGrid}>
              {rowModel.windows.map((metric) => (
                <QuotaLedgerMetricCell
                  key={metric.id}
                  metric={metric}
                  nowMs={nowMs}
                  locale={locale}
                  dimmed={Boolean(metric.blockedByWeekly || (metric.muted && !showSecondaryClaude))}
                />
              ))}
              {rowModel.manualResets && (
                <div className={styles.manualResetsCell}>
                  <div className={styles.metricLabel}>
                    {t('quota_management.ledger_manual_resets')}
                  </div>
                  <div className={styles.manualResetsCount}>
                    <strong>{rowModel.manualResets.availableCount}</strong>{' '}
                    <span>{t('quota_management.ledger_available')}</span>
                  </div>
                  <div className={styles.metricReset}>
                    {manualResetDisplay ? (
                      <>
                        <span className={styles.resetAbsolute}>
                          {t('codex_quota.reset_credit_number', { index: 1 })}
                        </span>
                        <span className={styles.resetDot} aria-hidden="true">
                          ·
                        </span>
                        {manualResetDisplay.relative && (
                          <span className={styles.resetRelative}>{manualResetDisplay.relative}</span>
                        )}
                        {manualResetDisplay.relative && (
                          <span className={styles.resetDot} aria-hidden="true">
                            ·
                          </span>
                        )}
                        <span className={styles.resetAbsolute}>{manualResetDisplay.absolute}</span>
                      </>
                    ) : (
                      <span className={styles.resetAbsolute}>—</span>
                    )}
                  </div>
                </div>
              )}
            </div>
            {status === 'error' && quota ? (
              <div className={styles.cachedErrorNote} role="status">
                <QuotaErrorMessage quota={quota} i18nPrefix={adapter.i18nPrefix} />
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className={styles.actionsCol}>
        {showClaudeResetButton && (
          <button
            type="button"
            className={styles.actionButton}
            disabled={claudeReset.blocked}
            onClick={claudeReset.openDialog}
            aria-haspopup="dialog"
            title={t(`claude_reset.${claudeReset.buttonLabel}`)}
          >
            <IconRefreshCw size={13} className={claudeReset.busy ? styles.spinning : undefined} />
            <span>{t(`claude_reset.${claudeReset.buttonLabel}`)}</span>
          </button>
        )}
        {showCodexReset && (
          <button
            type="button"
            className={styles.actionButton}
            onClick={onReset}
            disabled={!canRefresh || loading || resetting}
            title={t('codex_quota.reset_button')}
          >
            <IconRefreshCw size={13} className={resetting ? styles.spinning : undefined} />
            <span>{t('codex_quota.reset_button')}</span>
          </button>
        )}
        <button
          type="button"
          className={styles.actionButton}
          onClick={onRefresh}
          disabled={isQuotaRefreshDisabled(
            canRefresh && !file.disabled,
            loading,
            resetting || claudeReset.busy
          )}
          title={t('auth_files.quota_refresh_hint')}
        >
          <IconRefreshCw size={13} className={loading ? styles.spinning : undefined} />
          <span>{t('auth_files.quota_refresh_single')}</span>
        </button>
      </div>

      {entry.type === 'claude' && (
        <ClaudeResetGrantDialog
          open={claudeReset.open}
          grants={claudeReset.grants}
          selected={claudeReset.selected}
          canRedeemGrant={claudeReset.canRedeemGrant}
          onSelect={claudeReset.selectGrant}
          busy={claudeReset.busy}
          loading={claudeReset.loading}
          pendingGrantId={claudeReset.pendingGrantId}
          message={claudeReset.message}
          name={displayTitle}
          onConfirm={() => void claudeReset.confirm()}
          onClose={claudeReset.closeDialog}
        />
      )}
    </div>
  );
}

export function QuotaLedger(props: QuotaLedgerProps) {
  const {
    entries,
    getQuota,
    nowMs,
    canRefresh,
    resettingQuotaName,
    showEmails,
    showSecondaryClaude,
    sortMode,
    onRefresh,
    onReset,
  } = props;
  const { t } = useTranslation();

  const groups = useMemo(() => {
    const byType = new Map<QuotaProviderType, QuotaFileEntry[]>();
    for (const entry of entries) {
      const list = byType.get(entry.type) ?? [];
      list.push(entry);
      byType.set(entry.type, list);
    }
    const ordered: Array<{ type: QuotaProviderType; items: QuotaFileEntry[] }> = [];
    for (const type of QUOTA_TAB_ORDER) {
      const items = byType.get(type);
      if (items && items.length > 0) {
        ordered.push({ type, items });
      }
    }
    return ordered;
  }, [entries]);

  return (
    <div className={styles.ledger}>
      {groups.map((group) => (
        <section key={group.type} className={styles.group}>
          <header className={styles.groupHeader}>
            <h2 className={styles.groupTitle}>{getTypeLabel(t, group.type)}</h2>
            <span className={styles.groupCount}>{group.items.length}</span>
          </header>
          <div className={styles.rows}>
            {group.items.map((entry) => {
              const cacheKey = getQuotaCacheKey(entry.file);
              const key = `${entry.type}:${cacheKey}`;
              return (
                <QuotaLedgerRow
                  key={key}
                  entry={entry}
                  quota={getQuota(entry)}
                  nowMs={nowMs}
                  canRefresh={canRefresh}
                  resetting={resettingQuotaName === cacheKey}
                  showEmails={showEmails}
                  showSecondaryClaude={showSecondaryClaude}
                  sortMode={sortMode}
                  onRefresh={() => onRefresh(entry)}
                  onReset={() => onReset(entry)}
                />
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
