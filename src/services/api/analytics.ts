import { useAuthStore } from '@/stores/useAuthStore';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';

export type AnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'all';
export type SourceFilter = 'all' | 'live' | 'backfill';
export type AnalyticsViewMode = 'cost' | 'tokens' | 'cache' | 'health';

export interface CostByTypeSummary {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
}

export interface AnalyticsSummary {
  costTotal: number;
  costCacheSavings: number;
  totalTokens: number;
  inputUncached: number;
  cacheRead: number;
  cacheWrite: number;
  outputNonReasoning: number;
  reasoningTokens: number;
  cacheHitRate: number;
  requests: number;
  failedRequests: number;
  errorRate: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgTtftMs: number;
  p50TtftMs: number;
  p95TtftMs: number;
  /** Output speed after the first token, over successful requests with timing data. */
  outputTokensPerSecond: number;
  sessions: number;
  /** First event in the selection; averages must not count days before recording began. */
  firstEventMs: number | null;
  activeDays: number;
  activeAccounts: number;
  activeModels: number;
  costByType: CostByTypeSummary;
}

/** Totals of the equally long period right before the selected range. */
export interface PreviousPeriod {
  costTotal: number;
  costCacheSavings: number;
  totalTokens: number;
  requests: number;
  errorRate: number;
}

/** Usage summed over one local weekday (0 = Sunday) and hour. */
export interface ActivityCell {
  weekday: number;
  hour: number;
  cost: number;
  tokens: number;
  requests: number;
  cacheSavings: number;
}

export interface ErrorCount {
  statusCode: number;
  count: number;
}

export interface SeriesProviderPoint {
  cost: number;
  tokens: number;
  requests: number;
  cacheRead: number;
  cacheWrite: number;
  cacheSavings: number;
}

export interface AnalyticsSeriesPoint {
  bucket: string;
  label: string;
  cost: number;
  tokens: number;
  requests: number;
  failedRequests: number;
  cacheRead: number;
  cacheWrite: number;
  cacheSavings: number;
  byProvider: Record<string, SeriesProviderPoint>;
}

export interface BreakdownRow {
  key: string;
  label: string;
  provider?: string;
  email?: string;
  plan?: string;
  requests: number;
  failedRequests: number;
  errorRate: number;
  totalTokens: number;
  inputUncached: number;
  cacheRead: number;
  cacheWrite: number;
  outputNonReasoning: number;
  reasoningTokens: number;
  cacheHitRate: number;
  costTotal: number;
  costCacheSavings: number;
  avgLatencyMs: number;
  avgTtftMs: number;
  outputTokensPerSecond: number;
  shareOfCost: number;
  shareOfTokens: number;
}

export interface RecentEventItem {
  id: string;
  sourceKind: 'live' | 'backfill';
  tsMs: number;
  provider: string;
  accountKey: string;
  accountLabel: string;
  accountEmail: string;
  model: string;
  reasoningEffort: string;
  clientName: string;
  inputUncached: number;
  cacheRead: number;
  cacheWrite: number;
  outputNonReasoning: number;
  reasoningTokens: number;
  totalTokens: number;
  costTotal: number;
  costCacheSavings: number;
  latencyMs: number;
  ttftMs: number;
  failed: boolean;
  statusCode: number;
}

export interface AnalyticsFilterOptions {
  providers: Array<{ key: string; label: string }>;
  accounts: Array<{ key: string; label: string; provider: string; email: string }>;
  models: Array<{ key: string; label: string; provider: string }>;
}

export interface AnalyticsMeta {
  range: AnalyticsRange;
  source: SourceFilter;
  bucketUnit: 'hour' | 'day';
  dbTotalEvents: number;
  liveEvents: number;
  backfillEvents: number;
  lastDrainAt: number | null;
  lastBackfillAt: number | null;
  collectorStartedAt: number;
  pricingModelsCount: number;
  queuePollIntervalMs: number;
  backfillRunning: boolean;
}

export interface AnalyticsResponse {
  summary: AnalyticsSummary;
  /** Null when there is no complete earlier period to compare with. */
  previous: PreviousPeriod | null;
  series: AnalyticsSeriesPoint[];
  activity: ActivityCell[];
  errors: ErrorCount[];
  byProvider: BreakdownRow[];
  byAccount: BreakdownRow[];
  byModel: BreakdownRow[];
  byClient: BreakdownRow[];
  byEffort: BreakdownRow[];
  recentEvents: RecentEventItem[];
  filters: AnalyticsFilterOptions;
  meta: AnalyticsMeta;
}

