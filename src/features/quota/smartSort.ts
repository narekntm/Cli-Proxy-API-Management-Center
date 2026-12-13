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
import { parseIsoToMs } from '@/utils/quota';
import type { QuotaFileEntry } from './logic';
import type { QuotaCardState } from './providers';

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const WEEKLY_EXPIRING_SOON_MS = 24 * 60 * 60 * 1000;
const FIVE_HOUR_EXPIRING_SOON_MS = 90 * 60 * 1000;
const FIVE_HOUR_BOTTLENECK = 0.25;

/**
 * Tier priority (higher always sorts above lower within each provider group):
 * - 3: Usable right now (weekly > 0 and 5-hour > 0 or absent)
 * - 2: Blocked on 5-hour only (weekly > 0, 5-hour == 0)
 * - 1: Weekly exhausted (weekly == 0 — unusable even if 5-hour == 100%)
 * - 0: Unloaded, loading, error, or disabled
 */
export type SmartQuotaTier = 0 | 1 | 2 | 3;

export interface SmartQuotaSignal {
  tier: SmartQuotaTier;
  score: number;
  recoveryScore: number;
  weeklyRemaining: number | null;
  fiveHourRemaining: number | null;
  weeklyRemainingMs: number | null;
  fiveHourRemainingMs: number | null;
  expiringSoon: boolean;
  weeklyExhausted: boolean;
}

interface ExtractedCapacity {
  weeklyRemaining: number | null;
  weeklyResetAtMs: number | null;
  fiveHourRemaining: number | null;
  fiveHourResetAtMs: number | null;
  manualResetCredits: number;
}

const clampPercent = (value: number): number => Math.min(100, Math.max(0, Math.round(value)));
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const remainingFromUsed = (usedPercent: number | null | undefined): number | null => {
  if (typeof usedPercent !== 'number' || !Number.isFinite(usedPercent)) return null;
  return clampPercent(100 - usedPercent);
};

const remainingFromFraction = (fraction: number | null | undefined): number | null => {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return null;
  return clampPercent(fraction * 100);
};

