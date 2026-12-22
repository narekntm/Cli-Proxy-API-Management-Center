import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { IconRefreshCw, IconX } from '@/components/ui/icons';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useNow } from '@/hooks/useNow';
import { useRevealGroup } from '@/hooks/motion';
import {
  ANALYTICS_COLLECTOR_URL_KEY,
  AnalyticsApiError,
  analyticsApi,
  resolveCollectorBaseUrl,
  type AnalyticsRange,
  type AnalyticsResponse,
  type AnalyticsViewMode,
  type InFlightResponse,
  type SourceFilter,
} from '@/services/api/analytics';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';
import { useAuthStore, useNotificationStore } from '@/stores';
import { QUOTA_SHOW_EMAILS_KEY } from '@/features/quota/constants';
import headerStyles from '@/features/quota/components/QuotaHeader.module.scss';
import {
  formatMetricValue,
  formatPercent,
  formatProviderLabel,
  formatRelativeTime,
  getBreakdownValue,
  getProviderColor,
} from './analyticsModel';
import { AnalyticsChart } from './components/AnalyticsChart';
import {
  AnalyticsBreakdownTable,
  type BreakdownSelection,
  type BreakdownTab,
} from './components/AnalyticsBreakdownTable';
import { MetricTabs } from './components/MetricTabs';
import { StatTiles } from './components/StatTiles';
import { ActivityCard, CostTypeCard } from './components/UsagePatterns';
import styles from './AnalyticsPage.module.scss';

const RANGE_OPTIONS: AnalyticsRange[] = ['24h', '7d', '30d', '90d', 'all'];
const SOURCE_OPTIONS: SourceFilter[] = ['all', 'live', 'backfill'];
const ANALYTICS_POLL_MS = 10_000;
/** New requests barely move the figures of a longer range. */
const ANALYTICS_LONG_RANGE_POLL_MS = 30_000;
const INFLIGHT_POLL_MS = 3_000;
const EMPTY_SELECTION: BreakdownSelection = { provider: '', account: '', model: '' };

function readStoredShowEmails(): boolean {
  const raw = optionalLocalStorage.getItem(QUOTA_SHOW_EMAILS_KEY);
  if (raw === 'false') return false;
  return true;
}

