import { describe, expect, test } from 'bun:test';
import type { TFunction } from 'i18next';
import type { AntigravityQuotaState, ClaudeQuotaState, CodexQuotaState } from '@/types';
import {
  buildProviderLedgerSummaries,
  extractLedgerRow,
  maskEmailText,
} from '@/features/quota/ledgerModel';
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
  test('orders Claude Fable 5 first, 5-hour second, and muted 7-day third with pool sum', () => {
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
            {
              id: 'seven-day-fable',
              label: '7-day Fable 5',
              usedPercent: 49,
              resetLabel: '12/12, 23:00',
              resetAtMs: now + 43_200_000,
            },
          ],
        } as ClaudeQuotaState,
      ],
    ]);

    const rowA = extractLedgerRow(entries[0], quotas.get('a.json'), t);
    expect(rowA.windows.map((w) => [w.id, w.remainingPercent, Boolean(w.muted)])).toEqual([
      ['seven-day-fable', 58, false],
      ['five-hour', 100, false],
      ['seven-day', 79, true],
    ]);

    const summaries = buildProviderLedgerSummaries(entries, (e) => quotas.get(e.file.name), now, t);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      type: 'claude',
      credentialCount: 2,
      loadedCount: 2,
      metricLabel: '7-day Fable 5',
      totalRemainingPercent: 109,
      maxPercent: 200,
      soonestResetAtMs: now + 43_200_000,
      secondarySummary: {
        label: '7-day limit',
        totalRemainingPercent: 154,
        maxPercent: 200,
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
});
