/**
 * Claude quota data: plan windows, extra usage, and independent dollar balances.
 * React-free and SCSS-free so fixture tests can consume the data layer directly.
 */

import type { TFunction } from 'i18next';
import type {
  AuthFileItem,
  ClaudeDollarWindow,
  ClaudeExtraUsage,
  ClaudeProfileResponse,
  ClaudeQuotaState,
  ClaudeQuotaWindow,
  ClaudeUsageWindow,
  ClaudeUsagePayload,
} from '@/types';
import { apiCallApi, getApiCallErrorMessage } from '@/services/api';
import { normalizeClaudeUsageSnapshot } from '@/services/api/claudeUsage';
import {
  CLAUDE_PROFILE_URL,
  CLAUDE_USAGE_URL,
  CLAUDE_REQUEST_HEADERS,
  CLAUDE_USAGE_WINDOW_KEYS,
  claudePeriodHours,
  normalizeNumberValue,
  normalizeStringValue,
  parseClaudeUsagePayload,
  formatQuotaResetTime,
  resolveResetMs,
  createStatusError,
  isClaudeFile,
  isDisabledAuthFile,
} from '@/utils/quota';
import { normalizeAuthIndex } from '@/utils/authIndex';
import type { QuotaProviderData } from '../types';

export type ClaudeQuotaData = {
  windows: ClaudeQuotaWindow[];
  extraUsage?: ClaudeExtraUsage | null;
  planType?: string | null;
  dollarWindows: ClaudeDollarWindow[];
  observedAt: string;
};

export const hasClaudeUsageData = (quota?: ClaudeQuotaState): boolean =>
  Boolean(
    quota?.observedAt || quota?.windows?.length || quota?.extraUsage || quota?.dollarWindows?.length
  );

const findFableUsageLimit = (payload: ClaudeUsagePayload) => {
  if (!Array.isArray(payload.limits)) return null;

  const candidates = payload.limits.filter((limit) => {
    const kind = (normalizeStringValue(limit?.kind) ?? '').trim().toLowerCase();
    const modelName = (normalizeStringValue(limit?.scope?.model?.display_name) ?? '')
      .trim()
      .toLowerCase();
    const isFable = modelName === 'fable' || modelName === 'fable 5';
    return kind === 'weekly_scoped' && isFable && normalizeNumberValue(limit?.percent) !== null;
  });

  return candidates.find((limit) => limit.is_active === true) ?? candidates[0] ?? null;
};

const isDollarDenominatedWindow = (window: ClaudeUsageWindow) =>
  normalizeNumberValue(window.limit_dollars) !== null ||
  normalizeNumberValue(window.used_dollars) !== null ||
  normalizeNumberValue(window.remaining_dollars) !== null;

export const buildClaudeQuotaWindows = (
  payload: ClaudeUsagePayload,
  t: TFunction
): ClaudeQuotaWindow[] => {
  const windows: ClaudeQuotaWindow[] = [];
  const fableLimit = findFableUsageLimit(payload);

  for (const { key, id, labelKey } of CLAUDE_USAGE_WINDOW_KEYS) {
    const window = payload[key as keyof ClaudeUsagePayload];
    if (!window || typeof window !== 'object' || !('utilization' in window)) continue;
    const typedWindow = window as ClaudeUsageWindow;
    const isCreditPool = key === 'iguana_necktie' && isDollarDenominatedWindow(typedWindow);
    if (key === 'iguana_necktie' && fableLimit && !isCreditPool) continue;
    if (isCreditPool) {
      windows.push({
        id: 'cloud-session-credits',
        label: t('claude_quota.cloud_session_credits'),
        labelKey: 'claude_quota.cloud_session_credits',
        usedPercent: normalizeNumberValue(typedWindow.utilization),
        resetLabel: formatQuotaResetTime(typedWindow.resets_at ?? undefined),
        resetAtMs: resolveResetMs([typedWindow.resets_at]),
        periodHours: null,
      });
      continue;
    }
    const usedPercent = normalizeNumberValue(typedWindow.utilization);
    const resetLabel = formatQuotaResetTime(typedWindow.resets_at ?? undefined);
    windows.push({
      id,
      label: t(labelKey),
      labelKey,
      usedPercent,
      resetLabel,
      // Claude states the period nowhere in the payload, so it comes from the
      // key: `five_hour` is the rolling window, everything else is weekly.
      resetAtMs: resolveResetMs([typedWindow.resets_at]),
      periodHours: claudePeriodHours(key),
    });
  }

  if (fableLimit) {
    const usedPercent = normalizeNumberValue(fableLimit.percent);
    if (usedPercent !== null) {
      windows.push({
        id: 'seven-day-fable',
        label: t('claude_quota.seven_day_fable'),
        labelKey: 'claude_quota.seven_day_fable',
        usedPercent,
        resetLabel: formatQuotaResetTime(fableLimit.resets_at ?? undefined),
        // `weekly_scoped` is a 7-day window by definition, so the timeline can
        // place this row alongside the ones derived from the named keys.
        resetAtMs: resolveResetMs([fableLimit.resets_at]),
        periodHours: claudePeriodHours('seven_day'),
      });
    }
  }

  return windows;
};