const safeResetMs = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function extractCapacity(entry: QuotaFileEntry, quota: QuotaCardState | undefined): ExtractedCapacity {
  if (!quota || quota.status !== 'success') {
    return {
      weeklyRemaining: null,
      weeklyResetAtMs: null,
      fiveHourRemaining: null,
      fiveHourResetAtMs: null,
      manualResetCredits: 0,
    };
  }

  switch (entry.type) {
    case 'claude': {
      const state = quota as ClaudeQuotaState;
      const windows = state.windows ?? [];
      const weekly =
        windows.find((w) => w.id === 'seven-day') ??
        windows.find((w) => w.id === 'seven-day-fable') ??
        windows[0];
      const fiveHour = windows.find((w) => w.id === 'five-hour' && w !== weekly);
      return {
        weeklyRemaining: remainingFromUsed(weekly?.usedPercent),
        weeklyResetAtMs: safeResetMs(weekly?.resetAtMs),
        fiveHourRemaining: fiveHour ? remainingFromUsed(fiveHour.usedPercent) : null,
        fiveHourResetAtMs: fiveHour ? safeResetMs(fiveHour.resetAtMs) : null,
        manualResetCredits: 0,
      };
    }

    case 'codex': {
      const state = quota as CodexQuotaState;
      const windows = state.windows ?? [];
      const weekly =
        windows.find((w) => w.id === 'weekly' || w.id === 'monthly') ??
        windows.find((w) => (w.periodHours ?? 0) >= 168) ??
        windows[0];
      const fiveHour =
        windows.find((w) => w.id === 'five-hour' && w !== weekly) ??
        windows.find((w) => w !== weekly && (w.periodHours ?? 0) > 0 && (w.periodHours ?? 0) <= 24);
      const credits =
        state.rateLimitResetCreditsAvailableCount ??
        (Array.isArray(state.rateLimitResetCredits) ? state.rateLimitResetCredits.length : 0);
      return {
        weeklyRemaining: remainingFromUsed(weekly?.usedPercent),
        weeklyResetAtMs: safeResetMs(weekly?.resetAtMs),
        fiveHourRemaining: fiveHour ? remainingFromUsed(fiveHour.usedPercent) : null,
        fiveHourResetAtMs: fiveHour ? safeResetMs(fiveHour.resetAtMs) : null,
        manualResetCredits: Number.isFinite(credits) && credits > 0 ? credits : 0,
      };
    }

    case 'antigravity':
    case 'google-ultra':
    case 'plugin': {
      const state = quota as AntigravityQuotaState | GoogleUltraQuotaState | PluginQuotaState;
      const groups = state.groups ?? [];
      const fractions: number[] = [];
      const resets: number[] = [];
      for (const group of groups) {
        for (const b of group.buckets) {
          if (typeof b.remainingFraction === 'number' && Number.isFinite(b.remainingFraction)) {
            fractions.push(b.remainingFraction);
          }
          const ms =
            safeResetMs(b.resetAtMs) ?? (b.resetTime ? parseIsoToMs(b.resetTime) : null);
          if (ms !== null) resets.push(ms);
        }
      }
      resets.sort((a, b) => a - b);
      return {
        weeklyRemaining: fractions.length > 0 ? remainingFromFraction(Math.min(...fractions)) : null,
        weeklyResetAtMs: resets[0] ?? null,
        fiveHourRemaining: null,
        fiveHourResetAtMs: null,
        manualResetCredits: 0,
      };
    }

    case 'xai': {
      const state = quota as XaiQuotaState;
      const used = state.billing?.usagePercent ?? state.billing?.usedPercent ?? null;
      return {
        weeklyRemaining: remainingFromUsed(used),
        weeklyResetAtMs: safeResetMs(state.billing?.resetAtMs),
        fiveHourRemaining: null,
        fiveHourResetAtMs: null,
        manualResetCredits: 0,
      };
    }

    case 'kimi': {
      const state = quota as KimiQuotaState;
      const rows = state.rows ?? [];
      const toRem = (row: (typeof rows)[number] | undefined) =>
        row && row.limit > 0 ? clampPercent(((row.limit - row.used) / row.limit) * 100) : null;
      return {
        weeklyRemaining: toRem(rows[0]),
        weeklyResetAtMs: safeResetMs(rows[0]?.resetAtMs),
        fiveHourRemaining: rows[1] ? toRem(rows[1]) : null,
        fiveHourResetAtMs: rows[1] ? safeResetMs(rows[1].resetAtMs) : null,
        manualResetCredits: 0,
      };
    }

    case 'devin': {
      const state = quota as DevinQuotaState;
      const windows = state.windows ?? [];
      const toRem = (w: (typeof windows)[number] | undefined) =>
        w && typeof w.remainingPercent === 'number' && Number.isFinite(w.remainingPercent)
          ? clampPercent(w.remainingPercent)
          : null;
      return {
        weeklyRemaining: toRem(windows[0]),
        weeklyResetAtMs: safeResetMs(windows[0]?.resetAtMs),
        fiveHourRemaining: windows[1] ? toRem(windows[1]) : null,
        fiveHourResetAtMs: windows[1] ? safeResetMs(windows[1].resetAtMs) : null,
        manualResetCredits: 0,
      };
    }

    case 'copilot': {
      const state = quota as CopilotQuotaState;
      return {
        weeklyRemaining:
          state.data && Number.isFinite(state.data.percentRemaining)
            ? clampPercent(state.data.percentRemaining)
            : null,
        weeklyResetAtMs: null,
        fiveHourRemaining: null,
        fiveHourResetAtMs: null,
        manualResetCredits: 0,
      };
    }

    case 'meta': {
      const state = quota as MetaQuotaState;
      const windows = state.data?.windows ?? [];
      const weekly = windows.find((w) => w.id === 'weekly') ?? windows[0];
      const fiveHour = windows.find((w) => w !== weekly);
      return {
        weeklyRemaining: remainingFromUsed(weekly?.usedPercent),
        weeklyResetAtMs:
          typeof weekly?.resetAt === 'number' && Number.isFinite(weekly.resetAt)
            ? weekly.resetAt * 1000
            : null,
        fiveHourRemaining: fiveHour ? remainingFromUsed(fiveHour.usedPercent) : null,
        fiveHourResetAtMs:
          typeof fiveHour?.resetAt === 'number' && Number.isFinite(fiveHour.resetAt)
            ? fiveHour.resetAt * 1000
            : null,
        manualResetCredits: 0,
      };
    }
  }
}

/**
 * Evaluates a credential's token-maxing priority within its provider group:
 * - Weekly-exhausted (0%) accounts always sink to Tier 1, even if 5-hour is 100%.
 * - 5-hour-blocked accounts with remaining weekly capacity sit in Tier 2 (above weekly-exhausted).
 * - Usable accounts (Tier 3) prioritize high weekly remaining capacity, usable 5-hour runway,
 *   and strong "use-it-or-lose-it" urgency when either the weekly or 5-hour window expires soon.
 */
