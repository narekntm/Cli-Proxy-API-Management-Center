import { describe, expect, test } from 'bun:test';
import type { TFunction } from 'i18next';
import type { AntigravityQuotaState, ClaudeQuotaState, CodexQuotaState } from '@/types';
import {
  buildProviderLedgerSummaries,
  computeLedgerPacePercent,
  extractLedgerRow,
  formatLedgerCountdown,
  maskEmailText,
} from '@/features/quota/ledgerModel';
import { buildClaudeQuotaFallbackFromSignals } from '@/features/quota/providers/claude/data';
import type { QuotaFileEntry } from '@/features/quota/logic';
import type { QuotaCardState } from '@/features/quota/providers';

const t = ((key: string) => key) as unknown as TFunction;

describe('maskEmailText', () => {
  test('masks email addresses inside plain emails and filenames while preserving custom notes', () => {
    expect(maskEmailText('alice.dev@example.com')).toBe('a•••@e•••.com');
    expect(maskEmailText('claude-alice.dev@example.com.json')).toBe('claude-a•••@e•••.com.json');
    expect(maskEmailText('codex-a1b2c3d4-alice.dev@example.com-plus.json')).toBe(
      'codex-a1b2c3d4-a•••@e•••.com-plus.json'
    );
    expect(maskEmailText('Team Seat Alpha')).toBe('Team Seat Alpha');
  });
});

