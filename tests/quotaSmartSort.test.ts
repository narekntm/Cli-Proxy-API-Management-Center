import { describe, expect, test } from 'bun:test';
import { sortQuotaEntries, type QuotaFileEntry } from '@/features/quota/logic';
import { evaluateSmartQuota } from '@/features/quota/smartSort';
import type { QuotaCardState } from '@/features/quota/providers';
import type { AuthFileItem, ClaudeQuotaState, CodexQuotaState } from '@/types';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 6, 18, 0, 0);

const codexEntry = (name: string): QuotaFileEntry => ({
  type: 'codex',
  file: { name, provider: 'codex', type: 'codex' } as AuthFileItem,
});

const claudeEntry = (name: string): QuotaFileEntry => ({
  type: 'claude',
  file: { name, provider: 'claude', type: 'claude' } as AuthFileItem,
});

const codexQuota = (params: {
  weeklyRemaining: number;
  fiveHourRemaining: number;
  weeklyResetInMs?: number | null;
  fiveHourResetInMs?: number | null;
  manualCredits?: number;
}): CodexQuotaState => ({
  status: 'success',
  planType: 'team',
  rateLimitResetCreditsAvailableCount: params.manualCredits ?? 0,
  windows: [
    {
      id: 'weekly',
      label: 'Weekly limit',
      usedPercent: 100 - params.weeklyRemaining,
      resetLabel: '-',
      resetAtMs: params.weeklyResetInMs != null ? NOW + params.weeklyResetInMs : null,
    },
    {
      id: 'five-hour',
      label: '5-hour limit',
      usedPercent: 100 - params.fiveHourRemaining,
      resetLabel: '-',
      resetAtMs: params.fiveHourResetInMs != null ? NOW + params.fiveHourResetInMs : null,
    },
  ],
});

const claudeQuota = (params: {
  fableRemaining: number;
  fiveHourRemaining: number;
  weeklyResetInMs?: number | null;
  fiveHourResetInMs?: number | null;
}): ClaudeQuotaState => ({
  status: 'success',
  windows: [
    {
      id: 'seven-day-fable',
      label: '7-day Fable 5',
      usedPercent: 100 - params.fableRemaining,
      resetLabel: '-',
      resetAtMs: params.weeklyResetInMs != null ? NOW + params.weeklyResetInMs : null,
    },
    {
      id: 'five-hour',
      label: '5-hour limit',
      usedPercent: 100 - params.fiveHourRemaining,
      resetLabel: '-',
      resetAtMs: params.fiveHourResetInMs != null ? NOW + params.fiveHourResetInMs : null,
    },
  ],
});

