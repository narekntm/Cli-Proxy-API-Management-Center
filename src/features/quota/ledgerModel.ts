/**
 * Pure data model for the Ledger view on Quota Management.
 * React-free and SCSS-free so tests can verify pool aggregation, window selection,
 * and email masking directly.
 */

import type { TFunction } from 'i18next';
import type {
  AntigravityQuotaState,
  ClaudeQuotaState,
  CodexQuotaState,
  CopilotQuotaState,
  DevinQuotaState,
  GoogleUltraQuotaState,
  KimiQuotaState,
  MetaQuotaState,
  PluginQuotaState,
  XaiQuotaState,
} from '@/types';
import {
  BUSINESS_PREMIUM_CODEX_PLAN_TYPE,
  PRO_CODEX_PLAN_TYPE,
  PRO_LITE_CODEX_PLAN_TYPES,
  PRO_MAX_CODEX_PLAN_TYPES,
  buildResetDisplay,
  formatInstantShort,
  normalizePlanType,
  parseIsoToMs,
  resolveResetMs,
} from '@/utils/quota';
import { formatDateTimeValue } from '@/utils/format';
import { getQuotaCacheKey } from '@/utils/quota/identity';
import { QUOTA_TAB_ORDER } from './constants';
import type { QuotaFileEntry } from './logic';
import type { QuotaCardState } from './providers';
import type { QuotaProviderType } from './providers/types';

export type LedgerWindowMetric = {
  id: string;
  label: string;
  remainingPercent: number | null;
  resetAtMs: number | null;
  resetLabel: string | null;
  muted?: boolean;
  blockedByWeekly?: boolean;
  windowDurationMs?: number;
};

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function formatLedgerCountdown(resetAtMs: number | null, nowMs: number): string | null {
  if (typeof resetAtMs !== 'number' || !Number.isFinite(resetAtMs)) return null;
  const diffMs = resetAtMs - nowMs;
  if (diffMs <= 0) return null;
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) return 'in <1m';
  const totalHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (totalHours < 1) return `in ${minutes}m`;
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days < 1) {
    return minutes > 0 ? `in ${hours}h ${minutes}m` : `in ${hours}h`;
  }
  return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
}

export function formatLedgerResetDisplay(
  resetLabel: string | null | undefined,
  resetAtMs: number | null | undefined,
  nowMs: number,
  locale?: string
) {
  const base = buildResetDisplay(resetLabel, resetAtMs, nowMs, locale);
  if (!base) return null;
  const exact = formatLedgerCountdown(resetAtMs ?? null, nowMs);
  if (!exact) return base;
  return { ...base, relative: exact };
}

export function computeLedgerPacePercent(
  metric: LedgerWindowMetric,
  nowMs: number
): number | null {
  if (
    metric.blockedByWeekly ||
    metric.remainingPercent === null ||
    metric.resetAtMs === null ||
    !metric.windowDurationMs ||
    metric.windowDurationMs <= 0
  ) {
    return null;
  }
  const remainingMs = metric.resetAtMs - nowMs;
  if (remainingMs <= 0 || remainingMs >= metric.windowDurationMs) return null;
  return Math.min(98, Math.max(2, Math.round((remainingMs / metric.windowDurationMs) * 100)));
}

export type LedgerManualResets = {
  availableCount: number | null;
  nextResetAtMs: number | null;
  nextResetLabel: string | null;
};

export type LedgerRowModel = {
  windows: LedgerWindowMetric[];
  manualResets?: LedgerManualResets;
};

export type LedgerSegment = {
  key: string;
  remainingPercent: number | null;
  label: string;
  weight: number;
};

/** Weekly capacity of one seat, learned by the usage collector. */
export type LedgerSeatCapacity = {
  usd: number;
  tokens: number;
  weight: number;
  usageMultiplier: number;
};

export type LedgerProviderSummary = {
  type: QuotaProviderType;
  credentialCount: number;
  loadedCount: number;
  metricLabel: string;
  totalRemainingPercent: number | null;
  maxPercent: number;
  weightedRemainingPercent: number | null;
  hasWeightedTiers: boolean;
  segments: LedgerSegment[];
  /** Usage still available this week at API prices; null unless every seat's capacity is known. */
  remainingValue: { usd: number; tokens: number } | null;
  soonestResetAtMs: number | null;
  secondarySummary?: {
    label: string;
    totalRemainingPercent: number;
    maxPercent: number;
  };
};