describe('extractLedgerRow and buildProviderLedgerSummaries', () => {
  test('orders Claude 7-day overall first, 5-hour second, and model-scoped Fable 5 third with apples-to-apples pool sum', () => {
    const now = Date.UTC(2026, 11, 6, 10, 0, 0);
    const entries: QuotaFileEntry[] = [
      { type: 'claude', file: { name: 'a.json', type: 'claude', email: 'a@example.com' } },
      { type: 'claude', file: { name: 'b.json', type: 'claude', email: 'b@example.com' } },
    ];
    const quotas = new Map<string, QuotaCardState>([
      [
        'a.json',
        {
          status: 'success',
          windows: [
            {
              id: 'five-hour',
              label: '5-hour limit',
              usedPercent: 0,
              resetLabel: '-',
              resetAtMs: null,
            },
            {
              id: 'seven-day',
              label: '7-day limit',
              usedPercent: 21,
              resetLabel: '12/13, 13:00',
              resetAtMs: now + 86_400_000,
            },
            {
              id: 'seven-day-fable',
              label: '7-day Fable 5',
              usedPercent: 42,
              resetLabel: '12/13, 13:00',
              resetAtMs: now + 86_400_000,
            },
          ],
        } as ClaudeQuotaState,
      ],
      [
        'b.json',
        {
          status: 'success',
          windows: [
            {
              id: 'five-hour',
              label: '5-hour limit',
              usedPercent: 1,
              resetLabel: '12/06, 15:00',
              resetAtMs: now + 10_800_000,
            },
            {
              id: 'seven-day',
              label: '7-day limit',
              usedPercent: 25,
              resetLabel: '12/12, 23:00',
              resetAtMs: now + 43_200_000,
            },
          ],
        } as ClaudeQuotaState,
      ],
    ]);

    const rowA = extractLedgerRow(entries[0], quotas.get('a.json'), t);
    expect(rowA.windows.map((w) => [w.id, w.remainingPercent, Boolean(w.muted)])).toEqual([
      ['seven-day', 79, false],
      ['five-hour', 100, false],
      ['seven-day-fable', 58, false],
    ]);

    const summaries = buildProviderLedgerSummaries(entries, (e) => quotas.get(e.file.name), now, t);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      type: 'claude',
      credentialCount: 2,
      loadedCount: 2,
      metricLabel: '7-day limit',
      totalRemainingPercent: 154,
      maxPercent: 200,
      soonestResetAtMs: now + 43_200_000,
      secondarySummary: {
        label: '7-day Fable 5',
        totalRemainingPercent: 58,
        maxPercent: 100,
      },
    });
  });

  test('extracts Codex weekly, 5-hour, and manual reset credits accurately', () => {
    const now = Date.UTC(2026, 11, 6, 10, 0, 0);
    const entry: QuotaFileEntry = {
      type: 'codex',
      file: { name: 'team seat alpha.json', type: 'codex', note: 'Team Seat Alpha', email: 'alice@example.dev' },
    };
    const quota: CodexQuotaState = {
      status: 'success',
      planType: 'team',
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [
        {
          id: 'c1',
          status: 'available',
          grantedAt: '2026-12-01T00:00:00Z',
          expiresAt: '2026-12-20T00:00:00Z',
        },
      ],
      windows: [
        {
          id: 'five-hour',
          label: '5-hour limit',
          usedPercent: 43,
          resetLabel: '12/06, 18:26',
          resetAtMs: now + 14_400_000,
        },
        {
          id: 'weekly',
          label: 'Weekly limit',
          usedPercent: 83,
          resetLabel: '12/10, 12:38',
          resetAtMs: now + 172_800_000,
        },
      ],
    };

    const row = extractLedgerRow(entry, quota, t);
    expect(row.windows.map((w) => [w.id, w.remainingPercent])).toEqual([
      ['weekly', 17],
      ['five-hour', 57],
    ]);
    expect(row.manualResets?.availableCount).toBe(2);
    expect(row.manualResets?.nextResetAtMs).toBe(Date.UTC(2026, 11, 20, 0, 0, 0));
  });

  test('extracts Antigravity group remaining percentages cleanly', () => {
    const now = Date.UTC(2026, 11, 6, 10, 0, 0);
    const entry: QuotaFileEntry = {
      type: 'antigravity',
      file: { name: 'ag.json', type: 'antigravity' },
    };
    const quota: AntigravityQuotaState = {
      status: 'success',
      groups: [
        {
          id: 'gemini',
          label: 'Gemini',
          buckets: [
            { id: 'b1', label: 'Flash', remainingFraction: 0.8, resetAtMs: now + 3_600_000 },
            { id: 'b2', label: 'Pro', remainingFraction: 0.65, resetAtMs: now + 7_200_000 },
          ],
        },
      ],
    };

    const row = extractLedgerRow(entry, quota, t);
    expect(row.windows).toEqual([
      expect.objectContaining({
        id: 'gemini',
        label: 'Gemini',
        remainingPercent: 65,
        resetAtMs: now + 3_600_000,
      }),
    ]);
  });

  test('reconstructs Claude quota from passive credential signals on 429 and projects elapsed resets', () => {
    const now = Date.UTC(2026, 11, 7, 12, 30, 0);
    const future7d = Math.floor((now + 48 * 3600_000) / 1000);
    const past5h = Math.floor((now - 10 * 60_000) / 1000);
    const data = buildClaudeQuotaFallbackFromSignals(
      {
        name: 'claude-max.json',
        provider: 'claude',
        rate_limit_tier: 'default_claude_max_5x',
        organization_type: 'claude_max',
        quota: {
          observed_at: new Date(now - 2 * 3600_000).toISOString(),
          signals: {
            'Anthropic-Ratelimit-Unified-5h-Utilization': '0.45',
            'Anthropic-Ratelimit-Unified-5h-Reset': String(past5h),
            'Anthropic-Ratelimit-Unified-7d-Utilization': '0.22',
            'Anthropic-Ratelimit-Unified-7d-Reset': String(future7d),
          },
        },
      },
      t,
      now
    );

    expect(data).not.toBeNull();
    expect(data?.planType).toBe('plan_max5');
    const w5h = data?.windows.find((w) => w.id === 'five-hour');
    const w7d = data?.windows.find((w) => w.id === 'seven-day');
    expect(w5h?.usedPercent).toBe(0);
    expect(w7d?.usedPercent).toBe(22);
  });

  test('weights Claude Max (5x), Ultra (10x), and Pro (1x) proportionally in pool summary', () => {
    const now = Date.UTC(2026, 11, 9, 16, 0, 0);
    const entries: QuotaFileEntry[] = [
      {
        type: 'claude',
        file: {
          name: 'claude-max5.json',
          type: 'claude',
          note: 'Claude Max 5x',
          rate_limit_tier: 'default_claude_max_5x',
          organization_type: 'claude_max',
        },
      },
      {
        type: 'claude',
        file: {
          name: 'claude-pro.json',
          type: 'claude',
          note: 'Claude Pro',
          organization_type: 'claude_pro',
        },
      },
    ];
    const quotas = new Map<string, QuotaCardState>([
      [
        'claude-max5.json',
        {
          status: 'success',
          planType: 'plan_max5',
          windows: [
            {
              id: 'seven-day',
              label: 'Weekly limit',
              usedPercent: 62,
              resetLabel: '12/14, 18:00',
              resetAtMs: now + 4 * 86_400_000,
            },
            {
              id: 'five-hour',
              label: '5-hour limit',
              usedPercent: 29,
              resetLabel: '12/09, 23:40',
              resetAtMs: now + 3 * 3_600_000,
            },
            {
              id: 'seven-day-fable',
              label: 'Weekly Fable 5 limit',
              usedPercent: 39,
              resetLabel: '12/14, 18:00',
              resetAtMs: now + 4 * 86_400_000,
            },
          ],
        } as ClaudeQuotaState,
      ],
      [
        'claude-pro.json',
        {
          status: 'success',
          planType: 'plan_pro',
          windows: [
            {
              id: 'seven-day',
              label: 'Weekly limit',
              usedPercent: 100,
              resetLabel: '12/10, 14:00',
              resetAtMs: now + 18 * 3_600_000,
            },
            {
              id: 'five-hour',
              label: '5-hour limit',
              usedPercent: 100,
              resetLabel: '-',
              resetAtMs: null,
            },
          ],
        } as ClaudeQuotaState,
      ],
    ]);

    const summaries = buildProviderLedgerSummaries(entries, (e) => quotas.get(e.file.name), now, t);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      type: 'claude',
      totalRemainingPercent: 190,
      maxPercent: 600,
      weightedRemainingPercent: 32,
      hasWeightedTiers: true,
      secondarySummary: {
        label: 'Weekly Fable 5 limit',
        totalRemainingPercent: 61,
        maxPercent: 100,
      },
    });
    expect(summaries[0].segments.map((s) => [s.label, s.weight, s.remainingPercent])).toEqual([
      ['Claude Max 5x', 5, 38],
      ['Claude Pro', 1, 0],
    ]);

    // Also resolves Ultra (raw tier max_20x) from the file before quota.planType loads
    const max20Entries: QuotaFileEntry[] = [
      {
        type: 'claude',
        file: {
          name: 'claude-max20.json',
          type: 'claude',
          rate_limit_tier: 'default_claude_max_20x',
        },
      },
    ];
    const max20Summary = buildProviderLedgerSummaries(max20Entries, () => undefined, now, t)[0];
    expect(max20Summary.maxPercent).toBe(1000);
    expect(max20Summary.segments[0].weight).toBe(10);
  });

  test('uses measured seat capacity, counts only enabled seats, and totals the usage left', () => {
    const now = Date.UTC(2026, 11, 22, 0, 0, 0);
    const seat = (name: string, tier: string, disabled = false): QuotaFileEntry => ({
      type: 'claude',
      file: { name, type: 'claude', note: name, rate_limit_tier: tier, disabled },
    });
    const entries = [
      seat('ultra', 'default_claude_max_20x'),
      seat('max', 'default_claude_max_5x'),
      seat('old-pro', 'default_claude_ai', true),
    ];
    const used: Record<string, number> = { ultra: 75, max: 0 };
    const getQuota = (entry: QuotaFileEntry): QuotaCardState | undefined =>
      entry.file.name in used
        ? ({
            status: 'success',
            windows: [
              {
                id: 'seven-day',
                label: 'Weekly limit',
                usedPercent: used[entry.file.name],
                resetLabel: '-',
                resetAtMs: now + 86_400_000,
              },
            ],
          } as ClaudeQuotaState)
        : undefined;
    const ultra = { usd: 2600, tokens: 7e9, weight: 10.6, usageMultiplier: 2 };
    const max = { usd: 1000, tokens: 3e9, weight: 4.4, usageMultiplier: 2 };

    const [measured] = buildProviderLedgerSummaries(
      entries,
      getQuota,
      now,
      t,
      new Map([
        ['ultra', ultra],
        ['max', max],
      ])
    );
    expect(measured.credentialCount).toBe(2);
    expect(measured.segments.map((s) => s.weight)).toEqual([10.6, 4.4]);
    expect(measured.maxPercent).toBe(1500);
    // A quarter of Ultra plus all of Max, doubled while usage counts half
    expect(measured.remainingValue).toEqual({ usd: 3300, tokens: 9.5e9 });

    // One seat without a figure: published plan ratios for the whole pool, and no value claim
    const [fallback] = buildProviderLedgerSummaries(
      entries,
      getQuota,
      now,
      t,
      new Map([['ultra', ultra]])
    );
    expect(fallback.segments.map((s) => s.weight)).toEqual([10, 5]);
    expect(fallback.remainingValue).toBeNull();
  });

  test('clamps and dims 5-hour window to 0% with weekly reset when weekly limit is exhausted', () => {
    const now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const weeklyReset = now + (3 * 24 + 18) * 3_600_000;
    const fiveHourReset = now + 4 * 3_600_000;

    const codexEntry: QuotaFileEntry = {
      type: 'codex',
      file: { name: 'seat-done.json', type: 'codex' },
    };
    const codexQuota: CodexQuotaState = {
      status: 'success',
      planType: 'team',
      windows: [
        { id: 'weekly', label: 'Weekly limit', usedPercent: 100, resetLabel: '12/19, 11:12', resetAtMs: weeklyReset },
        { id: 'five-hour', label: '5-hour limit', usedPercent: 0, resetLabel: '12/15, 21:23', resetAtMs: fiveHourReset },
      ],
    };
    const codexRow = extractLedgerRow(codexEntry, codexQuota, t);
    const codex5h = codexRow.windows.find((w) => w.id === 'five-hour')!;
    expect(codex5h.remainingPercent).toBe(0);
    expect(codex5h.blockedByWeekly).toBe(true);
    expect(codex5h.muted).toBe(true);
    expect(codex5h.resetAtMs).toBe(weeklyReset);
    expect(codex5h.resetLabel).toBe('12/19, 11:12');
    expect(computeLedgerPacePercent(codex5h, now)).toBeNull();

    const claudeEntry: QuotaFileEntry = {
      type: 'claude',
      file: { name: 'claude-done.json', type: 'claude' },
    };
    const claudeQuota: ClaudeQuotaState = {
      status: 'success',
      windows: [
        { id: 'seven-day', label: 'Weekly limit', usedPercent: 100, resetLabel: '12/22, 14:00', resetAtMs: weeklyReset },
        { id: 'five-hour', label: '5-hour limit', usedPercent: 10, resetLabel: '12/15, 17:00', resetAtMs: fiveHourReset },
      ],
    };
    const claude5h = extractLedgerRow(claudeEntry, claudeQuota, t).windows.find((w) => w.id === 'five-hour')!;
    expect(claude5h.remainingPercent).toBe(0);
    expect(claude5h.blockedByWeekly).toBe(true);
    expect(claude5h.resetAtMs).toBe(weeklyReset);
  });

  test('formats exact two-unit countdowns and computes remaining-time pace tick', () => {
    const now = Date.UTC(2026, 11, 15, 12, 0, 0);
    expect(formatLedgerCountdown(now + (6 * 24 + 21) * 3_600_000, now)).toBe('in 6d 21h');
    expect(formatLedgerCountdown(now + 3 * 24 * 3_600_000, now)).toBe('in 3d');
    expect(formatLedgerCountdown(now + (4 * 60 + 36) * 60_000, now)).toBe('in 4h 36m');
    expect(formatLedgerCountdown(now + 2 * 3_600_000, now)).toBe('in 2h');
    expect(formatLedgerCountdown(now + 26 * 60_000, now)).toBe('in 26m');
    expect(formatLedgerCountdown(now + 30_000, now)).toBe('in <1m');
    expect(formatLedgerCountdown(now - 1000, now)).toBeNull();

    expect(
      computeLedgerPacePercent(
        {
          id: 'five-hour',
          label: '5-hour limit',
          remainingPercent: 40,
          resetAtMs: now + 2.5 * 3_600_000,
          resetLabel: '12/15, 14:30',
          windowDurationMs: 5 * 3_600_000,
        },
        now
      )
    ).toBe(50);
  });
});