export interface InFlightResponse {
  inFlight: number;
  oldestStartedAt: string | null;
  byProvider: Record<string, number>;
  recentActiveAccounts: Array<{
    accountKey: string;
    accountLabel: string;
    provider: string;
    model: string;
    lastSeenMs: number;
  }>;
  proxyReachable: boolean;
  checkedAtMs: number;
}

export interface AnalyticsQuery {
  range: AnalyticsRange;
  source: SourceFilter;
  provider?: string;
  account?: string;
  model?: string;
}

export type BalancerBand =
  | 'expiring_soon'
  | 'active'
  | 'low_5h'
  | 'fallback'
  | 'cooldown_5h'
  | 'weekly_done'
  | 'unknown'
  | 'disabled';

export interface BalancerModelCooldown {
  model: string;
  remainingSeconds: number;
  reason: string;
}

export interface BalancerConfig {
  enabled: boolean;
  personalPlusFallback: boolean;
  claudeProFallback?: boolean;
  claudeUltraStandby?: boolean;
  maxWeightRatio: number;
  minPatchIntervalSeconds: number;
}

/** Weekly capacity the collector learned from recorded usage. */
export interface BalancerSeatCapacity {
  /** API-equivalent value of a full week at the normal metering rate. */
  usd: number;
  tokens: number;
  /** Size relative to the other seats of the same provider. */
  weight: number;
  windows: number;
  basis: 'measured' | 'same_plan' | 'plan_ratio';
}

export interface UsageTotals {
  /** API-equivalent cost. */
  usd: number;
  tokens: number;
  requests: number;
}

/** Estimated usage of a seat that did not come through the proxy, up to its last reading. */
export interface OutsideUsage {
  last30m: { usd: number; tokens: number };
  last3h: { usd: number; tokens: number };
  last24h: { usd: number; tokens: number };
  /** The same days as in `SeatUsage`. */
  days?: Array<{ day: string; usd: number }>;
}

/** What one seat has delivered recently. */
export interface SeatUsage {
  /** Since the current weekly window opened; null while its reset time is unknown. */
  window: UsageTotals | null;
  /** Missing on collectors that predate the forecast. */
  last30m?: UsageTotals;
  last3h?: UsageTotals;
  last24h: UsageTotals;
  last7d: UsageTotals;
  /** Missing on older collectors; null until the limit is measured. */
  outside?: OutsideUsage | null;
  /** The latest local days, oldest first, including days without usage. */
  days: Array<{ day: string; usd: number; tokens: number }>;
}

export interface LimitPoint {
  atMs: number;
  /** Percent of the limit left. */
  remaining: number;
  /** Percent used outside the proxy since the last reset; missing until the limit is measured. */
  outside?: number;
}

/** The current window of one limit, from its start until now. */
export interface SeatLimit {
  startMs: number;
  resetMs: number;
  history: LimitPoint[];
}

export interface SeatLimits {
  weekly: SeatLimit | null;
  fiveHour: SeatLimit | null;
  /** API-equivalent value of a full 5-hour limit at the normal rate; null until measured. */
  fiveHourCapacity: { usd: number; tokens: number } | null;
}

export interface BalancerAccountStatus {
  name: string;
  id: string;
  authIndex: string;
  provider: string;
  displayLabel: string;
  email: string;
  plan: string;
  isFallback: boolean;
  disabled: boolean;
  managed: boolean;
  band: BalancerBand;
  tier: 0 | 1 | 2 | 3;
  score: number;
  recoveryScore?: number;
  expiringSoon: boolean;
  modelCooldowns?: BalancerModelCooldown[];
  weeklyRemaining: number | null;
  weeklyResetAtMs: number | null;
  fiveHourRemaining: number | null;
  fiveHourResetAtMs: number | null;
  quotaObservedAtMs: number | null;
  quotaSource: 'passive_header' | 'credential_signal' | 'api_poll' | 'projected' | 'none';
  /** Missing on collectors that predate capacity learning. */
  capacity?: BalancerSeatCapacity | null;
  /** How much usage one unit of quota buys right now (2 while a promotion counts usage half). */
  usageMultiplier?: number;
  /** When that promotion ends; null at the normal rate. */
  usageMultiplierEndsAtMs?: number | null;
  /** Present on `GET /api/balancer` only. */
  usage?: SeatUsage;
  /** Present on `GET /api/balancer` only; missing on collectors that predate the forecast. */
  limits?: SeatLimits;
  currentPriority: number;
  currentWeight: number | null;
  targetPriority: number;
  targetWeight: number;
  effectiveSharePercent: number;
  pendingChange: boolean;
  reason: string;
  lastPatchedAtMs: number | null;
}

