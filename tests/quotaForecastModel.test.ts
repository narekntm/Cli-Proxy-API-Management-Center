import { describe, expect, test } from 'bun:test';
import {
  emptyStretches,
  forecastProvider,
  outsideAt,
  remainingAt,
  type ForecastAccount,
  type ForecastSeat,
} from '@/features/quota/forecastModel';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-11-04T10:00:00Z');

type Options = {
  weekly?: number;
  weeklyResetIn?: number;
  five?: number | null;
  fiveResetIn?: number;
  usdPerHour?: number;
  priority?: number;
  weight?: number;
  plan?: string;
  weekUsd?: number;
  fiveUsd?: number | null;
  multiplier?: number;
  outsidePerHour?: number;
  outsideUsed?: number;
};

function account(label: string, o: Options = {}): ForecastAccount {
  const weeklyReset = NOW + (o.weeklyResetIn ?? 3 * DAY);
  const fiveReset = NOW + (o.fiveResetIn ?? 2 * HOUR);
  const five = o.five === undefined ? null : o.five;
  const usage = (hours: number) => ({
    usd: (o.usdPerHour ?? 0) * hours,
    tokens: (o.usdPerHour ?? 0) * hours * 1000,
    requests: 1,
  });
  const trace = (resetMs: number, length: number, remaining: number) => ({
    startMs: resetMs - length,
    resetMs,
    history: [
      { atMs: resetMs - length, remaining: 100 },
      { atMs: NOW, remaining, outside: o.outsideUsed ?? 0 },
    ],
  });
  return {
    key: label,
    label,
    seat: {
      band: 'active',
      managed: true,
      effectiveSharePercent: 0,
      plan: o.plan ?? 'team',
      capacity: {
        usd: o.weekUsd ?? 1000,
        tokens: (o.weekUsd ?? 1000) * 1000,
        weight: 1,
        windows: 1,
        basis: 'measured',
      },
      usageMultiplier: o.multiplier ?? 1,
      usageMultiplierEndsAtMs: null,
      usage: {
        window: null,
        last30m: usage(0.5),
        last3h: usage(3),
        last24h: usage(24),
        last7d: usage(168),
        outside: {
          last30m: { usd: (o.outsidePerHour ?? 0) / 2, tokens: 0 },
          last3h: { usd: 0, tokens: 0 },
          last24h: { usd: 0, tokens: 0 },
        },
        days: [],
      },
      weeklyRemaining: o.weekly ?? 100,
      weeklyResetAtMs: weeklyReset,
      fiveHourRemaining: five,
      fiveHourResetAtMs: five === null ? null : fiveReset,
      targetPriority: o.priority ?? 10,
      targetWeight: o.weight ?? 100,
      limits: {
        weekly: trace(weeklyReset, 7 * DAY, o.weekly ?? 100),
        fiveHour: five === null ? null : trace(fiveReset, 5 * HOUR, five),
        fiveHourCapacity:
          o.fiveUsd === null || five === null
            ? null
            : { usd: o.fiveUsd ?? 200, tokens: (o.fiveUsd ?? 200) * 1000 },
      },
    } as ForecastSeat,
  };
}

const run = (accounts: ForecastAccount[], standby = false) =>
  forecastProvider(accounts, '30m', NOW, { standby });

