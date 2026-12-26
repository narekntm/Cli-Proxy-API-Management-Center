/**
 * Pure data model for the Ledger view on Quota Management.
 * React-free and SCSS-free so tests can verify pool aggregation, window selection,
 * and email masking directly.
 */

import type { TFunction } from 'i18next';
import type { BalancerAccountStatus, UsageTotals } from '@/services/api/analytics';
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

/**
 * Where a window is heading at its own average pace so far:
 * - empty: nothing left until the reset
 * - early: too little of the window has passed to say
 * - runs_out: used up at `atMs`, before the reset
 * - lasts: `unusedPercent` of the window is still there when it resets
 */
export type LedgerOutlook =
  | { kind: 'empty' }
  | { kind: 'early' }
  | { kind: 'runs_out'; atMs: number }
  | { kind: 'lasts'; unusedPercent: number };

const MIN_ELAPSED_SHARE = 0.1;

export function forecastLedgerWindow(
  metric: LedgerWindowMetric,
  nowMs: number
): LedgerOutlook | null {
  const { remainingPercent, resetAtMs, windowDurationMs } = metric;
  if (remainingPercent === null) return null;
  if (remainingPercent <= 0) return { kind: 'empty' };
  if (resetAtMs === null || resetAtMs <= nowMs || !windowDurationMs) return null;
  const elapsedMs = windowDurationMs - (resetAtMs - nowMs);
  if (elapsedMs < windowDurationMs * MIN_ELAPSED_SHARE) return { kind: 'early' };
  const percentPerMs = (100 - remainingPercent) / elapsedMs;
  const unusedPercent = 100 - percentPerMs * windowDurationMs;
  return unusedPercent > 0
    ? { kind: 'lasts', unusedPercent: Math.round(unusedPercent) }
    : { kind: 'runs_out', atMs: nowMs + remainingPercent / percentPerMs };
}

/** good: lasts until the reset. warn: runs out first. low: nearly empty and running out. */
export type LedgerTone = 'good' | 'warn' | 'low';

const LOW_PERCENT = 10;
const FALLBACK_WARN_PERCENT = 30;

