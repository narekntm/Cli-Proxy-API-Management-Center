import { describe, expect, test } from 'bun:test';
import {
  buildCostTypeSegments,
  buildHeatmap,
  computeChange,
  computeChartGeometry,
  formatChange,
  formatDurationMs,
  formatPercent,
  formatPlanBadge,
  formatProviderLabel,
  formatTokensCompact,
  formatUsd,
  formatUsdAxisTick,
  formatUsdCompact,
  getCoveredDays,
  getProviderColor,
  groupErrors,
} from '@/features/analytics/analyticsModel';
import { resolveCollectorBaseUrl } from '@/services/api/analytics';
import type { AnalyticsSeriesPoint } from '@/services/api/analytics';

describe('analyticsModel formatting', () => {
  test('formats USD values cleanly across scales', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(0.0023)).toBe('$0.0023');
    expect(formatUsd(4.5)).toBe('$4.50');
    expect(formatUsd(2422.97)).toBe('$2,422.97');

    expect(formatUsdCompact(0)).toBe('$0');
    expect(formatUsdCompact(22524.78)).toBe('$22.5K');
    expect(formatUsdCompact(1450)).toBe('$1.45K');
    expect(formatUsdCompact(125.4)).toBe('$125');

    expect(formatUsdAxisTick(0, 200)).toBe('$0');
    expect(formatUsdAxisTick(50, 200)).toBe('$50');
    expect(formatUsdAxisTick(150, 200)).toBe('$150');
    expect(formatUsdAxisTick(1500, 2000)).toBe('$1.5K');
  });

  test('formats compact tokens, percentages, and durations', () => {
    expect(formatTokensCompact(0)).toBe('0');
    expect(formatTokensCompact(950)).toBe('950');
    expect(formatTokensCompact(246_913)).toBe('247K');
    expect(formatTokensCompact(97_300_000)).toBe('97.3M');
    expect(formatTokensCompact(9_519_709_489)).toBe('9.52B');

    expect(formatPercent(0.9827)).toBe('98.3%');
    expect(formatPercent(0)).toBe('0%');

    expect(formatDurationMs(0)).toBe('—');
    expect(formatDurationMs(420)).toBe('420ms');
    expect(formatDurationMs(7619)).toBe('7.6s');
    expect(formatDurationMs(74_000)).toBe('1m 14s');
  });

  test('compares with the previous period only when there is one', () => {
    expect(computeChange(150, 100)).toBe(0.5);
    expect(computeChange(150, 0)).toBeNull();
    expect(computeChange(150, undefined)).toBeNull();

    expect(formatChange(0.483)).toBe('+48%');
    expect(formatChange(-0.4)).toBe('−40%');
    expect(formatChange(0.001)).toBe('±0%');
    expect(formatChange(13.2)).toBe('14×');
  });

  test('averages over recorded days, not over the whole range', () => {
    const now = Date.UTC(2026, 11, 22);
    const day = 86_400_000;
    expect(getCoveredDays('30d', now - 90 * day, now)).toBe(30);
    expect(getCoveredDays('30d', now - 12 * day, now)).toBe(12);
    expect(getCoveredDays('all', now - 90 * day, now)).toBe(90);
    // Never extrapolate a daily average from a fraction of a day
    expect(getCoveredDays('24h', now - day / 4, now)).toBe(1);
    expect(getCoveredDays('all', null, now)).toBe(1);
  });

  test('groups error statuses by meaning', () => {
    expect(
      groupErrors([
        { statusCode: 429, count: 20 },
        { statusCode: 502, count: 15 },
        { statusCode: 500, count: 10 },
        { statusCode: 499, count: 3 },
        { statusCode: 504, count: 2 },
        { statusCode: 403, count: 1 },
      ])
    ).toEqual([
      { kind: 'server', count: 25 },
      { kind: 'rate_limited', count: 20 },
      { kind: 'cancelled', count: 3 },
      { kind: 'timeout', count: 2 },
      { kind: 'auth', count: 1 },
    ]);
  });

  test('lays activity out Monday first and scales it to the busiest hour', () => {
    const cell = (weekday: number, hour: number, cost: number, requests: number) => ({
      weekday,
      hour,
      cost,
      requests,
      tokens: 0,
      cacheSavings: 0,
    });
    const activity = [cell(0, 23, 100, 1), cell(1, 9, 1, 50)];
    const { rows, peak } = buildHeatmap(activity, 'cost');
    expect(rows).toHaveLength(7);
    expect(rows.every((row) => row.length === 24)).toBe(true);
    expect(rows[0][9]).toEqual({ weekday: 1, hour: 9, value: 1, level: 1 });
    expect(rows[6][23]).toEqual({ weekday: 0, hour: 23, value: 100, level: 5 });
    expect(rows[3][12].level).toBe(0);
    expect(peak).toMatchObject({ weekday: 0, hour: 23 });

    expect(buildHeatmap(activity, 'health').peak).toMatchObject({ weekday: 1, hour: 9 });
    expect(buildHeatmap([], 'cost').peak).toBeNull();
  });

  test('builds cost-by-type segments summing to 100%', () => {
    const segs = buildCostTypeSegments({
      input: 20,
      cacheRead: 50,
      cacheWrite: 15,
      output: 10,
      reasoning: 5,
    });
    expect(segs.length).toBe(5);
    const totalShare = segs.reduce((acc, s) => acc + s.share, 0);
    expect(totalShare).toBeCloseTo(1, 6);
    expect(segs.find((s) => s.key === 'cacheRead')?.share).toBeCloseTo(0.5, 6);
  });

  test('computes smooth monotone chart geometry with per-provider scaling in multi-provider mode', () => {
    const series: AnalyticsSeriesPoint[] = [
      {
        bucket: '2026-12-03',
        label: 'Dec 3',
        cost: 10,
        tokens: 20_000_000,
        requests: 30,
        failedRequests: 0,
        cacheRead: 18_000_000,
        cacheWrite: 500_000,
        cacheSavings: 40,
        byProvider: {
          claude: { cost: 6, tokens: 12_000_000, requests: 18, cacheRead: 11_000_000, cacheWrite: 500_000, cacheSavings: 1 },
          codex: { cost: 4, tokens: 8_000_000, requests: 12, cacheRead: 7_000_000, cacheWrite: 0, cacheSavings: 1 },
        },
      },
      {
        bucket: '2026-12-04',
        label: 'Dec 4',
        cost: 40,
        tokens: 100_000_000,
        requests: 120,
        failedRequests: 1,
        cacheRead: 90_000_000,
        cacheWrite: 1_000_000,
        cacheSavings: 200,
        byProvider: {
          claude: { cost: 25, tokens: 60_000_000, requests: 70, cacheRead: 55_000_000, cacheWrite: 1_000_000, cacheSavings: 1 },
          codex: { cost: 15, tokens: 40_000_000, requests: 50, cacheRead: 35_000_000, cacheWrite: 0, cacheSavings: 1 },
        },
      },
      {
        bucket: '2026-12-05',
        label: 'Dec 5',
        cost: 80,
        tokens: 200_000_000,
        requests: 220,
        failedRequests: 0,
        cacheRead: 190_000_000,
        cacheWrite: 2_000_000,
        cacheSavings: 400,
        byProvider: {
          claude: { cost: 50, tokens: 120_000_000, requests: 130, cacheRead: 115_000_000, cacheWrite: 2_000_000, cacheSavings: 1 },
          codex: { cost: 30, tokens: 80_000_000, requests: 90, cacheRead: 75_000_000, cacheWrite: 0, cacheSavings: 1 },
        },
      },
    ];

    const geo = computeChartGeometry(series, 'cost', ['claude', 'codex'], 1000, 240);
    expect(geo.multiProviderMode).toBe(true);
    expect(geo.maxValue).toBe(50); // scaled to max single-provider curve peak (50)
    expect(geo.totalPoints.length).toBe(3);
    expect(geo.providerLines.length).toBe(2);
    expect(geo.providerLines[0].linePath.includes('C ')).toBe(true); // smooth cubic Bezier
    expect(geo.providerLines[0].areaPath.endsWith('Z')).toBe(true);
    expect(geo.yTicks.length).toBe(6); // $0, $10, $20, $30, $40, $50
    expect(getProviderColor('claude')).not.toBe(getProviderColor('codex'));
  });

  test('formats plan badges and provider display labels consistently', () => {
    expect(formatPlanBadge('max5')).toBe('Max');
    expect(formatPlanBadge('max20')).toBe('Ultra');
    expect(formatPlanBadge('plan_max20')).toBe('Ultra');
    expect(formatPlanBadge('pro')).toBe('Pro');
    expect(formatPlanBadge('team')).toBe('Team');
    expect(formatPlanBadge('plus')).toBe('Plus');
    expect(formatPlanBadge('')).toBe('');

    expect(formatProviderLabel('claude')).toBe('Claude');
    expect(formatProviderLabel('codex')).toBe('Codex');
    expect(formatProviderLabel('google-ultra')).toBe('Google Ultra');
    expect(formatProviderLabel('xai')).toBe('xAI');
    expect(formatProviderLabel('custom-provider')).toBe('Custom Provider');
  });

  test('resolves collector base URL cleanly', () => {
    expect(resolveCollectorBaseUrl('http://127.0.0.1:8317', '')).toBe('http://127.0.0.1:8318');
    expect(resolveCollectorBaseUrl('http://localhost:8317', '')).toBe('http://localhost:8318');
    expect(resolveCollectorBaseUrl('http://127.0.0.1:8317', 'http://127.0.0.1:9999/')).toBe(
      'http://127.0.0.1:9999'
    );
  });
});