const clampPercent = (value: number): number => Math.min(100, Math.max(0, Math.round(value)));

const remainingFromUsed = (usedPercent: number | null | undefined): number | null => {
  if (typeof usedPercent !== 'number' || !Number.isFinite(usedPercent)) return null;
  return clampPercent(100 - usedPercent);
};

const remainingFromFraction = (fraction: number | null | undefined): number | null => {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return null;
  return clampPercent(fraction * 100);
};

/**
 * Redacts email addresses in strings while keeping provider/filename wrappers and
 * non-email custom notes (like "Team Seat Alpha") intact:
 *   `alice.dev@example.com` -> `a•••@e•••.com`
 *   `claude-alice.dev@example.com.json` -> `claude-a•••@e•••.com.json`
 *   `codex-a1b2c3d4-alice.dev@example.com-plus.json` -> `codex-a1b2c3d4-a•••@e•••.com-plus.json`
 */
export function maskEmailText(value: string): string {
  if (!value || !value.includes('@')) return value;
  return value.replace(
    /((?:(?:claude|codex|antigravity|gemini|kimi|xai|meta|devin|copilot)-(?:[0-9a-f]{6,12}-)?)?)([A-Za-z0-9._%+][A-Za-z0-9._%+-]*)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)\.([A-Za-z]{2,})((?:-[A-Za-z0-9_-]+)?(?:\.json)?)/gi,
    (
      _match,
      prefix: string,
      local: string,
      domain: string,
      tld: string,
      suffix: string
    ) => {
      // If greedy domain capture ate `.json` as the TLD, peel it back into suffix.
      if (tld.toLowerCase() === 'json' && !suffix && domain.includes('.')) {
        const lastDot = domain.lastIndexOf('.');
        const realDomain = domain.slice(0, lastDot);
        const realTld = domain.slice(lastDot + 1);
        return `${prefix}${local.slice(0, 1)}•••@${realDomain.slice(0, 1)}•••.${realTld}.json`;
      }
      return `${prefix}${local.slice(0, 1)}•••@${domain.slice(0, 1)}•••.${tld}${suffix}`;
    }
  );
}

const resolveWindowLabel = (
  label: string | undefined,
  labelKey: string | undefined,
  t: TFunction,
  labelParams?: Record<string, string | number>
): string => {
  if (labelKey) {
    const translated = t(labelKey, labelParams);
    if (translated && translated !== labelKey) return translated;
  }
  return label?.trim() || '';
};

