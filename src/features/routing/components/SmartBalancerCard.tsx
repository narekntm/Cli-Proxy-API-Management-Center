import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconRefreshCw } from '@/components/ui/icons';
import {
  AnalyticsApiError,
  analyticsApi,
  type BalancerAccountStatus,
  type BalancerBand,
  type BalancerStatusResponse,
} from '@/services/api/analytics';
import {
  formatPlanBadge,
  formatProviderLabel,
  formatRelativeTime,
} from '@/features/analytics/analyticsModel';
import { useNotificationStore } from '@/stores';
import styles from './SmartBalancerCard.module.scss';

const RATIO_OPTIONS = [2, 3, 4] as const;

interface SmartBalancerCardProps {
  connected: boolean;
  nowMs: number;
  onSynced?: () => void;
}

function getBandStyle(band: BalancerBand): string {
  switch (band) {
    case 'expiring_soon':
      return styles.bandExpiring;
    case 'active':
      return styles.bandActive;
    case 'low_5h':
    case 'cooldown_5h':
      return styles.bandCooldown;
    case 'fallback':
      return styles.bandFallback;
    case 'weekly_done':
    case 'disabled':
    case 'unknown':
    default:
      return styles.bandExhausted;
  }
}

function formatCooldownShort(seconds: number): string {
  if (seconds >= 3600) return `${Math.ceil(seconds / 3600)}h`;
  if (seconds >= 60) return `${Math.ceil(seconds / 60)}m`;
  return `${Math.max(1, seconds)}s`;
}

function formatPct(value: number | null): string {
  return value === null ? '—' : `${Math.round(value)}%`;
}

function formatPriorityWeight(account: BalancerAccountStatus): string {
  const prio = account.currentPriority;
  const weight = account.currentWeight;
  if (!account.managed) {
    return `p${prio}`;
  }
  return `p${prio} · w${weight ?? 1}`;
}

