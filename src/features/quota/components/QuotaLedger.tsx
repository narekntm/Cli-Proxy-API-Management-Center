import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { IconRefreshCw } from '@/components/ui/icons';
import { formatTokensCompact, formatUsd, formatUsdCompact } from '@/features/analytics/analyticsModel';
import { formatInstantShort } from '@/utils/quota';
import { Skeleton } from '@/components/ui/Skeleton';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import type { ClaudeQuotaState } from '@/types';
import { getTypeLabel } from '@/features/authFiles/constants';
import { deriveAuthFileIdentity } from '@/features/authFiles/identity';
import { QUOTA_TAB_ORDER } from '../constants';
import { isQuotaRefreshDisabled, type QuotaFileEntry } from '../logic';
import { QUOTA_ADAPTERS, type QuotaCardState } from '../providers';
import type { QuotaProviderType } from '../providers/types';
import { useClaudeResetGrants } from '../providers/claude/ClaudeResetGrants';
import { ClaudeResetGrantDialog } from '../providers/claude/ClaudeResetGrantDialog';
import { QuotaErrorMessage } from './QuotaErrorMessage';
import {
  computeLedgerPacePercent,
  extractLedgerRow,
  forecastLedgerWindow,
  formatLedgerResetDisplay,
  isLedgerWindowExpiring,
  maskEmailText,
  resolveLedgerPlan,
  resolveLedgerRenewal,
  resolveLedgerTone,
  resolveSeatStatus,
  resolveSeatValue,
  type LedgerSeat,
  type LedgerSeatStatus,
  type LedgerWindowMetric,
} from '../ledgerModel';
import { LEDGER_TONE_COLOR } from './ledgerTone';
import styles from './QuotaLedger.module.scss';

export type QuotaLedgerProps = {
  entries: readonly QuotaFileEntry[];
  getQuota: (entry: QuotaFileEntry) => QuotaCardState | undefined;
  /** Collector data by credential name; empty while the collector is offline. */
  seats: ReadonlyMap<string, LedgerSeat>;
  nowMs: number;
  canRefresh: boolean;
  resettingQuotaName: string | null;
  showEmails: boolean;
  onRefresh: (entry: QuotaFileEntry) => void;
  onReset: (entry: QuotaFileEntry) => void;
};

/** Shown beside the main limits as one line, not as another full meter. */
const isSideLimit = (metric: LedgerWindowMetric) => metric.id === 'seven-day-fable';

const STATUS_CLASS: Record<LedgerSeatStatus, string> = {
  in_use: styles.statusActive,
  standby: styles.statusQuiet,
  backup: styles.statusQuiet,
  low_5h: styles.statusWarn,
  resting: styles.statusWarn,
  used_up: styles.statusQuiet,
  disabled: styles.statusQuiet,
};

type QuotaLedgerRowProps = {
  entry: QuotaFileEntry;
  quota?: QuotaCardState;
  seat?: LedgerSeat;
  nowMs: number;
  canRefresh: boolean;
  resetting: boolean;
  showEmails: boolean;
  onRefresh: () => void;
  onReset: () => void;
};

function LimitCell(props: { metric: LedgerWindowMetric; nowMs: number }) {
  const { metric, nowMs } = props;
  const { t, i18n } = useTranslation();
  const { remainingPercent } = metric;
  const reset = formatLedgerResetDisplay(
    metric.resetLabel,
    metric.resetAtMs,
    nowMs,
    i18n.resolvedLanguage
  );
  const timeLeftPercent = computeLedgerPacePercent(metric, nowMs);
  const tone = resolveLedgerTone(remainingPercent, forecastLedgerWindow(metric, nowMs));

  return (
    <div className={`${styles.cell} ${metric.blockedByWeekly ? styles.cellDimmed : ''}`}>
      <div className={styles.cellLabel}>{metric.label}</div>
      <div className={styles.cellValue}>
        {remainingPercent === null ? (
          '--'
        ) : (
          <>
            {remainingPercent}% <small>{t('quota_management.ledger_left_suffix')}</small>
          </>
        )}
      </div>
      <div className={styles.barTrack} aria-hidden="true">
        <span
          className={styles.barFill}
          style={{ width: `${remainingPercent ?? 0}%`, backgroundColor: LEDGER_TONE_COLOR[tone] }}
        />
        {timeLeftPercent !== null && (
          <span
            className={styles.timeMark}
            style={{ left: `${timeLeftPercent}%` }}
            title={t('quota_management.time_left', { percent: timeLeftPercent })}
          />
        )}
      </div>
      <div className={styles.cellNote}>
        {reset ? (
          <span title={reset.absolute}>
            {t('quota_management.resets', { time: reset.relative ?? reset.absolute })}
            {reset.relative && <> · {reset.absolute}</>}
          </span>
        ) : (
          t('quota_management.ledger_no_reset_pending')
        )}
      </div>
    </div>
  );
}