describe('forecastProvider', () => {
  test('draws the pace forward to the reset and refills there', () => {
    // $5 an hour is 0.5% of a $1000 week an hour: 36% in three days.
    const result = run([account('Alpha', { weekly: 80, usdPerHour: 5 })]);
    const weekly = result.accounts[0].weekly!;
    expect(weekly.leftAtReset).toBeCloseTo(44, 0);
    expect(weekly.usedUpAtMs).toBeNull();
    expect(weekly.tone).toBe('good');
    expect(remainingAt(weekly.forecast, NOW + DAY)).toBeCloseTo(68, 0);
    expect(remainingAt(weekly.forecast, weekly.resetMs + HOUR)).toBeCloseTo(99.5, 0);
    expect(result.gap).toBeNull();
    expect(result.accounts[0].nextHour.value.usd).toBeCloseTo(5, 5);
    expect(result.accounts[0].nextHour.weeklyPoints).toBeCloseTo(0.5, 5);
  });

  test('says when the weekly limit is used up and when work can continue', () => {
    const result = run([account('Alpha', { weekly: 20, usdPerHour: 10 })]);
    const weekly = result.accounts[0].weekly!;
    expect((weekly.usedUpAtMs! - NOW) / HOUR).toBeCloseTo(20, 0);
    expect(weekly.leftAtReset).toBe(0);
    expect(weekly.tone).toBe('warn');
    expect(emptyStretches(weekly.forecast)[0].toMs).toBe(weekly.resetMs);
    expect(result.gap!.fromMs).toBe(weekly.usedUpAtMs!);
    expect(result.gap!.untilMs! - weekly.resetMs).toBeLessThan(HOUR / 6);
  });

  test('usage outside the proxy drains only its own account, also while it waits', () => {
    const result = run(
      [
        account('Alpha', { weekly: 80, usdPerHour: 5, plan: 'max20', weeklyResetIn: 2 * DAY }),
        account('Beta', { weekly: 95, plan: 'max20', outsidePerHour: 10 }),
      ],
      true
    );
    const [alpha, beta] = result.accounts;
    expect(alpha.weekly!.leftAtReset).toBeCloseTo(56, 0);
    expect(alpha.nextHour.value.usd).toBeCloseTo(5, 5);
    // 72% in three days, and 12% more from the day it takes over once Alpha's week starts again.
    expect(beta.working).toBe(false);
    expect(beta.weekly!.leftAtReset).toBeCloseTo(11, 0);
    expect(beta.nextHour.weeklyPoints).toBeCloseTo(1, 5);
    expect(result.perHour.usd).toBeCloseTo(5, 5);
    expect(result.outsidePerHour.usd).toBeCloseTo(10, 5);
  });

  test('tells apart who used the limit, until the reset clears both', () => {
    const { weekly } = run([
      account('Alpha', { weekly: 80, usdPerHour: 5, outsidePerHour: 2.5, outsideUsed: 5 }),
    ]).accounts[0];
    expect(weekly!.split!.now).toEqual({ proxy: 15, outside: 5 });
    // In three days 36% through the proxy and 18% outside.
    expect(weekly!.split!.atEnd.proxy).toBeCloseTo(51, 0);
    expect(weekly!.split!.atEnd.outside).toBeCloseTo(23, 0);
    expect(weekly!.leftAtReset).toBeCloseTo(26, 0);
    expect(outsideAt(weekly!.forecast, weekly!.resetMs + HOUR)).toBeCloseTo(0.25, 1);
  });

  test('an account used only outside the proxy still runs out', () => {
    const result = run([account('Alpha', { weekly: 10, outsidePerHour: 10 })]);
    expect((result.accounts[0].weekly!.usedUpAtMs! - NOW) / HOUR).toBeCloseTo(10, 0);
    expect((result.gap!.fromMs - NOW) / HOUR).toBeCloseTo(10, 0);
  });

  test('a used-up 5-hour limit pauses the weekly one', () => {
    // 20% of $200 lasts an hour at $40; the window resets an hour later.
    const result = run([account('Alpha', { five: 20, usdPerHour: 40 })]);
    const { weekly, fiveHour } = result.accounts[0];
    expect((fiveHour!.usedUpAtMs! - NOW) / HOUR).toBeCloseTo(1, 1);
    expect(remainingAt(weekly!.forecast, NOW + HOUR * 1.9)).toBeCloseTo(96, 0);
    expect(result.gap!.fromMs).toBe(fiveHour!.usedUpAtMs!);
    expect(result.accounts[0].lane.segments[1]).toMatchObject({
      state: 'paused',
      fromMs: fiveHour!.usedUpAtMs!,
    });
  });

  test('a promotion halves what usage costs', () => {
    const result = run([account('Alpha', { weekly: 80, usdPerHour: 5, multiplier: 2 })]);
    expect(result.accounts[0].weekly!.leftAtReset).toBeCloseTo(62, 0);
    expect(result.accounts[0].weekly!.full!.usd).toBe(2000);
  });

  test('accounts of one priority share the work by weight, lower ones wait their turn', () => {
    const result = run([
      account('Alpha', { weekly: 4, usdPerHour: 20, weight: 100 }),
      account('Beta', { weekly: 90, weight: 100 }),
      account('Backup', { weekly: 90, priority: -10 }),
    ]);
    expect(result.accounts.map((a) => a.working)).toEqual([true, true, false]);
    expect(result.accounts.map((a) => a.nextHour.value.usd)).toEqual([
      expect.closeTo(10, 5),
      expect.closeTo(10, 5),
      0,
    ]);
    expect(result.accounts[2].weekly!.leftAtReset).toBeLessThan(90);
    expect(result.events.filter((e) => e.kind === 'switch')[0]).toMatchObject({ to: 'Beta' });
  });

  test('Ultra on standby takes over at the 5-hour reserve and gives back after the reset', () => {
    // A week far larger than the pace, so only the 5-hour limit matters.
    const weekUsd = 20_000;
    const result = run(
      [
        account('One', {
          weekUsd,
          plan: 'max20',
          weekly: 90,
          five: 30,
          usdPerHour: 40,
          weeklyResetIn: 3 * DAY,
        }),
        account('Two', {
          weekUsd,
          plan: 'max20',
          weekly: 85,
          weeklyResetIn: 4 * DAY,
          priority: 5,
          weight: 0,
        }),
      ],
      true
    );
    const [one, two] = result.accounts;
    expect(one.working).toBe(true);
    expect(two.working).toBe(false);
    expect(one.handover!.to).toBe('Two');
    expect((one.handover!.atMs - NOW) / HOUR).toBeCloseTo(1, 0);
    expect(one.fiveHour!.usedUpAtMs).toBeNull();
    expect(one.fiveHour!.leftAtReset).toBeGreaterThan(8);
    const switches = result.events.filter((e) => e.kind === 'switch');
    expect(switches.slice(0, 2)).toMatchObject([{ to: 'Two' }, { to: 'One' }]);
    const fiveHourResets = result.events.filter(
      (e) => e.kind === 'reset' && e.limit === 'five_hour'
    );
    expect(fiveHourResets).toHaveLength(1);

    // The lanes cover the whole time without gaps, and exactly one account works at a time.
    for (const { lane } of result.accounts) {
      expect(lane.segments[0].fromMs).toBe(NOW);
      expect(lane.segments[lane.segments.length - 1].toMs).toBe(result.horizonMs);
      lane.segments.slice(1).forEach((s, i) => expect(s.fromMs).toBe(lane.segments[i].toMs));
    }
    const workingAt = (a: (typeof result.accounts)[number], ms: number) =>
      a.lane.segments.find((s) => ms < s.toMs)!.state === 'working';
    for (let ms = NOW; ms < result.horizonMs; ms += HOUR) {
      expect(result.accounts.filter((a) => workingAt(a, ms))).toHaveLength(1);
    }
    expect(one.lane.weeklyResets[0]).toBe(NOW + 3 * DAY);
    expect(one.lane.fiveHourResets.length).toBeGreaterThan(1);
    expect(result.gap).toBeNull();
  });

  test('without usage nothing moves', () => {
    const result = run([account('Alpha', { weekly: 50, five: 40 })]);
    expect(result.gap).toBeNull();
    expect(result.paceRatio).toBeNull();
    expect(result.accounts[0].weekly!.leftAtReset).toBe(50);
    expect(result.events.every((e) => e.kind === 'reset')).toBe(true);
  });

  test('an untouched or absent 5-hour window is told apart', () => {
    const result = run([account('Idle', { five: 100 }), account('None')]);
    expect(result.accounts[0]).toMatchObject({ fiveHour: null, fiveHourIdle: true });
    expect(result.accounts[1]).toMatchObject({ fiveHour: null, fiveHourIdle: false });
  });

  test('an account that is already empty reads as empty', () => {
    const result = run([account('Alpha', { weekly: 0, usdPerHour: 5 })]);
    expect(result.gap!.fromMs).toBe(NOW);
    expect(result.accounts[0].weekly).toMatchObject({ remaining: 0, leftAtReset: 0, tone: 'low' });
  });
});

describe('what is left of the week', () => {
  test('counts each account by its size and the promotion', () => {
    const { left, accounts } = forecastProvider(
      [
        account('Big', { weekly: 50, weekUsd: 3000, multiplier: 2 }),
        account('Small', { weekly: 100, weekUsd: 2000 }),
      ],
      '24h',
      NOW,
      { standby: false }
    );
    expect(accounts[0].left).toEqual({ percent: 50, value: { usd: 3000, tokens: 3_000_000 } });
    expect(left?.value.usd).toBe(5000);
    expect(left?.percent).toBe(62.5);
  });

  test('gives no total while one account is unmeasured', () => {
    const unmeasured = account('New', { weekly: 80 });
    unmeasured.seat.capacity = null;
    const { left, accounts } = forecastProvider([account('A'), unmeasured], '24h', NOW, {
      standby: false,
    });
    expect(left).toBeNull();
    expect(accounts[1].left).toEqual({ percent: 80, value: null });
  });
});