export function resolveLedgerTone(
  remainingPercent: number | null,
  outlook: LedgerOutlook | null
): LedgerTone {
  if (remainingPercent === null || outlook?.kind === 'lasts') return 'good';
  if (remainingPercent < LOW_PERCENT) return 'low';
  if (outlook) return outlook.kind === 'runs_out' ? 'warn' : 'good';
  return remainingPercent < FALLBACK_WARN_PERCENT ? 'warn' : 'good';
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

/** The Fable limit is a note beside the main limits, not another full meter. */
export function splitLedgerWindows(row: LedgerRowModel): {
  limits: LedgerWindowMetric[];
  sideLimits: LedgerWindowMetric[];
} {
  const isSide = (metric: LedgerWindowMetric, index: number) =>
    index > 0 && metric.id === 'seven-day-fable';
  return {
    limits: row.windows.filter((metric, index) => !isSide(metric, index)),
    sideLimits: row.windows.filter(isSide),
  };
}

/** Side limits and unused manual resets, one short text each. */
export function describeLedgerNotes(row: LedgerRowModel, t: TFunction): string[] {
  const notes = splitLedgerWindows(row).sideLimits.map((metric) =>
    t('quota_management.side_limit', {
      label: metric.label,
      percent: metric.remainingPercent === null ? '--' : `${metric.remainingPercent}%`,
    })
  );
  const { manualResets } = row;
  if (manualResets?.availableCount) {
    notes.push(
      [
        `${t('quota_management.ledger_manual_resets')}: ${manualResets.availableCount}`,
        manualResets.nextResetLabel &&
          `${t('quota_management.windows_credit_expires')} ${manualResets.nextResetLabel}`,
      ]
        .filter(Boolean)
        .join(' · ')
    );
  }
  return notes;
}

export type LedgerSegment = {
  key: string;
  remainingPercent: number | null;
  label: string;
  weight: number;
  tone: LedgerTone;
};

/** What the usage collector knows about one seat. */
export type LedgerSeat = Pick<
  BalancerAccountStatus,
  | 'band'
  | 'managed'
  | 'effectiveSharePercent'
  | 'capacity'
  | 'usageMultiplier'
  | 'usageMultiplierEndsAtMs'
  | 'usage'
> &
  Partial<
    Pick<
      BalancerAccountStatus,
      | 'plan'
      | 'limits'
      | 'weeklyRemaining'
      | 'weeklyResetAtMs'
      | 'fiveHourRemaining'
      | 'fiveHourResetAtMs'
      | 'quotaObservedAtMs'
      | 'targetPriority'
      | 'targetWeight'
    >
  >;

export type LedgerValue = { usd: number; tokens: number };

/** Approximate usage a share of the seat's weekly limit still buys, at API prices. */
export function resolveSeatValue(
  seat: LedgerSeat | undefined,
  percent: number | null | undefined
): LedgerValue | null {
  if (!seat?.capacity || typeof percent !== 'number') return null;
  const share = (percent / 100) * (seat.usageMultiplier ?? 1);
  return { usd: seat.capacity.usd * share, tokens: seat.capacity.tokens * share };
}

/** What the balancer is doing with a seat, in the reader's terms. */
export type LedgerSeatStatus =
  | 'in_use'
  | 'standby'
  | 'backup'
  | 'low_5h'
  | 'resting'
  | 'used_up'
  | 'disabled';

export function resolveSeatStatus(
  seat: LedgerSeat | undefined,
  disabled: boolean
): LedgerSeatStatus | null {
  if (disabled || seat?.band === 'disabled') return 'disabled';
  if (!seat || seat.band === 'unknown') return null;
  if (seat.band === 'weekly_done') return 'used_up';
  if (seat.band === 'cooldown_5h') return 'resting';
  if (!seat.managed || seat.effectiveSharePercent > 0) return 'in_use';
  if (seat.band === 'low_5h') return 'low_5h';
  return seat.band === 'fallback' ? 'backup' : 'standby';
}

export type LedgerProviderSummary = {
  type: QuotaProviderType;
  credentialCount: number;
  loadedCount: number;
  metricLabel: string;
  /** Share of the pool's capacity still left, with each seat counted by its size. */
  remainingPercent: number | null;
  segments: LedgerSegment[];
  /** Usage still available this week at API prices; null unless every seat's capacity is known. */
  remainingValue: LedgerValue | null;
  /** Recorded usage of all accounts together; null without the usage collector. */
  last24h: LedgerValue | null;
  dailyAverage: LedgerValue | null;
  /** How long the remaining usage lasts at the average of the last seven days. */
  runwayDays: number | null;
  /** When the whole pool is used up at that pace, if that is before any account resets. */
  runsOutAtMs: number | null;
  /** A promotion that makes usage count for less. */
  promotion: { factor: number; endsAtMs: number | null } | null;
  soonestResetAtMs: number | null;
  soonestResetLabel: string | null;
  /** The seat whose leftover is about to expire, when that is worth acting on. */
  expiring: { label: string; value: LedgerValue; atMs: number } | null;
};

const EXPIRING_SOON_MS = 24 * 60 * 60 * 1000;
const EXPIRING_MIN_PERCENT = 10;

/** Whether a sizeable leftover is on course to expire unused within a day. */
export function isLedgerWindowExpiring(
  metric: LedgerWindowMetric,
  outlook: LedgerOutlook | null,
  nowMs: number
): boolean {
  return (
    outlook?.kind === 'lasts' &&
    outlook.unusedPercent >= EXPIRING_MIN_PERCENT &&
    metric.resetAtMs !== null &&
    metric.resetAtMs - nowMs <= EXPIRING_SOON_MS
  );
}

const sumUsage = (
  seats: ReadonlyArray<LedgerSeat | undefined>,
  pick: (usage: NonNullable<LedgerSeat['usage']>) => UsageTotals
): LedgerValue | null => {
  const totals = seats.flatMap((seat) => (seat?.usage ? [pick(seat.usage)] : []));
  if (totals.length === 0) return null;
  return {
    usd: totals.reduce((sum, usage) => sum + usage.usd, 0),
    tokens: totals.reduce((sum, usage) => sum + usage.tokens, 0),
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

      const toMetric = (w: (typeof rawWindows)[number]): LedgerWindowMetric => ({
        id: w.id,
        label: resolveWindowLabel(w.label, w.labelKey, t),
        remainingPercent: remainingFromUsed(w.usedPercent),
        resetAtMs: typeof w.resetAtMs === 'number' && Number.isFinite(w.resetAtMs) ? w.resetAtMs : null,
        resetLabel: w.resetLabel && w.resetLabel !== '-' ? w.resetLabel : null,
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

export function resolveLedgerPlan(
  entry: QuotaFileEntry,
  quota: QuotaCardState | undefined,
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
    const { planType } = quota as CodexQuotaState;
    const normalized = normalizePlanType(planType);
    if (!normalized) return null;
    if (normalized === BUSINESS_PREMIUM_CODEX_PLAN_TYPE) {
      return t('codex_quota.plan_business_premium');
    }
    if (PRO_MAX_CODEX_PLAN_TYPES.has(normalized)) return t('codex_quota.plan_promax');
    if (normalized === PRO_CODEX_PLAN_TYPE) return t('codex_quota.plan_pro');
    if (PRO_LITE_CODEX_PLAN_TYPES.has(normalized)) return t('codex_quota.plan_prolite');
    if (normalized === 'plus') return t('codex_quota.plan_plus');
    if (normalized === 'team') return t('codex_quota.plan_team');
    if (normalized === 'free') return t('codex_quota.plan_free');
    return planType || normalized;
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

export function resolveLedgerRenewal(
  entry: QuotaFileEntry,
  quota: QuotaCardState | undefined,
  t: TFunction
): string | null {
  if (entry.type !== 'codex' || !quota || quota.status === 'idle') return null;
  const until = (quota as CodexQuotaState).subscriptionActiveUntil;
  if (!until) return null;
  const untilMs = resolveResetMs([until]);
  const date =
    untilMs === null
      ? formatDateTimeValue(until)
      : new Date(untilMs).toLocaleDateString(undefined, { month: '2-digit', day: '2-digit' });
  return t('quota_management.ledger_renews', { date });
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
  seatsByName: ReadonlyMap<string, LedgerSeat> = new Map()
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
    const seats = groupEntries.map((entry) => seatsByName.get(entry.file.name));
    const measured = seats.every((seat) => Boolean(seat?.capacity));

    let loadedCount = 0;
    let primarySum = 0;
    let primarySamples = 0;
    let primaryWeight = 0;
    let metricLabel = '';
    let soonestResetAtMs: number | null = null;
    let soonestResetLabel: string | null = null;
    let expiring: LedgerProviderSummary['expiring'] = null;
    const remainingValue = { usd: 0, tokens: 0 };

    const segments: LedgerSegment[] = [];

    for (const entry of groupEntries) {
      const quota = getQuota(entry);
      const row = extractLedgerRow(entry, quota, t);
      const primaryWindow = row.windows[0];
      const isLoaded = quota?.status === 'success' && row.windows.length > 0;
      const seat = seatsByName.get(entry.file.name);
      const weight =
        (measured && seat?.capacity?.weight) || resolveLedgerCapacityWeight(entry, quota);
      const label = entry.file.note?.trim() || entry.file.email?.trim() || entry.file.name;
      const outlook = primaryWindow ? forecastLedgerWindow(primaryWindow, nowMs) : null;
      const value = resolveSeatValue(seat, primaryWindow?.remainingPercent);
      if (value) {
        remainingValue.usd += value.usd;
        remainingValue.tokens += value.tokens;
      }
      if (
        primaryWindow?.resetAtMs &&
        outlook?.kind === 'lasts' &&
        isLedgerWindowExpiring(primaryWindow, outlook, nowMs)
      ) {
        const unused = resolveSeatValue(seat, outlook.unusedPercent);
        if (unused && unused.usd > (expiring?.value.usd ?? 0)) {
          expiring = { label, value: unused, atMs: primaryWindow.resetAtMs };
        }
      }

      if (isLoaded) loadedCount += 1;

      if (primaryWindow) {
        if (!metricLabel && primaryWindow.label) {
          metricLabel = primaryWindow.label;
        }
        if (primaryWindow.remainingPercent !== null) {
          primarySum += primaryWindow.remainingPercent * weight;
          primarySamples += 1;
          primaryWeight += weight;
        }
        if (
          primaryWindow.resetAtMs !== null &&
          primaryWindow.resetAtMs > nowMs &&
          (soonestResetAtMs === null || primaryWindow.resetAtMs < soonestResetAtMs)
        ) {
          soonestResetAtMs = primaryWindow.resetAtMs;
          soonestResetLabel = label;
        }
      }

      segments.push({
        key: `${entry.type}:${getQuotaCacheKey(entry.file)}`,
        remainingPercent: primaryWindow?.remainingPercent ?? null,
        label,
        weight,
        tone: resolveLedgerTone(primaryWindow?.remainingPercent ?? null, outlook),
      });
    }

    const poolValue = measured && primarySamples === groupEntries.length ? remainingValue : null;
    const last7d = sumUsage(seats, (usage) => usage.last7d);
    const dailyAverage = last7d && { usd: last7d.usd / 7, tokens: last7d.tokens / 7 };
    const runwayDays = poolValue && dailyAverage?.usd ? poolValue.usd / dailyAverage.usd : null;
    const runsOutAtMs = runwayDays === null ? null : nowMs + runwayDays * 24 * 60 * 60 * 1000;
    const promoted = seats.find((seat) => (seat?.usageMultiplier ?? 1) > 1);

    summaries.push({
      type,
      credentialCount: groupEntries.length,
      loadedCount,
      metricLabel: metricLabel || defaultMetricLabel(type, t),
      remainingPercent: primarySamples > 0 ? clampPercent(primarySum / primaryWeight) : null,
      segments,
      remainingValue: poolValue,
      last24h: sumUsage(seats, (usage) => usage.last24h),
      dailyAverage,
      runwayDays,
      runsOutAtMs:
        runsOutAtMs !== null && soonestResetAtMs !== null && runsOutAtMs < soonestResetAtMs
          ? runsOutAtMs
          : null,
      promotion: promoted
        ? {
            factor: promoted.usageMultiplier ?? 1,
            endsAtMs: promoted.usageMultiplierEndsAtMs ?? null,
          }
        : null,
      soonestResetAtMs,
      soonestResetLabel,
      expiring,
    });
  }

  return summaries;
}