function UsageCell(props: { usage: NonNullable<LedgerSeat['usage']> }) {
  const { usage } = props;
  const { t } = useTranslation();
  const max = Math.max(...usage.days.map((day) => day.usd));

  return (
    <div className={styles.cell}>
      <div className={styles.cellLabel}>{t('quota_management.used_last_24h')}</div>
      <div className={styles.cellValue}>
        {formatUsdCompact(usage.last24h.usd)}{' '}
        <small>
          {t('quota_management.token_amount', {
            tokens: formatTokensCompact(usage.last24h.tokens),
          })}
        </small>
      </div>
      <div
        className={styles.days}
        role="img"
        aria-label={t('quota_management.days_chart', { days: usage.days.length })}
      >
        {usage.days.map((day) => (
          <span
            key={day.day}
            title={`${day.day} · ${formatUsd(day.usd)} · ${t('quota_management.token_amount', {
              tokens: formatTokensCompact(day.tokens),
            })}`}
          >
            <i style={{ height: max > 0 ? `${(day.usd / max) * 100}%` : 0 }} />
          </span>
        ))}
      </div>
    </div>
  );
}

/** One sentence that says what the numbers in the row mean for this account. */
function OutlookLine(props: { metric: LedgerWindowMetric; seat?: LedgerSeat; nowMs: number }) {
  const { metric, seat, nowMs } = props;
  const { t } = useTranslation();
  const outlook = forecastLedgerWindow(metric, nowMs);
  if (!outlook) return null;

  switch (outlook.kind) {
    case 'empty':
      return <span>{t('quota_management.outlook_empty')}</span>;
    case 'early':
      return <span>{t('quota_management.outlook_early')}</span>;
    case 'runs_out':
      return (
        <span className={styles.outlookWarn}>
          {t('quota_management.outlook_runs_out', { time: formatInstantShort(outlook.atMs) })}
        </span>
      );
    case 'lasts': {
      const unused = resolveSeatValue(seat, outlook.unusedPercent);
      const amount = unused
        ? `${outlook.unusedPercent}% (≈ ${formatUsdCompact(unused.usd)})`
        : `${outlook.unusedPercent}%`;
      return isLedgerWindowExpiring(metric, outlook, nowMs) ? (
        <span className={styles.outlookWarn}>
          {t('quota_management.outlook_expiring', { amount })}
        </span>
      ) : (
        <span>{t('quota_management.outlook_lasts', { amount })}</span>
      );
    }
  }
}