export function extractLedgerRow(
  entry: QuotaFileEntry,
  quota: QuotaCardState | undefined,
  t: TFunction
): LedgerRowModel {
  if (!quota || quota.status === 'idle') {
    return { windows: [] };
  }

  switch (entry.type) {
    case 'claude': {
      const state = quota as ClaudeQuotaState;
      const rawWindows = state.windows ?? [];
      const fable = rawWindows.find((w) => w.id === 'seven-day-fable');
      const fiveHour = rawWindows.find((w) => w.id === 'five-hour');
      const sevenDay = rawWindows.find((w) => w.id === 'seven-day');

      const toMetric = (
        w: (typeof rawWindows)[number],
        muted = false
      ): LedgerWindowMetric => ({
        id: w.id,
        label: resolveWindowLabel(w.label, w.labelKey, t),
        remainingPercent: remainingFromUsed(w.usedPercent),
        resetAtMs: typeof w.resetAtMs === 'number' && Number.isFinite(w.resetAtMs) ? w.resetAtMs : null,
        resetLabel: w.resetLabel && w.resetLabel !== '-' ? w.resetLabel : null,
        muted,
        windowDurationMs:
          w.id === 'five-hour'
            ? FIVE_HOURS_MS
            : w.id === 'seven-day' || w.id === 'seven-day-fable'
              ? SEVEN_DAYS_MS
              : undefined,
      });

      const ordered: LedgerWindowMetric[] = [];
      if (sevenDay) {
        const weeklyMetric = toMetric(sevenDay);
        ordered.push(weeklyMetric);
        if (fiveHour) {
          const fiveHourMetric = toMetric(fiveHour);
          if (weeklyMetric.remainingPercent === 0) {
            ordered.push({
              ...fiveHourMetric,
              remainingPercent: 0,
              resetAtMs: weeklyMetric.resetAtMs,
              resetLabel: weeklyMetric.resetLabel,
              muted: true,
              blockedByWeekly: true,
            });
          } else {
            ordered.push(fiveHourMetric);
          }
        }
        if (fable) ordered.push(toMetric(fable));
      } else if (fable) {
        ordered.push(toMetric(fable));
        if (fiveHour) ordered.push(toMetric(fiveHour));
      } else if (fiveHour) {
        ordered.push(toMetric(fiveHour));
      }
      if (ordered.length === 0) {
        for (const w of rawWindows.slice(0, 3)) {
          ordered.push(toMetric(w));
        }
      }
      return { windows: ordered };
    }

    case 'codex': {
      const state = quota as CodexQuotaState;
      const rawWindows = state.windows ?? [];
      const weekly =
        rawWindows.find((w) => w.id === 'weekly' || w.id === 'monthly') ??
        rawWindows.find((w) => (w.periodHours ?? 0) >= 168);
      const fiveHour =
        rawWindows.find((w) => w.id === 'five-hour') ??
        rawWindows.find((w) => w !== weekly && (w.periodHours ?? 0) > 0 && (w.periodHours ?? 0) <= 24);

      const toMetric = (w: (typeof rawWindows)[number]): LedgerWindowMetric => ({
        id: w.id,
        label: resolveWindowLabel(w.label, w.labelKey, t, w.labelParams),
        remainingPercent: remainingFromUsed(w.usedPercent),
        resetAtMs: typeof w.resetAtMs === 'number' && Number.isFinite(w.resetAtMs) ? w.resetAtMs : null,
        resetLabel: w.resetLabel && w.resetLabel !== '-' ? w.resetLabel : null,
        windowDurationMs:
          typeof w.periodHours === 'number' && Number.isFinite(w.periodHours) && w.periodHours > 0
            ? w.periodHours * 60 * 60 * 1000
            : w.id === 'five-hour'
              ? FIVE_HOURS_MS
              : w.id === 'monthly'
                ? THIRTY_DAYS_MS
                : w.id === 'weekly'
                  ? SEVEN_DAYS_MS
                  : undefined,
      });

      const ordered: LedgerWindowMetric[] = [];
      if (weekly) {
        const weeklyMetric = toMetric(weekly);
        ordered.push(weeklyMetric);
        if (fiveHour) {
          const fiveHourMetric = toMetric(fiveHour);
          if (weeklyMetric.remainingPercent === 0) {
            ordered.push({
              ...fiveHourMetric,
              remainingPercent: 0,
              resetAtMs: weeklyMetric.resetAtMs,
              resetLabel: weeklyMetric.resetLabel,
              muted: true,
              blockedByWeekly: true,
            });
          } else {
            ordered.push(fiveHourMetric);
          }
        }
      } else if (fiveHour) {
        ordered.push(toMetric(fiveHour));
      }
      if (ordered.length === 0) {
        for (const w of rawWindows.slice(0, 2)) {
          ordered.push(toMetric(w));
        }
      }

      const credits = state.rateLimitResetCredits ?? [];
      const parsedExpiries = credits
        .map((c) => ({ ms: parseIsoToMs(c.expiresAt), raw: c.expiresAt }))
        .filter((item): item is { ms: number; raw: string } => item.ms !== null)
        .sort((a, b) => a.ms - b.ms);
      const earliestCredit = parsedExpiries[0] ?? null;

      const availableCount =
        state.rateLimitResetCreditsAvailableCount ??
        (credits.length > 0 ? credits.length : null);

      return {
        windows: ordered,
        manualResets:
          availableCount !== null
            ? {
                availableCount,
                nextResetAtMs: earliestCredit ? earliestCredit.ms : null,
                nextResetLabel: earliestCredit ? formatInstantShort(earliestCredit.ms) : null,
              }
            : undefined,
      };
    }

    case 'antigravity':
    case 'google-ultra':
    case 'plugin': {
      const state = quota as AntigravityQuotaState | GoogleUltraQuotaState | PluginQuotaState;
      const groups = state.groups ?? [];
      const windows: LedgerWindowMetric[] = groups.slice(0, 3).map((group) => {
        const fractions = group.buckets
          .map((b) => b.remainingFraction)
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        const minFraction = fractions.length > 0 ? Math.min(...fractions) : null;
        const resetInstants = group.buckets
          .map((b) =>
            typeof b.resetAtMs === 'number' && Number.isFinite(b.resetAtMs)
              ? b.resetAtMs
              : b.resetTime
                ? parseIsoToMs(b.resetTime)
                : null
          )
          .filter((ms): ms is number => ms !== null)
          .sort((a, b) => a - b);
        const soonestMs = resetInstants[0] ?? null;
        return {
          id: group.id,
          label: group.label,
          remainingPercent: remainingFromFraction(minFraction),
          resetAtMs: soonestMs,
          resetLabel: soonestMs !== null ? formatInstantShort(soonestMs) : null,
        };
      });
      return { windows };
    }

    case 'xai': {
      const state = quota as XaiQuotaState;
      const windows: LedgerWindowMetric[] = [];
      if (state.billing) {
        const used = state.billing.usagePercent ?? state.billing.usedPercent ?? null;
        const resetAtMs =
          typeof state.billing.resetAtMs === 'number' && Number.isFinite(state.billing.resetAtMs)
            ? state.billing.resetAtMs
            : null;
        windows.push({
          id: state.billing.periodType || 'weekly',
          label: t('codex_quota.secondary_window'),
          remainingPercent: remainingFromUsed(used),
          resetAtMs,
          resetLabel: resetAtMs !== null ? formatInstantShort(resetAtMs) : null,
        });
      }
      return { windows };
    }

    case 'kimi': {
      const state = quota as KimiQuotaState;
      const windows = (state.rows ?? []).slice(0, 3).map((row) => {
        const remaining =
          row.limit > 0 ? clampPercent(((row.limit - row.used) / row.limit) * 100) : null;
        const resetAtMs =
          typeof row.resetAtMs === 'number' && Number.isFinite(row.resetAtMs)
            ? row.resetAtMs
            : null;
        return {
          id: row.id,
          label: resolveWindowLabel(row.label, row.labelKey, t),
          remainingPercent: remaining,
          resetAtMs,
          resetLabel: row.resetHint || (resetAtMs !== null ? formatInstantShort(resetAtMs) : null),
        };
      });
      return { windows };
    }

    case 'devin': {
      const state = quota as DevinQuotaState;
      const windows = (state.windows ?? []).slice(0, 3).map((w) => ({
        id: w.id,
        label: w.label || w.id,
        remainingPercent:
          typeof w.remainingPercent === 'number' && Number.isFinite(w.remainingPercent)
            ? clampPercent(w.remainingPercent)
            : null,
        resetAtMs:
          typeof w.resetAtMs === 'number' && Number.isFinite(w.resetAtMs) ? w.resetAtMs : null,
        resetLabel:
          typeof w.resetAtMs === 'number' && Number.isFinite(w.resetAtMs)
            ? formatInstantShort(w.resetAtMs)
            : null,
      }));
      return { windows };
    }

    case 'copilot': {
      const state = quota as CopilotQuotaState;
      const windows: LedgerWindowMetric[] = state.data
        ? [
            {
              id: 'premium',
              label: t('quota_management.ledger_pool_capacity'),
              remainingPercent: Number.isFinite(state.data.percentRemaining)
                ? clampPercent(state.data.percentRemaining)
                : null,
              resetAtMs: null,
              resetLabel: null,
            },
          ]
        : [];
      return { windows };
    }

    case 'meta': {
      const state = quota as MetaQuotaState;
      const windows = (state.data?.windows ?? []).slice(0, 3).map((w) => {
        const resetAtMs =
          typeof w.resetAt === 'number' && Number.isFinite(w.resetAt) ? w.resetAt * 1000 : null;
        return {
          id: w.id,
          label:
            w.id === 'weekly'
              ? t('codex_quota.secondary_window')
              : t('codex_quota.primary_window'),
          remainingPercent: remainingFromUsed(w.usedPercent),
          resetAtMs,
          resetLabel: resetAtMs !== null ? formatInstantShort(resetAtMs) : null,
        };
      });
      return { windows };
    }
  }
}