const normalizeFlagValue = (value: unknown): boolean | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'y', 'on'].includes(trimmed)) return true;
    if (['false', '0', 'no', 'n', 'off'].includes(trimmed)) return false;
  }
  return undefined;
};

const parseClaudeProfilePayload = (payload: unknown): ClaudeProfileResponse | null => {
  if (payload === undefined || payload === null) return null;
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed) as ClaudeProfileResponse;
    } catch {
      return null;
    }
  }
  if (typeof payload === 'object') {
    return payload as ClaudeProfileResponse;
  }
  return null;
};

/**
 * The organization's rate-limit tier is the only field that separates Max 5x
 * from Max 20x (`default_claude_max_5x` / `default_claude_max_20x`); the account
 * flags only say "Max". Pro reports `default_claude_ai`, which Team/Free share,
 * so it is not used to identify Pro.
 */
const resolveClaudeMaxTier = (profile: ClaudeProfileResponse): string | null => {
  const organization = profile.organization as
    (NonNullable<ClaudeProfileResponse['organization']> & { rateLimitTier?: string }) | undefined;
  const tier = normalizeStringValue(
    organization?.rate_limit_tier ?? organization?.rateLimitTier
  )?.toLowerCase();
  if (!tier) return null;
  if (tier.endsWith('claude_max_20x')) return 'plan_max20';
  if (tier.endsWith('claude_max_5x')) return 'plan_max5';
  return null;
};

export const resolveClaudePlanType = (profile: ClaudeProfileResponse | null): string | null => {
  if (!profile) return null;

  const organizationType = normalizeStringValue(
    profile.organization?.organization_type
  )?.toLowerCase();
  const subscriptionStatus = normalizeStringValue(
    profile.organization?.subscription_status
  )?.toLowerCase();

  if (organizationType === 'claude_team' && subscriptionStatus === 'active') {
    return 'plan_team';
  }

  // Account flags include personal subscriptions even for a Team-scoped token.
  // A Team-scoped token carries the Team organization's tier, so a personal
  // Max seen through it stays the undifferentiated 'plan_max'.
  const maxTier = resolveClaudeMaxTier(profile);
  if (maxTier) return maxTier;

  const hasClaudeMax = normalizeFlagValue(profile.account?.has_claude_max);
  if (hasClaudeMax) return 'plan_max';

  const hasClaudePro = normalizeFlagValue(profile.account?.has_claude_pro);
  if (hasClaudePro) return 'plan_pro';

  if (hasClaudeMax === false && hasClaudePro === false) return 'plan_free';

  return null;
};

const resolveClaudePlanTypeFromFile = (file: AuthFileItem): string | null => {
  const rawTier = normalizeStringValue(file['rate_limit_tier'])?.toLowerCase();
  if (rawTier) {
    if (rawTier.endsWith('claude_max_20x')) return 'plan_max20';
    if (rawTier.endsWith('claude_max_5x')) return 'plan_max5';
  }
  const rawOrg = normalizeStringValue(file['organization_type'])?.toLowerCase();
  if (rawOrg === 'claude_team') return 'plan_team';
  if (rawOrg === 'claude_max') return 'plan_max';
  if (rawOrg === 'claude_pro') return 'plan_pro';
  return null;
};

const readSignalValue = (signals: Record<string, unknown>, targetKey: string): string | null => {
  const lower = targetKey.toLowerCase();
  for (const [k, v] of Object.entries(signals)) {
    if (k.toLowerCase() !== lower) continue;
    const str = normalizeStringValue(v);
    if (str) return str;
  }
  return null;
};

/**
 * Fallback when Anthropic's `/api/oauth/usage` telemetry endpoint returns HTTP 429:
 * reconstructs live 5-hour & 7-day windows from CLIProxyAPI's passive
 * `Anthropic-Ratelimit-Unified-*` response headers stored on `file.quota.signals`.
 */
