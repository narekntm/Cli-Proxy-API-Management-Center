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
import {
  buildCostTypeSegments,
  formatDurationMs,
  formatPercent,
  formatProviderLabel,
  formatRelativeTime,
  formatTokensCompact,
  formatUsd,
  formatUsdCompact,
  getProviderColor,
} from './analyticsModel';
import { AnalyticsChart } from './components/AnalyticsChart';
import {
  AnalyticsBreakdownTable,
  type BreakdownTab,
} from './components/AnalyticsBreakdownTable';
import styles from './AnalyticsPage.module.scss';

const RANGE_OPTIONS: AnalyticsRange[] = ['24h', '7d', '30d', '90d', 'all'];
const VIEW_MODES: AnalyticsViewMode[] = ['cost', 'tokens', 'cache', 'health'];
const SOURCE_OPTIONS: SourceFilter[] = ['all', 'live', 'backfill'];
const ANALYTICS_POLL_MS = 10_000;
const INFLIGHT_POLL_MS = 3_000;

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
  const [selectedProvider, setSelectedProvider] = useState('');
  const [selectedAccount, setSelectedAccount] = useState('');
  const [selectedModel, setSelectedModel] = useState('');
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
          provider: selectedProvider || undefined,
          account: selectedAccount || undefined,
          model: selectedModel || undefined,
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
    [connectionStatus, range, source, selectedProvider, selectedAccount, selectedModel, t]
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
    const analyticsTimer = window.setInterval(() => {
      void loadAnalytics(true);
    }, ANALYTICS_POLL_MS);
    const inFlightTimer = window.setInterval(() => {
      void loadInFlight();
    }, INFLIGHT_POLL_MS);
    return () => {
      window.clearInterval(analyticsTimer);
      window.clearInterval(inFlightTimer);
    };
  }, [livePolling, connectionStatus, loadAnalytics, loadInFlight]);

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

  const handleClearFilters = () => {
    setSelectedProvider('');
    setSelectedAccount('');
    setSelectedModel('');
  };

  const hasDimensionFilter = Boolean(selectedProvider || selectedAccount || selectedModel);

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

  const chartProviders = useMemo(
    () => (data?.byProvider ?? []).map((p) => p.key),
    [data?.byProvider]
  );

  const costSegments = useMemo(
    () => (data ? buildCostTypeSegments(data.summary.costByType) : []),
    [data]
  );

  const heroMetric = useMemo(() => {
    if (!data) {
      return { label: '', value: '—', sub: '' };
    }
    const s = data.summary;
    const rangeTag = t(`analytics.range_${range}`);
    if (viewMode === 'cost') {
      return {
        label: t('analytics.hero_cost_label', { range: rangeTag }),
        value: formatUsd(s.costTotal),
        sub: t('analytics.hero_cost_sub', {
          saved: formatUsdCompact(s.costCacheSavings),
          hit: formatPercent(s.cacheHitRate),
          requests: s.requests.toLocaleString('en-US'),
        }),
      };
    }
    if (viewMode === 'tokens') {
      return {
        label: t('analytics.hero_tokens_label', { range: rangeTag }),
        value: formatTokensCompact(s.totalTokens),
        sub: t('analytics.hero_tokens_sub', {
          input: formatTokensCompact(s.inputUncached),
          cached: formatTokensCompact(s.cacheRead),
          output: formatTokensCompact(s.outputNonReasoning + s.reasoningTokens),
        }),
      };
    }
    if (viewMode === 'cache') {
      return {
        label: t('analytics.hero_cache_label', { range: rangeTag }),
        value: formatUsd(s.costCacheSavings),
        sub: t('analytics.hero_cache_sub', {
          hit: formatPercent(s.cacheHitRate),
          read: formatTokensCompact(s.cacheRead),
          write: formatTokensCompact(s.cacheWrite),
        }),
      };
    }
    const okRate = 1 - s.errorRate;
    return {
      label: t('analytics.hero_health_label', { range: rangeTag }),
      value: formatPercent(okRate),
      sub: t('analytics.hero_health_sub', {
        requests: s.requests.toLocaleString('en-US'),
        failed: s.failedRequests.toLocaleString('en-US'),
        ttft: formatDurationMs(s.p50TtftMs),
      }),
    };
  }, [data, range, t, viewMode]);

  const oldestInFlightSec = useMemo(() => {
    if (!inFlight?.oldestStartedAt || inFlight.inFlight <= 0) return 0;
    const started = Date.parse(inFlight.oldestStartedAt);
    if (!Number.isFinite(started)) return 0;
    return Math.max(0, Math.floor((nowMs - started) / 1000));
  }, [inFlight, nowMs]);

  return (
    <div className={styles.page} ref={revealRef}>
      {/* Page Header */}
      <header className={styles.header} data-reveal>
        <div className={styles.headerLeft}>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>{t('analytics.title')}</h1>
            {error?.offline ? (
              <span className={`${styles.livePill} ${styles.livePillOffline}`}>
                <span className={styles.liveDotOffline} />
                {t('analytics.status_offline')}
              </span>
            ) : (
              <span
                className={`${styles.livePill} ${
                  (inFlight?.inFlight ?? 0) > 0 ? styles.livePillActive : ''
                }`}
              >
                <span
                  className={`${styles.liveDot} ${
                    (inFlight?.inFlight ?? 0) > 0 ? styles.liveDotPulse : ''
                  }`}
                />
                {(inFlight?.inFlight ?? 0) > 0
                  ? t('analytics.status_in_flight', { count: inFlight!.inFlight })
                  : t('analytics.status_live_idle')}
              </span>
            )}
          </div>
          <p className={styles.subtitle}>
            {t('analytics.subtitle')}
            {data?.meta && (
              <span className={styles.metaNote}>
                {' · '}
                {t('analytics.meta_counts', {
                  live: data.meta.liveEvents.toLocaleString('en-US'),
                  backfill: data.meta.backfillEvents.toLocaleString('en-US'),
                })}
                {data.meta.lastDrainAt &&
                  ` · ${t('analytics.meta_synced', {
                    ago: formatRelativeTime(data.meta.lastDrainAt, nowMs),
                  })}`}
              </span>
            )}
          </p>
        </div>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={`${styles.actionBtn} ${livePolling ? styles.actionBtnActive : ''}`}
            onClick={() => setLivePolling((p) => !p)}
            aria-pressed={livePolling}
          >
            <span
              className={livePolling ? styles.actionDotOn : styles.actionDotOff}
              aria-hidden="true"
            />
            <span>{livePolling ? t('analytics.live_on') : t('analytics.live_paused')}</span>
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={handleToggleEmails}
            aria-pressed={!showEmails}
          >
            <span>
              {showEmails
                ? t('quota_management.ledger_hide_emails')
                : t('quota_management.ledger_show_emails')}
            </span>
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={() => void handleTriggerBackfill()}
            disabled={backfilling || Boolean(error?.offline)}
          >
            <span>
              {backfilling || data?.meta.backfillRunning
                ? t('analytics.backfill_running')
                : t('analytics.backfill_button')}
            </span>
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={() => {
              void loadAnalytics(false);
              void loadInFlight();
            }}
            disabled={refreshing}
          >
            <IconRefreshCw size={14} className={refreshing ? styles.spin : undefined} />
            <span>{t('common.refresh')}</span>
          </button>
        </div>
      </header>

      {/* Unified Controls & Filters Bar */}
      <div className={styles.toolbar} data-reveal>
        <div className={styles.segmentedRow}>
          <div className={styles.segmented} role="group" aria-label={t('analytics.range_aria')}>
            {RANGE_OPTIONS.map((r) => (
              <button
                key={r}
                type="button"
                className={`${styles.segBtn} ${range === r ? styles.segBtnActive : ''}`}
                onClick={() => setRange(r)}
              >
                {t(`analytics.range_${r}`)}
              </button>
            ))}
          </div>

          <div className={styles.segmented} role="group" aria-label={t('analytics.mode_aria')}>
            {VIEW_MODES.map((m) => (
              <button
                key={m}
                type="button"
                className={`${styles.segBtn} ${viewMode === m ? styles.segBtnActive : ''}`}
                onClick={() => setViewMode(m)}
              >
                {t(`analytics.mode_${m}`)}
              </button>
            ))}
          </div>

          <div className={styles.segmented} role="group" aria-label={t('analytics.source_aria')}>
            {SOURCE_OPTIONS.map((s) => (
              <button
                key={s}
                type="button"
                className={`${styles.segBtn} ${source === s ? styles.segBtnActive : ''}`}
                onClick={() => setSource(s)}
              >
                {t(`analytics.source_${s}`)}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.selectRow}>
          <div className={styles.filterSelect}>
            <Select
              value={selectedProvider}
              options={providerOptions}
              onChange={(val) => {
                setSelectedProvider(val);
                setSelectedAccount('');
                setSelectedModel('');
              }}
              ariaLabel={t('analytics.col_provider')}
              size="sm"
            />
          </div>
          <div className={styles.filterSelect}>
            <Select
              value={selectedAccount}
              options={accountOptions}
              onChange={setSelectedAccount}
              ariaLabel={t('analytics.col_account')}
              size="sm"
            />
          </div>
          <div className={styles.filterSelect}>
            <Select
              value={selectedModel}
              options={modelOptions}
              onChange={setSelectedModel}
              ariaLabel={t('analytics.col_model')}
              size="sm"
            />
          </div>
          {hasDimensionFilter && (
            <button
              type="button"
              className={styles.clearFiltersBtn}
              onClick={handleClearFilters}
            >
              <IconX size={13} />
              <span>{t('analytics.clear_filters')}</span>
            </button>
          )}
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

      {/* Live In-Flight Activity Strip */}
      {inFlight &&
        (inFlight.inFlight > 0 || inFlight.recentActiveAccounts.length > 0) &&
        !error?.offline && (
          <div className={styles.liveStrip}>
            <div className={styles.liveStripLeft}>
              <span
                className={`${styles.liveDot} ${
                  inFlight.inFlight > 0 ? styles.liveDotPulse : ''
                }`}
              />
              {inFlight.inFlight > 0 ? (
                <>
                  <strong>
                    {t('analytics.inflight_active', { count: inFlight.inFlight })}
                  </strong>
                  {Object.entries(inFlight.byProvider).map(([prov, count]) => (
                    <span key={prov} className={styles.liveProviderTag}>
                      <span
                        className={styles.providerDot}
                        style={{ backgroundColor: getProviderColor(prov) }}
                      />
                      {formatProviderLabel(prov)}: {count}
                    </span>
                  ))}
                  {oldestInFlightSec > 0 && (
                    <span className={styles.liveElapsed}>
                      {t('analytics.inflight_oldest', { sec: oldestInFlightSec })}
                    </span>
                  )}
                </>
              ) : (
                <span className={styles.liveIdleText}>{t('analytics.recent_activity_label')}</span>
              )}
            </div>
            {inFlight.recentActiveAccounts.length > 0 && (
              <div className={styles.recentAccountsPills}>
                {inFlight.recentActiveAccounts.slice(0, 5).map((acc) => (
                  <button
                    key={acc.accountKey}
                    type="button"
                    className={styles.recentAccountPill}
                    onClick={() =>
                      setSelectedAccount(
                        selectedAccount === acc.accountKey ? '' : acc.accountKey
                      )
                    }
                  >
                    <span
                      className={styles.providerDot}
                      style={{ backgroundColor: getProviderColor(acc.provider) }}
                    />
                    <span>{acc.accountLabel}</span>
                    <span className={styles.recentAccountModel}>{acc.model}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

      {/* Loading Skeleton */}
      {loading && !data ? (
        <div className={styles.skeletonStack}>
          <Skeleton height={310} rounded={14} />
          <div className={styles.kpiGrid}>
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} height={92} rounded={12} />
            ))}
          </div>
          <Skeleton height={320} rounded={14} />
        </div>
      ) : data ? (
        <>
          {/* Hero Card + Multi-Provider Smooth Chart */}
          <section className={styles.heroCard}>
            <div className={styles.heroTop}>
              <div className={styles.heroHeadline}>
                <div className={styles.heroLabel}>{heroMetric.label}</div>
                <div className={styles.heroValue}>{heroMetric.value}</div>
                <div className={styles.heroSub}>{heroMetric.sub}</div>
              </div>

              {data.byProvider.length > 0 && (
                <div className={styles.providerLegend}>
                  {data.byProvider.map((p) => {
                    const active = selectedProvider === p.key;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        className={`${styles.providerPill} ${
                          active ? styles.providerPillActive : ''
                        }`}
                        onClick={() => setSelectedProvider(active ? '' : p.key)}
                      >
                        <span
                          className={styles.providerDot}
                          style={{ backgroundColor: getProviderColor(p.key) }}
                        />
                        <span className={styles.providerName}>{p.label}</span>
                        <strong>
                          {viewMode === 'tokens'
                            ? formatTokensCompact(p.totalTokens)
                            : viewMode === 'health'
                              ? p.requests.toLocaleString('en-US')
                              : formatUsd(p.costTotal)}
                        </strong>
                        <span className={styles.providerShare}>
                          {formatPercent(
                            viewMode === 'tokens' ? p.shareOfTokens : p.shareOfCost,
                            0
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <AnalyticsChart
              series={data.series}
              mode={viewMode}
              providers={chartProviders}
              bucketUnit={data.meta.bucketUnit}
            />
          </section>

          {/* 5 Non-Redundant KPI Summary Tiles */}
          <section className={styles.kpiGrid} aria-label={t('analytics.kpis_aria')}>
            <div className={styles.kpiCard}>
              <div className={styles.kpiLabel}>{t('analytics.kpi_total_tokens')}</div>
              <div className={styles.kpiValue}>
                {formatTokensCompact(data.summary.totalTokens)}
              </div>
              <div className={styles.kpiSub}>
                in {formatTokensCompact(data.summary.inputUncached)} · out{' '}
                {formatTokensCompact(
                  data.summary.outputNonReasoning + data.summary.reasoningTokens
                )}
              </div>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiLabel}>{t('analytics.kpi_cached_input')}</div>
              <div className={styles.kpiValue}>
                {formatTokensCompact(data.summary.cacheRead)}
              </div>
              <div className={styles.kpiSub}>
                {formatPercent(data.summary.cacheHitRate)} hit · write{' '}
                {formatTokensCompact(data.summary.cacheWrite)}
              </div>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiLabel}>{t('analytics.kpi_cache_savings')}</div>
              <div className={styles.kpiValueGood}>
                {formatUsd(data.summary.costCacheSavings)}
              </div>
              <div className={styles.kpiSub}>
                {data.summary.activeDays > 0
                  ? `${formatUsd(data.summary.costTotal / data.summary.activeDays)} / day avg spend`
                  : t('analytics.kpi_cache_savings_sub')}
              </div>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiLabel}>{t('analytics.kpi_requests_health')}</div>
              <div className={styles.kpiValue}>
                {data.summary.requests.toLocaleString('en-US')}
              </div>
              <div
                className={
                  data.summary.failedRequests > 0 ? styles.kpiSubWarn : styles.kpiSub
                }
              >
                {data.summary.failedRequests > 0
                  ? `${data.summary.failedRequests} err (${formatPercent(data.summary.errorRate)})`
                  : t('analytics.kpi_no_errors')}
                {' · '}
                {t('analytics.kpi_entities', {
                  accounts: data.summary.activeAccounts,
                  models: data.summary.activeModels,
                })}
              </div>
            </div>

            <div className={styles.kpiCard}>
              <div className={styles.kpiLabel}>{t('analytics.kpi_latency')}</div>
              <div className={styles.kpiValue}>
                {formatDurationMs(data.summary.p50TtftMs)}
              </div>
              <div className={styles.kpiSub}>
                {data.summary.p50LatencyMs > 0
                  ? `p50 ${formatDurationMs(data.summary.p50LatencyMs)} · p95 ${formatDurationMs(data.summary.p95LatencyMs)}`
                  : t('analytics.kpi_live_only')}
              </div>
            </div>
          </section>

          {/* Cost by Type Segmented Bar */}
          <section className={styles.costTypeCard}>
            <div className={styles.costTypeHeader}>
              <span className={styles.costTypeTitle}>{t('analytics.cost_by_type')}</span>
              <span className={styles.costTypeTotal}>
                {formatUsd(data.summary.costTotal)}
                {data.summary.costCacheSavings > 0 && (
                  <span className={styles.costTypeSavings}>
                    {' · '}
                    {t('analytics.cache_saved_badge', {
                      amount: formatUsd(data.summary.costCacheSavings),
                    })}
                  </span>
                )}
              </span>
            </div>

            <div className={styles.costBarTrack} aria-hidden="true">
              {costSegments.map((seg) =>
                seg.share > 0 ? (
                  <span
                    key={seg.key}
                    className={styles.costBarSegment}
                    style={{
                      width: `${Math.max(1.2, seg.share * 100)}%`,
                      backgroundColor: seg.color,
                    }}
                    title={`${t(seg.labelKey)}: ${formatUsd(seg.amount)} (${formatPercent(seg.share)})`}
                  />
                ) : null
              )}
            </div>

            <div className={styles.costLegend}>
              {costSegments.map((seg) => (
                <div key={seg.key} className={styles.costLegendItem}>
                  <span
                    className={styles.providerDot}
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className={styles.costLegendLabel}>{t(seg.labelKey)}</span>
                  <strong className={styles.costLegendAmount}>{formatUsd(seg.amount)}</strong>
                  <span className={styles.costLegendShare}>{formatPercent(seg.share)}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Breakdown Tabs: Accounts / Models / Providers / Recent Requests */}
          <AnalyticsBreakdownTable
            activeTab={breakdownTab}
            onTabChange={setBreakdownTab}
            byAccount={data.byAccount}
            byModel={data.byModel}
            byProvider={data.byProvider}
            recentEvents={data.recentEvents}
            viewMode={viewMode}
            showEmails={showEmails}
            selectedProvider={selectedProvider}
            selectedAccount={selectedAccount}
            selectedModel={selectedModel}
            onSelectProvider={setSelectedProvider}
            onSelectAccount={setSelectedAccount}
            onSelectModel={setSelectedModel}
            nowMs={nowMs}
          />
        </>
      ) : null}
    </div>
  );
}