export function SmartBalancerCard({ connected, nowMs, onSynced }: SmartBalancerCardProps) {
  const { t } = useTranslation();
  const showNotification = useNotificationStore((state) => state.showNotification);

  const [status, setStatus] = useState<BalancerStatusResponse | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showActions, setShowActions] = useState(false);

  const fetchStatus = useCallback(async (signal?: AbortSignal) => {
    if (!connected) return;
    try {
      const next = await analyticsApi.getBalancerStatus(signal);
      setStatus(next);
      setOffline(false);
    } catch (err) {
      if (signal?.aborted) return;
      if (err instanceof AnalyticsApiError && err.offline) {
        setOffline(true);
      }
    }
  }, [connected]);

  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    void fetchStatus(controller.signal);
    const timer = window.setInterval(() => {
      void fetchStatus();
    }, 20_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [connected, fetchStatus]);

  const handleConfigPatch = async (patch: {
    enabled?: boolean;
    personalPlusFallback?: boolean;
    claudeProFallback?: boolean;
    maxWeightRatio?: number;
  }) => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await analyticsApi.updateBalancerConfig(patch);
      setStatus(next);
      setOffline(false);
      onSynced?.();
    } catch (err) {
      showNotification(
        err instanceof Error ? err.message : t('common.unknown_error'),
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await analyticsApi.syncBalancerNow();
      setStatus(res);
      setOffline(false);
      showNotification(
        res.appliedCount > 0
          ? t('routing.smart_balancer_synced', { count: res.appliedCount })
          : t('routing.smart_balancer_in_sync'),
        'success'
      );
      if (res.appliedCount > 0) {
        onSynced?.();
      }
    } catch (err) {
      showNotification(
        err instanceof Error ? err.message : t('common.unknown_error'),
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const getBandLabel = (account: BalancerAccountStatus): string => {
    if (!account.managed && !account.disabled) {
      return t('routing.smart_balancer_band_single');
    }
    switch (account.band) {
      case 'expiring_soon':
        return t('routing.smart_balancer_band_expiring');
      case 'active':
        return t('routing.smart_balancer_band_active');
      case 'low_5h':
        return t('routing.smart_balancer_band_low_5h');
      case 'fallback':
        return t('routing.smart_balancer_band_fallback');
      case 'cooldown_5h':
        return t('routing.smart_balancer_band_cooldown');
      case 'weekly_done':
        return t('routing.smart_balancer_band_weekly_done');
      case 'disabled':
        return t('routing.smart_balancer_band_disabled');
      default:
        return t('routing.smart_balancer_band_unknown');
    }
  };

  if (!connected) return null;

  if (offline && !status) {
    return (
      <div className={styles.offlineStrip}>
        <span>{t('routing.smart_balancer_offline')}</span>
        <button
          type="button"
          className={styles.toggleBtn}
          onClick={() => void fetchStatus()}
        >
          <IconRefreshCw size={12} />
          <span>{t('routing.retry')}</span>
        </button>
      </div>
    );
  }

  if (!status) return null;

  const isWrr = status.routingStrategy === 'weighted-round-robin';

  return (
    <section className={styles.card} aria-label={t('routing.smart_balancer_title')}>
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <div className={styles.titleRow}>
            <h2 className={styles.title}>{t('routing.smart_balancer_title')}</h2>
            <span
              className={`${styles.strategyPill} ${!isWrr ? styles.strategyWarnPill : ''}`}
            >
              {status.routingStrategy}
              {status.sessionAffinity ? ' · sticky' : ''}
            </span>
          </div>
          <p className={styles.subtitle}>
            {t('routing.smart_balancer_subtitle')}
            {status.lastReconcileAt ? (
              <span className={styles.metaInline}>
                {' · '}
                {t('routing.smart_balancer_last_sync', {
                  time: formatRelativeTime(status.lastReconcileAt, nowMs),
                })}
              </span>
            ) : null}
          </p>
        </div>

        <div className={styles.controls}>
          <button
            type="button"
            className={`${styles.toggleBtn} ${status.config.enabled ? styles.toggleBtnActive : ''}`}
            disabled={busy}
            onClick={() => void handleConfigPatch({ enabled: !status.config.enabled })}
          >
            <span className={status.config.enabled ? styles.dotOn : styles.dotOff} />
            <span>
              {status.config.enabled
                ? t('routing.smart_balancer_auto_on')
                : t('routing.smart_balancer_auto_off')}
            </span>
          </button>

          <button
            type="button"
            className={`${styles.toggleBtn} ${
              status.config.personalPlusFallback ? styles.toggleBtnPrimary : ''
            }`}
            disabled={busy}
            onClick={() =>
              void handleConfigPatch({
                personalPlusFallback: !status.config.personalPlusFallback,
              })
            }
          >
            <span>
              {status.config.personalPlusFallback
                ? t('routing.smart_balancer_plus_fallback_on')
                : t('routing.smart_balancer_plus_fallback_off')}
            </span>
          </button>

          {status.accounts.filter((a) => a.provider === 'claude' && !a.disabled).length > 1 ? (
            <button
              type="button"
              className={`${styles.toggleBtn} ${
                status.config.claudeProFallback !== false ? styles.toggleBtnPrimary : ''
              }`}
              disabled={busy}
              onClick={() =>
                void handleConfigPatch({
                  claudeProFallback: status.config.claudeProFallback === false,
                })
              }
            >
              <span>
                {status.config.claudeProFallback !== false
                  ? t('routing.smart_balancer_pro_fallback_on')
                  : t('routing.smart_balancer_pro_fallback_off')}
              </span>
            </button>
          ) : null}

          <div
            className={styles.ratioGroup}
            role="group"
            aria-label={t('routing.smart_balancer_spread')}
          >
            <span className={styles.ratioLabel}>{t('routing.smart_balancer_spread')}</span>
            {RATIO_OPTIONS.map((ratio) => {
              const active = Math.round(status.config.maxWeightRatio) === ratio;
              return (
                <button
                  key={ratio}
                  type="button"
                  disabled={busy}
                  className={`${styles.ratioBtn} ${active ? styles.ratioBtnActive : ''}`}
                  onClick={() => void handleConfigPatch({ maxWeightRatio: ratio })}
                >
                  {ratio}x
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className={styles.toggleBtn}
            disabled={busy}
            onClick={() => void handleSyncNow()}
          >
            <IconRefreshCw size={12} className={busy ? styles.spinIcon : undefined} />
            <span>{t('routing.smart_balancer_sync_now')}</span>
          </button>
        </div>
      </div>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>{t('routing.smart_balancer_col_account')}</th>
              <th>{t('routing.smart_balancer_col_band')}</th>
              <th className={styles.numCol}>{t('routing.smart_balancer_col_weekly')}</th>
              <th className={styles.numCol}>{t('routing.smart_balancer_col_five_hour')}</th>
              <th className={styles.numCol}>{t('routing.smart_balancer_col_score')}</th>
              <th className={styles.numCol}>{t('routing.smart_balancer_col_priority_weight')}</th>
              <th className={styles.numCol}>{t('routing.smart_balancer_col_share')}</th>
            </tr>
          </thead>
          <tbody>
            {status.accounts.map((account) => {
              const isDim =
                account.band === 'weekly_done' ||
                account.band === 'cooldown_5h' ||
                account.band === 'disabled';
              const tagText = account.plan
                ? formatPlanBadge(account.plan).toUpperCase()
                : formatProviderLabel(account.provider).toUpperCase();
              return (
                <tr key={account.name} className={isDim ? styles.dimRow : undefined}>
                  <td>
                    <span className={styles.accountCell}>
                      <span className={styles.accountName}>{account.displayLabel}</span>
                      <span className={styles.planTag}>{tagText}</span>
                    </span>
                  </td>
                  <td>
                    <span className={styles.bandCell}>
                      <span className={`${styles.bandPill} ${getBandStyle(account.band)}`}>
                        {getBandLabel(account)}
                      </span>
                      {account.tier === 3 &&
                      account.modelCooldowns &&
                      account.modelCooldowns.length > 0 ? (
                        <span
                          className={styles.modelCooldownPill}
                          title={t('routing.smart_balancer_model_cooldown_title')}
                        >
                          {account.modelCooldowns
                            .slice(0, 2)
                            .map((cd) => `${cd.model} ${formatCooldownShort(cd.remainingSeconds)}`)
                            .join(', ')}
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className={styles.numCol}>{formatPct(account.weeklyRemaining)}</td>
                  <td className={styles.numCol}>{formatPct(account.fiveHourRemaining)}</td>
                  <td className={styles.numCol}>
                    {account.score >= 0 ? account.score.toFixed(1) : '—'}
                  </td>
                  <td className={`${styles.numCol} ${styles.pwCell}`}>
                    {formatPriorityWeight(account)}
                  </td>
                  <td className={styles.numCol}>
                    <span className={styles.shareCell}>
                      <span className={styles.shareTrack}>
                        <span
                          className={`${styles.shareFill} ${
                            account.band === 'fallback' ? styles.shareFillFallback : ''
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, account.effectiveSharePercent))}%` }}
                        />
                      </span>
                      <span className={styles.shareText}>{account.effectiveSharePercent}%</span>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className={styles.footerRow}>
        <span className={styles.safetyHint}>{t('routing.smart_balancer_safety_hint')}</span>
        {status.recentActions.length > 0 ? (
          <button
            type="button"
            className={styles.historyToggle}
            onClick={() => setShowActions((v) => !v)}
          >
            {showActions
              ? t('routing.smart_balancer_hide_log')
              : t('routing.smart_balancer_show_log', { count: status.recentActions.length })}
          </button>
        ) : null}
      </div>

      {showActions && status.recentActions.length > 0 ? (
        <div className={styles.actionsList}>
          {status.recentActions.slice(0, 12).map((act, idx) => (
            <div key={`${act.tsMs}-${act.name}-${idx}`} className={styles.actionRow}>
              <span className={styles.actionMain}>
                <span className={styles.actionAccount}>{act.displayLabel}</span>
                <span className={styles.actionDelta}>
                  p{act.prevPriority}·w{act.prevWeight ?? 1} → p{act.nextPriority}·w{act.nextWeight}
                </span>
                <span>{act.reason}</span>
              </span>
              <span className={styles.actionTime}>{formatRelativeTime(act.tsMs, nowMs)}</span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