export interface BalancerActionRecord {
  tsMs: number;
  name: string;
  displayLabel: string;
  provider: string;
  prevPriority: number;
  prevWeight: number | null;
  nextPriority: number;
  nextWeight: number;
  reason: string;
}

export interface BalancerStatusResponse {
  config: BalancerConfig;
  routingStrategy: string;
  sessionAffinity: boolean;
  lastReconcileAt: number | null;
  lastQuotaRefreshAt: number | null;
  reconcileInFlight: boolean;
  accounts: BalancerAccountStatus[];
  recentActions: BalancerActionRecord[];
}

export interface BalancerSyncResponse extends BalancerStatusResponse {
  appliedCount: number;
  polledCount: number;
}

export const ANALYTICS_COLLECTOR_URL_KEY = 'cpa.analytics.collectorUrl';

export function resolveCollectorBaseUrl(apiBase: string, overrideUrl?: string | null): string {
  const custom = (
    overrideUrl ??
    optionalLocalStorage.getItem(ANALYTICS_COLLECTOR_URL_KEY) ??
    ''
  ).trim();
  if (custom) {
    return custom.replace(/\/+$/, '');
  }
  if (apiBase) {
    try {
      const parsed = new URL(apiBase);
      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
        return `${parsed.protocol}//${parsed.hostname}:8318`;
      }
    } catch {
      // fall through
    }
  }
  return 'http://127.0.0.1:8318';
}

export class AnalyticsApiError extends Error {
  readonly status?: number;
  readonly offline: boolean;

  constructor(message: string, options?: { status?: number; offline?: boolean }) {
    super(message);
    this.name = 'AnalyticsApiError';
    this.status = options?.status;
    this.offline = Boolean(options?.offline);
  }
}

async function collectorRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const { apiBase, managementKey } = useAuthStore.getState();
  const base = resolveCollectorBaseUrl(apiBase);
  const url = `${base}${path}`;

  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${managementKey}`,
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    throw new AnalyticsApiError(
      err instanceof Error ? err.message : 'Unable to reach Usage Collector on port 8318',
      { offline: true }
    );
  }

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) msg = body.error;
    } catch {
      // ignore parse failure
    }
    throw new AnalyticsApiError(msg, { status: res.status, offline: false });
  }

  return (await res.json()) as T;
}

export const analyticsApi = {
  getAnalytics(query: AnalyticsQuery, signal?: AbortSignal): Promise<AnalyticsResponse> {
    const params = new URLSearchParams();
    params.set('range', query.range);
    params.set('source', query.source);
    if (query.provider) params.set('provider', query.provider);
    if (query.account) params.set('account', query.account);
    if (query.model) params.set('model', query.model);
    return collectorRequest<AnalyticsResponse>(`/api/analytics?${params.toString()}`, {
      method: 'GET',
      signal,
    });
  },

  getInFlight(signal?: AbortSignal): Promise<InFlightResponse> {
    return collectorRequest<InFlightResponse>('/api/in-flight', {
      method: 'GET',
      signal,
    });
  },

  triggerBackfill(): Promise<{ started: boolean; running: boolean }> {
    return collectorRequest<{ started: boolean; running: boolean }>('/api/backfill', {
      method: 'POST',
    });
  },

  getBalancerStatus(signal?: AbortSignal): Promise<BalancerStatusResponse> {
    return collectorRequest<BalancerStatusResponse>('/api/balancer', {
      method: 'GET',
      signal,
    });
  },

  updateBalancerConfig(patch: Partial<BalancerConfig>): Promise<BalancerStatusResponse> {
    return collectorRequest<BalancerStatusResponse>('/api/balancer/config', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  syncBalancerNow(): Promise<BalancerSyncResponse> {
    return collectorRequest<BalancerSyncResponse>('/api/balancer/sync', {
      method: 'POST',
    });
  },
};