export function resolveLedgerPlanSubtitle(
  entry: QuotaFileEntry,
  quota: QuotaCardState | undefined,
  nowMs: number,
  locale: string | undefined,
  t: TFunction
): string | null {
  if (!quota || quota.status === 'idle') return null;

  if (entry.type === 'claude') {
    const planType = (quota as ClaudeQuotaState).planType;
    if (!planType) return null;
    const translated = t(`claude_quota.${planType}`);
    return translated && translated !== `claude_quota.${planType}` ? translated : planType;
  }

  if (entry.type === 'codex') {
    const state = quota as CodexQuotaState;
    const parts: string[] = [];
    const normalized = normalizePlanType(state.planType);
    if (normalized) {
      if (normalized === BUSINESS_PREMIUM_CODEX_PLAN_TYPE) {
        parts.push(t('codex_quota.plan_business_premium'));
      } else if (PRO_MAX_CODEX_PLAN_TYPES.has(normalized)) {
        parts.push(t('codex_quota.plan_promax'));
      } else if (normalized === PRO_CODEX_PLAN_TYPE) {
        parts.push(t('codex_quota.plan_pro'));
      } else if (PRO_LITE_CODEX_PLAN_TYPES.has(normalized)) {
        parts.push(t('codex_quota.plan_prolite'));
      } else if (normalized === 'plus') {
        parts.push(t('codex_quota.plan_plus'));
      } else if (normalized === 'team') {
        parts.push(t('codex_quota.plan_team'));
      } else if (normalized === 'free') {
        parts.push(t('codex_quota.plan_free'));
      } else {
        parts.push(state.planType || normalized);
      }
    }

    const until = state.subscriptionActiveUntil;
    if (until) {
      const subMs = resolveResetMs([until]);
      const display = buildResetDisplay(
        subMs === null ? formatDateTimeValue(until) : null,
        subMs,
        nowMs,
        locale
      );
      if (display) {
        const renewPart = display.relative
          ? `${t('quota_management.ledger_renews', { date: display.absolute })} · ${display.relative}`
          : t('quota_management.ledger_renews', { date: display.absolute });
        parts.push(renewPart);
      }
    }

    return parts.length > 0 ? parts.join(' · ') : null;
  }

  if (entry.type === 'antigravity') {
    const sub = (quota as AntigravityQuotaState).subscription;
    if (!sub) return null;
    if (sub.plan === 'free') return t('antigravity_subscription.plan_free');
    if (sub.plan === 'pro') return t('antigravity_subscription.plan_pro');
    if (sub.plan === 'ultra') return t('antigravity_subscription.plan_ultra');
    if (sub.plan === 'ultra-lite') return t('antigravity_subscription.plan_ultra_lite');
    return sub.tierName || sub.tierId || null;
  }

  return null;
}