function QuotaLedgerRow(props: QuotaLedgerRowProps) {
  const { entry, quota, seat, nowMs, canRefresh, resetting, showEmails, onRefresh, onReset } =
    props;
  const { t } = useTranslation();
  const adapter = QUOTA_ADAPTERS[entry.type];
  const file = entry.file;
  const status = quota?.status ?? 'idle';
  const loading = status === 'loading';

  const identity = deriveAuthFileIdentity(file);
  const mask = (value: string) => (showEmails ? value : maskEmailText(value));
  const displayTitle = mask(identity.primary || file.name);
  const plan = resolveLedgerPlan(entry, quota, t);
  const subtitle = [
    identity.kind === 'note' && identity.secondary ? mask(identity.secondary) : null,
    resolveLedgerRenewal(entry, quota, t),
  ]
    .filter(Boolean)
    .join(' · ');

  const rowModel = useMemo(() => extractLedgerRow(entry, quota, t), [entry, quota, t]);
  const [mainLimit] = rowModel.windows;
  const limits = rowModel.windows.filter((metric) => metric === mainLimit || !isSideLimit(metric));
  const sideLimits = rowModel.windows.filter((metric) => !limits.includes(metric));
  // Claude Ultra has a weekly limit and no 5-hour one; say so instead of leaving a gap.
  const lacksFiveHour =
    entry.type === 'claude' &&
    (quota as ClaudeQuotaState | undefined)?.planType === 'plan_max20' &&
    !limits.some((metric) => metric.id === 'five-hour');

  const valueLeft = resolveSeatValue(seat, mainLimit?.remainingPercent);
  const seatStatus = resolveSeatStatus(seat, Boolean(file.disabled));
  const share = seat?.managed ? Math.round(seat.effectiveSharePercent) : 0;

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

  const { manualResets } = rowModel;
  const notes = [
    ...sideLimits.map((metric) =>
      t('quota_management.side_limit', {
        label: metric.label,
        percent: metric.remainingPercent === null ? '--' : `${metric.remainingPercent}%`,
      })
    ),
    ...(manualResets?.availableCount
      ? [
          [
            `${t('quota_management.ledger_manual_resets')}: ${manualResets.availableCount}`,
            manualResets.nextResetLabel &&
              `${t('quota_management.windows_credit_expires')} ${manualResets.nextResetLabel}`,
          ]
            .filter(Boolean)
            .join(' · '),
        ]
      : []),
  ];

  return (
    <div className={`${styles.row} ${file.disabled ? styles.rowDisabled : ''}`}>
      <div className={styles.identity}>
        <div className={styles.titleRow}>
          <span className={styles.title} title={displayTitle}>
            {displayTitle}
          </span>
          {plan && <span className={styles.plan}>{plan}</span>}
        </div>
        {subtitle && (
          <div className={styles.subtitle} title={subtitle}>
            {subtitle}
          </div>
        )}
        {seatStatus && (
          <span
            className={`${styles.status} ${STATUS_CLASS[seatStatus]}`}
            title={t(`quota_management.status_${seatStatus}_hint`)}
          >
            {t(`quota_management.status_${seatStatus}`)}
            {seatStatus === 'in_use' && share > 0 && share < 100 ? ` · ${share}%` : ''}
          </span>
        )}
      </div>

      <div className={styles.body}>
        {status === 'loading' && rowModel.windows.length === 0 ? (
          <div className={styles.cells} aria-busy="true">
            <Skeleton height={58} rounded={6} />
            <Skeleton height={58} rounded={6} />
            <Skeleton height={58} rounded={6} />
          </div>
        ) : status === 'error' && quota && rowModel.windows.length === 0 ? (
          <div className={styles.errorCell} role="alert">
            <QuotaErrorMessage quota={quota} i18nPrefix={adapter.i18nPrefix} />
          </div>
        ) : status === 'idle' ? (
          <div className={styles.idleCell}>{t(`${adapter.i18nPrefix}.idle`)}</div>
        ) : (
          <>
            <div className={styles.cells}>
              {valueLeft && (
                <div className={styles.cell}>
                  <div className={styles.cellLabel}>{t('quota_management.left_this_week')}</div>
                  <div className={styles.cellHero}>≈ {formatUsdCompact(valueLeft.usd)}</div>
                  <div className={styles.cellNote}>
                    {t('quota_management.token_amount', {
                      tokens: formatTokensCompact(valueLeft.tokens),
                    })}
                  </div>
                </div>
              )}
              {limits.map((metric) => (
                <LimitCell key={metric.id} metric={metric} nowMs={nowMs} />
              ))}
              {lacksFiveHour && (
                <div className={styles.cell}>
                  <div className={styles.cellLabel}>{t('claude_quota.five_hour')}</div>
                  <div className={styles.cellNone}>{t('quota_management.no_limit')}</div>
                </div>
              )}
              {seat?.usage && <UsageCell usage={seat.usage} />}
            </div>
            <div className={styles.footer}>
              {mainLimit && <OutlookLine metric={mainLimit} seat={seat} nowMs={nowMs} />}
              {notes.map((note) => (
                <span key={note} className={styles.note}>
                  {note}
                </span>
              ))}
            </div>
            {status === 'error' && quota ? (
              <div className={styles.cachedErrorNote} role="status">
                <QuotaErrorMessage quota={quota} i18nPrefix={adapter.i18nPrefix} />
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className={styles.actions}>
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
          className={`${styles.actionButton} ${styles.refreshButton}`}
          onClick={onRefresh}
          disabled={isQuotaRefreshDisabled(
            canRefresh && !file.disabled,
            loading,
            resetting || claudeReset.busy
          )}
          title={t('auth_files.quota_refresh_hint')}
          aria-label={t('auth_files.quota_refresh_single')}
        >
          <IconRefreshCw size={15} className={loading ? styles.spinning : undefined} />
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
    seats,
    nowMs,
    canRefresh,
    resettingQuotaName,
    showEmails,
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
                  seat={seats.get(entry.file.name)}
                  nowMs={nowMs}
                  canRefresh={canRefresh}
                  resetting={resettingQuotaName === cacheKey}
                  showEmails={showEmails}
                  onRefresh={() => onRefresh(entry)}
                  onReset={() => onReset(entry)}
                />
              );
            })}
          </div>
        </section>
      ))}

      <dl className={styles.guide}>
        <div>
          <dt>
            <span className={styles.guideBar} aria-hidden="true">
              <i />
            </span>
            {t('quota_management.guide_bar_title')}
          </dt>
          <dd>{t('quota_management.guide_bar')}</dd>
        </div>
        <div>
          <dt>
            <span className={styles.guideMark} aria-hidden="true" />
            {t('quota_management.guide_mark_title')}
          </dt>
          <dd>{t('quota_management.guide_mark')}</dd>
        </div>
        <div>
          <dt>
            <span aria-hidden="true">≈</span>
            {t('quota_management.guide_value_title')}
          </dt>
          <dd>{t('quota_management.guide_value')}</dd>
        </div>
      </dl>
    </div>
  );
}