describe('Smart capacity sorting (evaluateSmartQuota + sortQuotaEntries)', () => {
  test('sinks weekly-0% accounts to the bottom even when 5-hour limit is 100%', () => {
    const entries = [
      codexEntry('seat-a-weekly-0'),
      codexEntry('seat-b-weekly-0'),
      codexEntry('plus-5h-0'),
      codexEntry('seat-c-usable'),
      codexEntry('seat-d-fresh'),
    ];
    const quotas = new Map<string, QuotaCardState>([
      ['seat-a-weekly-0', codexQuota({ weeklyRemaining: 0, fiveHourRemaining: 100, weeklyResetInMs: 88 * HOUR })],
      ['seat-b-weekly-0', codexQuota({ weeklyRemaining: 0, fiveHourRemaining: 100, weeklyResetInMs: 95 * HOUR })],
      ['plus-5h-0', codexQuota({ weeklyRemaining: 85, fiveHourRemaining: 0, weeklyResetInMs: 5 * DAY, fiveHourResetInMs: 3 * HOUR })],
      ['seat-c-usable', codexQuota({ weeklyRemaining: 70, fiveHourRemaining: 40, weeklyResetInMs: 5 * DAY, fiveHourResetInMs: 3 * HOUR })],
      ['seat-d-fresh', codexQuota({ weeklyRemaining: 98, fiveHourRemaining: 95, weeklyResetInMs: 6 * DAY, fiveHourResetInMs: 4 * HOUR })],
    ]);

    const sorted = sortQuotaEntries(
      entries,
      'smart',
      () => null,
      (e) => evaluateSmartQuota(e, quotas.get(e.file.name), NOW)
    );

    expect(sorted.map((e) => e.file.name)).toEqual([
      'seat-d-fresh',    // Tier 3: almost untouched weekly + high 5h -> #1
      'seat-c-usable',   // Tier 3: usable
      'plus-5h-0',       // Tier 2: 5h blocked only (85% weekly left)
      'seat-a-weekly-0', // Tier 1: weekly 0%, resets sooner (88h)
      'seat-b-weekly-0', // Tier 1: weekly 0%, resets later (95h)
    ]);

    expect(evaluateSmartQuota(entries[0], quotas.get('seat-a-weekly-0'), NOW).weeklyExhausted).toBe(true);
    expect(evaluateSmartQuota(entries[2], quotas.get('plus-5h-0'), NOW).tier).toBe(2);
  });

  test('prioritizes short 5-hour + big weekly ahead of small weekly + big 5-hour', () => {
    const entries = [
      codexEntry('small-weekly-big-5h'),
      codexEntry('big-weekly-short-5h'),
    ];
    const quotas = new Map<string, QuotaCardState>([
      ['small-weekly-big-5h', codexQuota({ weeklyRemaining: 35, fiveHourRemaining: 95, weeklyResetInMs: 5 * DAY, fiveHourResetInMs: 4 * HOUR })],
      ['big-weekly-short-5h', codexQuota({ weeklyRemaining: 95, fiveHourRemaining: 25, weeklyResetInMs: 5 * DAY, fiveHourResetInMs: 2 * HOUR })],
    ]);

    const sorted = sortQuotaEntries(
      entries,
      'smart',
      () => null,
      (e) => evaluateSmartQuota(e, quotas.get(e.file.name), NOW)
    );

    expect(sorted.map((e) => e.file.name)).toEqual([
      'big-weekly-short-5h',
      'small-weekly-big-5h',
    ]);
  });

  test('sharply damps critically low 5-hour seats (e.g. 3%) below healthy seats and scores exhausted tiers as 0', () => {
    const entries = [
      codexEntry('seat-low-5h'),
      codexEntry('seat-healthy'),
      codexEntry('seat-exhausted'),
    ];
    const quotas = new Map<string, QuotaCardState>([
      ['seat-low-5h', codexQuota({ weeklyRemaining: 69, fiveHourRemaining: 3, weeklyResetInMs: 6 * DAY, fiveHourResetInMs: 3 * HOUR })],
      ['seat-healthy', codexQuota({ weeklyRemaining: 78, fiveHourRemaining: 54, weeklyResetInMs: 6 * DAY, fiveHourResetInMs: 3 * HOUR })],
      ['seat-exhausted', codexQuota({ weeklyRemaining: 0, fiveHourRemaining: 100, weeklyResetInMs: 3 * DAY })],
    ]);

    const sorted = sortQuotaEntries(
      entries,
      'smart',
      () => null,
      (e) => evaluateSmartQuota(e, quotas.get(e.file.name), NOW)
    );

    expect(sorted.map((e) => e.file.name)).toEqual([
      'seat-healthy',
      'seat-low-5h',
      'seat-exhausted',
    ]);
    expect(evaluateSmartQuota(entries[0], quotas.get('seat-low-5h'), NOW).score).toBeLessThan(6);
    expect(evaluateSmartQuota(entries[2], quotas.get('seat-exhausted'), NOW).score).toBe(0);
  });

  test('boosts accounts whose weekly or 5-hour limit is expiring soon with remaining capacity', () => {
    const entries = [
      codexEntry('fresh-far-reset'),
      codexEntry('weekly-expiring-6h'),
      codexEntry('five-hour-expiring-30m'),
      codexEntry('same-weekly-far-5h'),
    ];
    const quotas = new Map<string, QuotaCardState>([
      ['fresh-far-reset', codexQuota({ weeklyRemaining: 95, fiveHourRemaining: 95, weeklyResetInMs: 6.8 * DAY, fiveHourResetInMs: 4.8 * HOUR })],
      ['weekly-expiring-6h', codexQuota({ weeklyRemaining: 80, fiveHourRemaining: 85, weeklyResetInMs: 6 * HOUR, fiveHourResetInMs: 3 * HOUR })],
      ['five-hour-expiring-30m', codexQuota({ weeklyRemaining: 85, fiveHourRemaining: 50, weeklyResetInMs: 5 * DAY, fiveHourResetInMs: 0.5 * HOUR })],
      ['same-weekly-far-5h', codexQuota({ weeklyRemaining: 85, fiveHourRemaining: 60, weeklyResetInMs: 5 * DAY, fiveHourResetInMs: 4.5 * HOUR })],
    ]);

    const sorted = sortQuotaEntries(
      entries,
      'smart',
      () => null,
      (e) => evaluateSmartQuota(e, quotas.get(e.file.name), NOW)
    );

    expect(sorted.map((e) => e.file.name)).toEqual([
      'weekly-expiring-6h',     // 80% weekly vanishing in 6h -> #1!
      'fresh-far-reset',        // 95%/95% fresh capacity
      'five-hour-expiring-30m', // 50% 5h resetting in 30m beats 60% 5h resetting in 4.5h!
      'same-weekly-far-5h',
    ]);

    expect(evaluateSmartQuota(entries[1], quotas.get('weekly-expiring-6h'), NOW).expiringSoon).toBe(true);
    expect(evaluateSmartQuota(entries[2], quotas.get('five-hour-expiring-30m'), NOW).expiringSoon).toBe(true);
    expect(evaluateSmartQuota(entries[0], quotas.get('fresh-far-reset'), NOW).expiringSoon).toBe(false);
  });

  test('sorts independently within Claude and Codex groups while preserving group boundaries', () => {
    const entries = [
      claudeEntry('claude-exhausted'),
      claudeEntry('claude-high'),
      codexEntry('codex-exhausted'),
      codexEntry('codex-high'),
    ];
    const quotas = new Map<string, QuotaCardState>([
      ['claude-exhausted', claudeQuota({ fableRemaining: 0, fiveHourRemaining: 100, weeklyResetInMs: 2 * DAY })],
      ['claude-high', claudeQuota({ fableRemaining: 85, fiveHourRemaining: 90, weeklyResetInMs: 4 * DAY })],
      ['codex-exhausted', codexQuota({ weeklyRemaining: 0, fiveHourRemaining: 100, weeklyResetInMs: 2 * DAY })],
      ['codex-high', codexQuota({ weeklyRemaining: 90, fiveHourRemaining: 80, weeklyResetInMs: 5 * DAY })],
    ]);

    const sorted = sortQuotaEntries(
      entries,
      'smart',
      () => null,
      (e) => evaluateSmartQuota(e, quotas.get(e.file.name), NOW)
    );

    expect(sorted.map((e) => e.file.name)).toEqual([
      'claude-high',
      'claude-exhausted',
      'codex-high',
      'codex-exhausted',
    ]);
  });
});