const defaultMetricLabel = (type: QuotaProviderType, t: TFunction): string => {
  switch (type) {
    case 'claude':
      return t('claude_quota.seven_day_window');
    case 'codex':
    case 'xai':
    case 'kimi':
    case 'devin':
      return t('codex_quota.secondary_window');
    case 'antigravity':
      return t('quota_management.ledger_pool_capacity');
    default:
      return t('quota_management.ledger_pool_capacity');
  }
};

/**
 * Weekly usage relative to Claude Pro, as published on claude.com/pricing. Ultra is the renamed
 * Max 20x plan and still reports the `max_20x` tier, but its weekly allowance is 10x Pro, not 20x.
 */
const CLAUDE_MAX_WEIGHT = 5;
const CLAUDE_ULTRA_WEIGHT = 10;

export function resolveLedgerCapacityWeight(
  entry: QuotaFileEntry,
  quota: QuotaCardState | undefined
): number {
  if (entry.type === 'claude') {
    const state = quota as ClaudeQuotaState | undefined;
    const planType = typeof state?.planType === 'string' ? state.planType.trim().toLowerCase() : '';
    if (planType === 'plan_max20') return CLAUDE_ULTRA_WEIGHT;
    if (planType === 'plan_max5' || planType === 'plan_max') return CLAUDE_MAX_WEIGHT;
    if (planType === 'plan_pro' || planType === 'plan_free') return 1;

    const rawTier = entry.file['rate_limit_tier'] ?? entry.file['rateLimitTier'];
    const tier = typeof rawTier === 'string' ? rawTier.trim().toLowerCase() : '';
    if (tier.includes('max_20x')) return CLAUDE_ULTRA_WEIGHT;
    if (tier.includes('max_5x')) return CLAUDE_MAX_WEIGHT;

    const rawOrg = entry.file['organization_type'] ?? entry.file['organizationType'];
    const org = typeof rawOrg === 'string' ? rawOrg.trim().toLowerCase() : '';
    if (org === 'claude_max') return CLAUDE_MAX_WEIGHT;
  }

  return 1;
}