export const buildClaudeQuotaFallbackFromSignals = (
  file: AuthFileItem,
  t: TFunction,
  nowMs = Date.now()
): ClaudeQuotaData | null => {
  const rawQuota = file['quota'];
  if (!rawQuota || typeof rawQuota !== 'object' || Array.isArray(rawQuota)) return null;
  const quotaObj = rawQuota as Record<string, unknown>;
  const rawSignals = quotaObj.signals;
  if (!rawSignals || typeof rawSignals !== 'object' || Array.isArray(rawSignals)) return null;
  const signals = rawSignals as Record<string, unknown>;

  const observedAtRaw = normalizeStringValue(quotaObj.observed_at ?? quotaObj.observedAt);
  const observedAtMs = observedAtRaw ? Date.parse(observedAtRaw) : NaN;

  const parseUtil = (raw: string | null): number | null => {
    const n = normalizeNumberValue(raw);
    if (n === null) return null;
    const pct = n <= 1 ? n * 100 : n;
    return Math.min(100, Math.max(0, Math.round(pct)));
  };

  const buildWindow = (
    id: string,
    labelKey: string,
    utilKey: string,
    resetKey: string,
    periodHours: number
  ): ClaudeQuotaWindow | null => {
    let usedPercent = parseUtil(readSignalValue(signals, utilKey));
    if (usedPercent === null) return null;
    const resetRaw = readSignalValue(signals, resetKey);
    let resetAtMs = resolveResetMs([resetRaw]);
    // If the observed header predates a reset timestamp that has already passed, project fresh 0% used
    if (
      resetAtMs !== null &&
      Number.isFinite(observedAtMs) &&
      observedAtMs < resetAtMs &&
      nowMs >= resetAtMs
    ) {
      usedPercent = 0;
      resetAtMs = null;
    }
    return {
      id,
      label: t(labelKey),
      labelKey,
      usedPercent,
      resetLabel: resetAtMs !== null ? formatQuotaResetTime(new Date(resetAtMs).toISOString()) : '-',
      resetAtMs,
      periodHours,
    };
  };

  const windows: ClaudeQuotaWindow[] = [];
  const fiveHour = buildWindow(
    'five-hour',
    'claude_quota.five_hour',
    'anthropic-ratelimit-unified-5h-utilization',
    'anthropic-ratelimit-unified-5h-reset',
    claudePeriodHours('five_hour') ?? 5
  );
  const sevenDay = buildWindow(
    'seven-day',
    'claude_quota.seven_day',
    'anthropic-ratelimit-unified-7d-utilization',
    'anthropic-ratelimit-unified-7d-reset',
    claudePeriodHours('seven_day') ?? 168
  );
  if (fiveHour) windows.push(fiveHour);
  if (sevenDay) windows.push(sevenDay);
  if (windows.length === 0) return null;

  return {
    windows,
    extraUsage: null,
    dollarWindows: [],
    observedAt: observedAtRaw ?? new Date(nowMs).toISOString(),
    planType: resolveClaudePlanTypeFromFile(file),
  };
};

const fetchClaudeQuota = async (file: AuthFileItem, t: TFunction): Promise<ClaudeQuotaData> => {
  const rawAuthIndex = file['auth_index'] ?? file.authIndex;
  const authIndex = normalizeAuthIndex(rawAuthIndex);
  if (!authIndex) {
    throw new Error(t('claude_quota.missing_auth_index'));
  }

  const [usageResult, profileResult] = await Promise.allSettled([
    apiCallApi.request({
      authIndex,
      method: 'GET',
      url: CLAUDE_USAGE_URL,
      header: { ...CLAUDE_REQUEST_HEADERS, Accept: 'application/json' },
    }),
    apiCallApi.request({
      authIndex,
      method: 'GET',
      url: CLAUDE_PROFILE_URL,
      header: { ...CLAUDE_REQUEST_HEADERS },
    }),
  ]);

  if (usageResult.status === 'rejected') {
    throw usageResult.reason;
  }

  const result = usageResult.value;

  if (result.statusCode === 429) {
    const passiveFallback = buildClaudeQuotaFallbackFromSignals(file, t);
    if (passiveFallback) {
      return passiveFallback;
    }
  }

  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw createStatusError(getApiCallErrorMessage(result), result.statusCode);
  }

  const payload = parseClaudeUsagePayload(result.body ?? result.bodyText);
  if (!payload) {
    throw new Error(t('claude_quota.empty_windows'));
  }

  const snapshot = normalizeClaudeUsageSnapshot(payload);
  if (!snapshot) {
    throw new Error(t('claude_quota.empty_windows'));
  }
  const dollarWindows = snapshot.dollarWindows;
  // Full dollar balances get their own amount/reset rows, not a second plan meter.
  const windows = buildClaudeQuotaWindows(payload, t).filter(
    (window) =>
      window.id !== 'cloud-session-credits' ||
      !dollarWindows.some((balance) => balance.key === 'iguana_necktie')
  );
  const planType =
    profileResult.status === 'fulfilled' &&
    profileResult.value.statusCode >= 200 &&
    profileResult.value.statusCode < 300
      ? resolveClaudePlanType(
          parseClaudeProfilePayload(profileResult.value.body ?? profileResult.value.bodyText)
        )
      : null;

  return {
    windows,
    extraUsage: snapshot.extraUsage,
    dollarWindows,
    observedAt: new Date().toISOString(),
    planType,
  };
};

export const CLAUDE_CONFIG: QuotaProviderData<ClaudeQuotaState, ClaudeQuotaData> = {
  type: 'claude',
  i18nPrefix: 'claude_quota',
  filterFn: (file) => isClaudeFile(file) && !isDisabledAuthFile(file),
  fetchQuota: fetchClaudeQuota,
  storeSelector: (state) => state.claudeQuota,
  storeSetter: 'setClaudeQuota',
  buildLoadingState: () => ({ status: 'loading', windows: [] }),
  buildSuccessState: (data) => ({
    status: 'success',
    windows: data.windows,
    extraUsage: data.extraUsage,
    planType: data.planType,
    dollarWindows: data.dollarWindows,
    observedAt: data.observedAt,
    stale: false,
  }),
  buildErrorState: (message, status) => ({
    status: 'error',
    windows: [],
    error: message,
    errorStatus: status,
  }),
};