export function AnalyticsPage() {
  const { t } = useTranslation();
  const revealRef = useRevealGroup<HTMLDivElement>();
  const { showNotification } = useNotificationStore();
  const connectionStatus = useAuthStore((s) => s.connectionStatus);
  const apiBase = useAuthStore((s) => s.apiBase);

  const [range, setRange] = useState<AnalyticsRange>('30d');
  const [viewMode, setViewMode] = useState<AnalyticsViewMode>('cost');
  const [source, setSource] = useState<SourceFilter>('all');
  const [selection, setSelection] = useState<BreakdownSelection>(EMPTY_SELECTION);
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>('accounts');
  const [livePolling, setLivePolling] = useState(true);
  const [showEmails, setShowEmails] = useState<boolean>(readStoredShowEmails);

  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [inFlight, setInFlight] = useState<InFlightResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [error, setError] = useState<{ message: string; offline: boolean } | null>(null);
  const [customUrlInput, setCustomUrlInput] = useState(
    () => optionalLocalStorage.getItem(ANALYTICS_COLLECTOR_URL_KEY) ?? ''
  );

  const nowMs = useNow(livePolling);
  const requestSeqRef = useRef(0);
  const collectorUrl = useMemo(() => resolveCollectorBaseUrl(apiBase), [apiBase]);

  const loadAnalytics = useCallback(
    async (silent = false) => {
      if (connectionStatus !== 'connected') {
        setLoading(false);
        return;
      }
      const seq = ++requestSeqRef.current;
      if (!silent) {
        setRefreshing(true);
      }
      try {
        const res = await analyticsApi.getAnalytics({
          range,
          source,
          provider: selection.provider || undefined,
          account: selection.account || undefined,
          model: selection.model || undefined,
        });
        if (seq !== requestSeqRef.current) return;
        setData(res);
        setError(null);
      } catch (err: unknown) {
        if (seq !== requestSeqRef.current) return;
        if (err instanceof AnalyticsApiError) {
          setError({ message: err.message, offline: err.offline });
        } else {
          setError({
            message: err instanceof Error ? err.message : t('common.unknown_error'),
            offline: false,
          });
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [connectionStatus, range, source, selection, t]
  );

  const loadInFlight = useCallback(async () => {
    if (connectionStatus !== 'connected') return;
    try {
      const res = await analyticsApi.getInFlight();
      setInFlight(res);
    } catch {
      // ignore transient poll errors; main analytics fetch surfaces offline banner
    }
  }, [connectionStatus]);

  useHeaderRefresh(() => loadAnalytics(false));

  useEffect(() => {
    void loadAnalytics(false);
  }, [loadAnalytics]);

  useEffect(() => {
    void loadInFlight();
  }, [loadInFlight]);

  useEffect(() => {
    if (!livePolling || connectionStatus !== 'connected') return;
    // A hidden tab stops asking and catches up when it is shown again.
    const whileVisible = (load: () => void) => () => {
      if (!document.hidden) load();
    };
    const refreshAnalytics = whileVisible(() => void loadAnalytics(true));
    const refreshInFlight = whileVisible(() => void loadInFlight());
    const analyticsTimer = window.setInterval(
      refreshAnalytics,
      range === '24h' ? ANALYTICS_POLL_MS : ANALYTICS_LONG_RANGE_POLL_MS
    );
    const inFlightTimer = window.setInterval(refreshInFlight, INFLIGHT_POLL_MS);
    document.addEventListener('visibilitychange', refreshAnalytics);
    document.addEventListener('visibilitychange', refreshInFlight);
    return () => {
      window.clearInterval(analyticsTimer);
      window.clearInterval(inFlightTimer);
      document.removeEventListener('visibilitychange', refreshAnalytics);
      document.removeEventListener('visibilitychange', refreshInFlight);
    };
  }, [livePolling, connectionStatus, range, loadAnalytics, loadInFlight]);

  const handleToggleEmails = useCallback(() => {
    setShowEmails((prev) => {
      const next = !prev;
      optionalLocalStorage.setItem(QUOTA_SHOW_EMAILS_KEY, String(next));
      return next;
    });
  }, []);

  const handleTriggerBackfill = useCallback(async () => {
    setBackfilling(true);
    try {
      const res = await analyticsApi.triggerBackfill();
      showNotification(
        res.started ? t('analytics.backfill_started') : t('analytics.backfill_already_running'),
        'info'
      );
      window.setTimeout(() => {
        void loadAnalytics(true);
        setBackfilling(false);
      }, 3000);
    } catch (err: unknown) {
      showNotification(
        err instanceof Error ? err.message : t('common.unknown_error'),
        'error'
      );
      setBackfilling(false);
    }
  }, [loadAnalytics, showNotification, t]);

  const handleSaveCollectorUrl = () => {
    const trimmed = customUrlInput.trim();
    if (trimmed) {
      optionalLocalStorage.setItem(ANALYTICS_COLLECTOR_URL_KEY, trimmed);
    } else {
      optionalLocalStorage.removeItem(ANALYTICS_COLLECTOR_URL_KEY);
    }
    void loadAnalytics(false);
    void loadInFlight();
  };

  const updateSelection = (patch: Partial<BreakdownSelection>) =>
    setSelection((current) => ({ ...current, ...patch }));

  const hasDimensionFilter = Object.values(selection).some(Boolean);

  const providerOptions = useMemo(
    () => [
      { value: '', label: t('analytics.filter_all_providers') },
      ...(data?.filters.providers ?? []).map((p) => ({ value: p.key, label: p.label })),
    ],
    [data?.filters.providers, t]
  );

  const accountOptions = useMemo(
    () => [
      { value: '', label: t('analytics.filter_all_accounts') },
      ...(data?.filters.accounts ?? []).map((a) => ({ value: a.key, label: a.label })),
    ],
    [data?.filters.accounts, t]
  );

  const modelOptions = useMemo(
    () => [
      { value: '', label: t('analytics.filter_all_models') },
      ...(data?.filters.models ?? []).map((m) => ({ value: m.key, label: m.label })),
    ],
    [data?.filters.models, t]
  );

  const sourceOptions = useMemo(
    () => SOURCE_OPTIONS.map((value) => ({ value, label: t(`analytics.source_${value}`) })),
    [t]
  );

  const chartProviders = useMemo(
    () => (data?.byProvider ?? []).map((p) => p.key),
    [data?.byProvider]
  );

  const oldestInFlightSec = useMemo(() => {
    if (!inFlight?.oldestStartedAt || inFlight.inFlight <= 0) return 0;
    const started = Date.parse(inFlight.oldestStartedAt);
    if (!Number.isFinite(started)) return 0;
    return Math.max(0, Math.floor((nowMs - started) / 1000));
  }, [inFlight, nowMs]);

  const providersTotal = (data?.byProvider ?? []).reduce(
    (sum, row) => sum + getBreakdownValue(row, viewMode),
    0
  );

  return (
    <div className={styles.page} ref={revealRef}>
      <header className={headerStyles.header}>
        <div className={headerStyles.copy}>
          <h1 className={headerStyles.title} data-reveal>
            {t('analytics.title')}
          </h1>
          <p className={headerStyles.subtitle} data-reveal>
            {t('analytics.subtitle')}
          </p>
          <p className={headerStyles.meta} data-reveal>
            {error?.offline ? (
              <span className={headerStyles.metaAttention}>{t('analytics.status_offline')}</span>
            ) : (
              data && (
                <>
                  <span>
                    {t('analytics.meta_live', {
                      requests: data.meta.liveEvents.toLocaleString('en-US'),
                    })}
                  </span>
                  <span className={headerStyles.metaDot} aria-hidden="true">
                    ·
                  </span>
                  <span>
                    {t('analytics.meta_imported', {
                      requests: data.meta.backfillEvents.toLocaleString('en-US'),
                    })}
                  </span>
                  {data.meta.lastDrainAt && (
                    <>
                      <span className={headerStyles.metaDot} aria-hidden="true">
                        ·
                      </span>
                      <span className={headerStyles.metaLoaded}>
                        {t('analytics.meta_synced', {
                          ago: formatRelativeTime(data.meta.lastDrainAt, nowMs),
                        })}
                      </span>
                    </>
                  )}
                </>
              )
            )}
          </p>
        </div>

        <div className={`${headerStyles.actions} ${styles.headerActions}`} data-reveal>
          <button
            type="button"
            className={headerStyles.secondaryAction}
            onClick={() => setLivePolling((p) => !p)}
            aria-pressed={livePolling}
          >
            <span
              className={`${styles.liveDot} ${livePolling ? '' : styles.liveDotOff}`}
              aria-hidden="true"
            />
            {livePolling ? t('analytics.live_on') : t('analytics.live_paused')}
          </button>
          <button
            type="button"
            className={headerStyles.secondaryAction}
            onClick={handleToggleEmails}
            aria-pressed={!showEmails}
          >
            {showEmails
              ? t('quota_management.ledger_hide_emails')
              : t('quota_management.ledger_show_emails')}
          </button>
          <button
            type="button"
            className={headerStyles.secondaryAction}
            onClick={() => void handleTriggerBackfill()}
            disabled={backfilling || Boolean(error?.offline)}
          >
            {backfilling || data?.meta.backfillRunning
              ? t('analytics.backfill_running')
              : t('analytics.backfill_button')}
          </button>
          <button
            type="button"
            className={headerStyles.primaryAction}
            onClick={() => {
              void loadAnalytics(false);
              void loadInFlight();
            }}
            disabled={refreshing}
          >
            <IconRefreshCw size={14} className={refreshing ? headerStyles.spinning : undefined} />
            {t('common.refresh')}
          </button>
        </div>
      </header>

      <div className={styles.toolbar} data-reveal>
        <div className={styles.segmented} role="group" aria-label={t('analytics.range_aria')}>
          {RANGE_OPTIONS.map((r) => (
            <button
              key={r}
              type="button"
              className={`${styles.segBtn} ${range === r ? styles.segBtnActive : ''}`}
              aria-pressed={range === r}
              onClick={() => setRange(r)}
            >
              {t(`analytics.range_${r}`)}
            </button>
          ))}
        </div>

        <div className={styles.selectRow}>
          {hasDimensionFilter && (
            <button
              type="button"
              className={styles.clearFiltersBtn}
              onClick={() => setSelection(EMPTY_SELECTION)}
            >
              <IconX size={13} />
              <span>{t('analytics.clear_filters')}</span>
            </button>
          )}
          <div className={styles.filterSelect}>
            <Select
              value={selection.provider}
              options={providerOptions}
              onChange={(provider) => setSelection({ ...EMPTY_SELECTION, provider })}
              ariaLabel={t('analytics.col_provider')}
              size="sm"
            />
          </div>
          <div className={styles.filterSelect}>
            <Select
              value={selection.account}
              options={accountOptions}
              onChange={(account) => updateSelection({ account })}
              ariaLabel={t('analytics.col_account')}
              size="sm"
            />
          </div>
          <div className={styles.filterSelect}>
            <Select
              value={selection.model}
              options={modelOptions}
              onChange={(model) => updateSelection({ model })}
              ariaLabel={t('analytics.col_model')}
              size="sm"
            />
          </div>
          <div className={styles.filterSelect}>
            <Select
              value={source}
              options={sourceOptions}
              onChange={(value) => setSource(value as SourceFilter)}
              ariaLabel={t('analytics.source_aria')}
              size="sm"
            />
          </div>
        </div>
      </div>

      {/* Offline / Error Banner */}
      {error && (
        <div className={styles.offlineCard} role="alert">
          <div className={styles.offlineHeader}>
            <strong>
              {error.offline ? t('analytics.offline_title') : t('analytics.error_title')}
            </strong>
            <span>{error.message}</span>
          </div>
          {error.offline && (
            <div className={styles.offlineBody}>
              <p>{t('analytics.offline_desc', { url: collectorUrl })}</p>
              <div className={styles.offlineUrlRow}>
                <input
                  type="text"
                  className={styles.urlInput}
                  value={customUrlInput}
                  onChange={(e) => setCustomUrlInput(e.target.value)}
                  placeholder="http://127.0.0.1:8318"
                  aria-label={t('analytics.collector_url_label')}
                />
                <Button variant="secondary" size="sm" onClick={handleSaveCollectorUrl}>
                  {t('common.save')}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {inFlight && !error?.offline && (
        <div className={styles.liveStrip}>
          <span
            className={`${styles.liveDot} ${
              inFlight.inFlight > 0 ? styles.liveDotPulse : styles.liveDotOff
            }`}
            aria-hidden="true"
          />
          {inFlight.inFlight > 0 ? (
            <>
              <strong>{t('analytics.inflight_active', { count: inFlight.inFlight })}</strong>
              {Object.entries(inFlight.byProvider).map(([prov, count]) => (
                <span key={prov} className={styles.liveProvider}>
                  <span
                    className={styles.providerDot}
                    style={{ backgroundColor: getProviderColor(prov) }}
                  />
                  {formatProviderLabel(prov)} {count}
                </span>
              ))}
              {oldestInFlightSec > 0 && (
                <span className={styles.liveMuted}>
                  {t('analytics.inflight_oldest', { sec: oldestInFlightSec })}
                </span>
              )}
            </>
          ) : (
            <span className={styles.liveMuted}>{t('analytics.inflight_idle')}</span>
          )}
          {inFlight.recentActiveAccounts.length > 0 && (
            <div className={styles.recentAccounts}>
              <span className={styles.liveMuted}>{t('analytics.recent_activity_label')}</span>
              {inFlight.recentActiveAccounts.slice(0, 4).map((acc) => (
                <button
                  key={acc.accountKey}
                  type="button"
                  className={styles.recentAccountPill}
                  aria-pressed={selection.account === acc.accountKey}
                  onClick={() =>
                    updateSelection({
                      account: selection.account === acc.accountKey ? '' : acc.accountKey,
                    })
                  }
                >
                  <span
                    className={styles.providerDot}
                    style={{ backgroundColor: getProviderColor(acc.provider) }}
                  />
                  <span>{acc.accountLabel}</span>
                  <span className={styles.liveMuted}>{acc.model}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !data ? (
        <div className={styles.skeletonStack}>
          <Skeleton height={430} rounded={14} />
          <Skeleton height={104} rounded={14} />
          <Skeleton height={300} rounded={14} />
        </div>
      ) : data ? (
        <>
          <section className={styles.chartCard}>
            <MetricTabs
              summary={data.summary}
              previous={data.previous}
              range={range}
              mode={viewMode}
              onModeChange={setViewMode}
            />
            <div className={styles.chartBody}>
              <div className={styles.legend}>
                {data.byProvider.map((p) => {
                  const active = selection.provider === p.key;
                  const value = getBreakdownValue(p, viewMode);
                  return (
                    <button
                      key={p.key}
                      type="button"
                      className={`${styles.legendItem} ${active ? styles.legendItemActive : ''}`}
                      aria-pressed={active}
                      onClick={() =>
                        setSelection({ ...EMPTY_SELECTION, provider: active ? '' : p.key })
                      }
                    >
                      <span
                        className={styles.providerDot}
                        style={{ backgroundColor: getProviderColor(p.key) }}
                      />
                      <span>{p.label}</span>
                      <strong>{formatMetricValue(value, viewMode)}</strong>
                      {data.byProvider.length > 1 && providersTotal > 0 && (
                        <span className={styles.liveMuted}>
                          {formatPercent(value / providersTotal, 0)}
                        </span>
                      )}
                    </button>
                  );
                })}
                {viewMode === 'health' && data.summary.failedRequests > 0 && (
                  <span className={styles.legendNote}>
                    <span className={`${styles.providerDot} ${styles.failedDot}`} />
                    {t('analytics.chart_failed')}
                  </span>
                )}
              </div>
              <AnalyticsChart
                series={data.series}
                mode={viewMode}
                providers={chartProviders}
                bucketUnit={data.meta.bucketUnit}
              />
            </div>
          </section>

          <StatTiles data={data} range={range} nowMs={nowMs} />

          <div className={styles.patterns}>
            <CostTypeCard costByType={data.summary.costByType} />
            {/* One day has no weekly pattern; the chart already shows its hours. */}
            {range !== '24h' && <ActivityCard activity={data.activity} mode={viewMode} />}
          </div>

          <AnalyticsBreakdownTable
            data={data}
            activeTab={breakdownTab}
            onTabChange={setBreakdownTab}
            viewMode={viewMode}
            showEmails={showEmails}
            selection={selection}
            onSelect={updateSelection}
            nowMs={nowMs}
          />
        </>
      ) : null}
    </div>
  );
}