export function buildProviderLedgerSummaries(
  entries: readonly QuotaFileEntry[],
  getQuota: (entry: QuotaFileEntry) => QuotaCardState | undefined,
  nowMs: number,
  t: TFunction,
  capacityByName: ReadonlyMap<string, LedgerSeatCapacity> = new Map()
): LedgerProviderSummary[] {
  const byType = new Map<QuotaProviderType, QuotaFileEntry[]>();
  for (const entry of entries) {
    const bucket = byType.get(entry.type) ?? [];
    bucket.push(entry);
    byType.set(entry.type, bucket);
  }

  const summaries: LedgerProviderSummary[] = [];

  for (const type of QUOTA_TAB_ORDER) {
    const allEntries = byType.get(type);
    if (!allEntries || allEntries.length === 0) continue;
    // Disabled seats cannot serve requests, so they are not part of the pool's capacity.
    const enabledEntries = allEntries.filter((entry) => !entry.file.disabled);
    const groupEntries = enabledEntries.length > 0 ? enabledEntries : allEntries;
    // Measured weights and published plan ratios are different scales; never mix them in one pool.
    const measured = groupEntries.every((entry) => capacityByName.has(entry.file.name));

    let loadedCount = 0;
    let primarySum = 0;
    let primarySamples = 0;
    let totalWeight = 0;
    let metricLabel = '';
    let soonestResetAtMs: number | null = null;
    let secondaryWeightedSum = 0;
    let secondaryWeightTotal = 0;
    let secondaryLabel = '';
    const remainingValue = { usd: 0, tokens: 0 };

    const segments: LedgerSegment[] = [];

    for (const entry of groupEntries) {
      const quota = getQuota(entry);
      const row = extractLedgerRow(entry, quota, t);
      const primaryWindow = row.windows[0];
      const isLoaded = quota?.status === 'success' && row.windows.length > 0;
      const capacity = measured ? capacityByName.get(entry.file.name) : undefined;
      const weight = capacity?.weight ?? resolveLedgerCapacityWeight(entry, quota);
      totalWeight += weight;
      if (capacity && typeof primaryWindow?.remainingPercent === 'number') {
        const share = (primaryWindow.remainingPercent / 100) * capacity.usageMultiplier;
        remainingValue.usd += capacity.usd * share;
        remainingValue.tokens += capacity.tokens * share;
      }

      if (isLoaded) loadedCount += 1;

      if (primaryWindow) {
        if (!metricLabel && primaryWindow.label) {
          metricLabel = primaryWindow.label;
        }
        if (primaryWindow.remainingPercent !== null) {
          primarySum += primaryWindow.remainingPercent * weight;
          primarySamples += 1;
        }
        if (
          primaryWindow.resetAtMs !== null &&
          primaryWindow.resetAtMs > nowMs &&
          (soonestResetAtMs === null || primaryWindow.resetAtMs < soonestResetAtMs)
        ) {
          soonestResetAtMs = primaryWindow.resetAtMs;
        }
      }

      if (type === 'claude') {
        const fableWindow = row.windows.find((w) => w.id === 'seven-day-fable' && w !== primaryWindow);
        if (fableWindow && fableWindow.remainingPercent !== null) {
          secondaryWeightedSum += fableWindow.remainingPercent * weight;
          secondaryWeightTotal += weight;
          if (!secondaryLabel) secondaryLabel = fableWindow.label;
        }
      }

      segments.push({
        key: `${entry.type}:${getQuotaCacheKey(entry.file)}`,
        remainingPercent: primaryWindow?.remainingPercent ?? null,
        label: entry.file.note?.trim() || entry.file.email?.trim() || entry.file.name,
        weight,
      });
    }

    const maxPercent = Math.round(totalWeight * 100);
    const totalRemainingPercent = primarySamples > 0 ? Math.round(primarySum) : null;
    const weightedRemainingPercent =
      totalRemainingPercent !== null && maxPercent > 0
        ? Math.min(100, Math.max(0, Math.round((totalRemainingPercent / maxPercent) * 100)))
        : null;
    const hasWeightedTiers = segments.some((seg) => seg.weight !== 1);

    summaries.push({
      type,
      credentialCount: groupEntries.length,
      loadedCount,
      metricLabel: metricLabel || defaultMetricLabel(type, t),
      totalRemainingPercent,
      maxPercent,
      weightedRemainingPercent,
      hasWeightedTiers,
      segments,
      remainingValue: measured && primarySamples === groupEntries.length ? remainingValue : null,
      soonestResetAtMs,
      secondarySummary:
        secondaryWeightTotal > 0
          ? {
              label: secondaryLabel || t('claude_quota.seven_day_fable'),
              totalRemainingPercent: Math.round(secondaryWeightedSum / secondaryWeightTotal),
              maxPercent: 100,
            }
          : undefined,
    });
  }

  return summaries;
}