export function evaluateSmartQuota(
  entry: QuotaFileEntry,
  quota: QuotaCardState | undefined,
  nowMs: number
): SmartQuotaSignal {
  if (entry.file.disabled || !quota || quota.status !== 'success') {
    return {
      tier: 0,
      score: -1,
      recoveryScore: 0,
      weeklyRemaining: null,
      fiveHourRemaining: null,
      weeklyRemainingMs: null,
      fiveHourRemainingMs: null,
      expiringSoon: false,
      weeklyExhausted: false,
    };
  }

  const cap = extractCapacity(entry, quota);
  const { weeklyRemaining, fiveHourRemaining, manualResetCredits } = cap;

  const weeklyRemainingMs =
    cap.weeklyResetAtMs !== null && cap.weeklyResetAtMs > nowMs
      ? cap.weeklyResetAtMs - nowMs
      : null;
  const fiveHourRemainingMs =
    cap.fiveHourResetAtMs !== null && cap.fiveHourResetAtMs > nowMs
      ? cap.fiveHourResetAtMs - nowMs
      : null;

  if (weeklyRemaining === null) {
    return {
      tier: 0,
      score: -1,
      recoveryScore: 0,
      weeklyRemaining: null,
      fiveHourRemaining,
      weeklyRemainingMs,
      fiveHourRemainingMs,
      expiringSoon: false,
      weeklyExhausted: false,
    };
  }

  // Tier 1: Weekly limit exhausted (0% remaining) — unusable regardless of 5-hour remaining
  if (weeklyRemaining <= 0) {
    const recoveryScore =
      weeklyRemainingMs !== null ? clamp01(1 - weeklyRemainingMs / SEVEN_DAYS_MS) * 100 : 0;
    const creditBonus = Math.min(manualResetCredits, 5) * 0.5;
    return {
      tier: 1,
      score: 0,
      recoveryScore: recoveryScore + creditBonus,
      weeklyRemaining: 0,
      fiveHourRemaining,
      weeklyRemainingMs,
      fiveHourRemainingMs,
      expiringSoon: false,
      weeklyExhausted: true,
    };
  }

  // Tier 2: Blocked on 5-hour limit only, still has weekly capacity remaining
  if (fiveHourRemaining !== null && fiveHourRemaining <= 0) {
    const soonestFiveHourScore =
      fiveHourRemainingMs !== null ? clamp01(1 - fiveHourRemainingMs / FIVE_HOURS_MS) * 40 : 0;
    return {
      tier: 2,
      score: 0,
      recoveryScore: weeklyRemaining * 0.6 + soonestFiveHourScore,
      weeklyRemaining,
      fiveHourRemaining: 0,
      weeklyRemainingMs,
      fiveHourRemainingMs,
      expiringSoon: false,
      weeklyExhausted: false,
    };
  }

  // Tier 3: Active & usable right now — rank for maximum token throughput before resets
  const w = weeklyRemaining / 100;
  const h = (fiveHourRemaining ?? weeklyRemaining) / 100;

  const weeklyBase = 65 * w;
  const fiveHourBase = 25 * h;

  let weeklyExpiryBonus = 0;
  if (weeklyRemainingMs !== null && weeklyRemainingMs < SEVEN_DAYS_MS) {
    const pW = clamp01(1 - weeklyRemainingMs / SEVEN_DAYS_MS);
    weeklyExpiryBonus = 35 * w * pW * pW;
  }

  let fiveHourExpiryBonus = 0;
  if (
    fiveHourRemaining !== null &&
    fiveHourRemainingMs !== null &&
    fiveHourRemainingMs < FIVE_HOURS_MS
  ) {
    const pH = clamp01(1 - fiveHourRemainingMs / FIVE_HOURS_MS);
    fiveHourExpiryBonus = 18 * Math.sqrt(h) * (0.35 + 0.65 * w) * pH * pH;
  }

  const manualBonus = Math.min(manualResetCredits, 3) * 1.5;

  // Smooth bottleneck gate: below 25% 5-hour remaining, immediate runway sharply limits
  // usable throughput before hitting a 429 cooldown.
  const runwayFactor =
    fiveHourRemaining === null || h >= FIVE_HOUR_BOTTLENECK
      ? 1
      : Math.pow(h / FIVE_HOUR_BOTTLENECK, 1.25);

  const weeklyExpiringSoon =
    weeklyRemainingMs !== null &&
    weeklyRemainingMs <= WEEKLY_EXPIRING_SOON_MS &&
    weeklyRemaining >= 15;
  const fiveHourExpiringSoon =
    fiveHourRemaining !== null &&
    fiveHourRemainingMs !== null &&
    fiveHourRemainingMs <= FIVE_HOUR_EXPIRING_SOON_MS &&
    fiveHourRemaining >= 10;

  return {
    tier: 3,
    score: (weeklyBase + fiveHourBase + weeklyExpiryBonus + fiveHourExpiryBonus) * runwayFactor + manualBonus,
    recoveryScore: 0,
    weeklyRemaining,
    fiveHourRemaining,
    weeklyRemainingMs,
    fiveHourRemainingMs,
    expiringSoon: weeklyExpiringSoon || fiveHourExpiringSoon,
    weeklyExhausted: false,
  };
}
