/**
 * Plays the current usage pace forward over the accounts of one provider: which account does the
 * work, when a limit is used up, when it resets. Usage from outside the proxy stays with the account
 * it was seen on, because the proxy can not move it. React-free so tests can check it directly.
 */

import type { LimitPoint, SeatLimits, UsageTotals } from '@/services/api/analytics';
import type { LedgerSeat, LedgerTone, LedgerValue } from './ledgerModel';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const FIVE_HOURS_MS = 5 * HOUR_MS;
const STEP_MS = 5 * MINUTE_MS;
/** Weekly lines need no finer points than this. */
const WEEKLY_POINT_STEPS = 6;

/** How much of the next window is shown after a reset. */
const WEEKLY_AFTER_RESET_MS = 1.25 * DAY_MS;

/** What the balancer keeps on a Claude account before it opens the one on standby. */
const STANDBY_RESERVE = { weekly: 2, fiveHour: 10 };

/** The stretch of past usage that is assumed to continue. */
export const FORECAST_BASES = ['30m', '3h', '24h'] as const;
export type ForecastBasis = (typeof FORECAST_BASES)[number];

const BASIS_HOURS: Record<ForecastBasis, number> = { '30m': 0.5, '3h': 3, '24h': 24 };

/** A seat the usage collector tracks closely enough for a forecast. */
export type ForecastSeat = LedgerSeat & {
  limits: SeatLimits;
  weeklyRemaining: number;
};

export function canForecast(seat: LedgerSeat | undefined): seat is ForecastSeat {
  return Boolean(seat?.limits) && typeof seat?.weeklyRemaining === 'number';
}

export type ForecastAccount = { key: string; label: string; seat: ForecastSeat };

/** Percent of a limit used through the proxy and by other programs. */
export type UsageSplit = { proxy: number; outside: number };

export type LimitForecast = {
  startMs: number;
  resetMs: number;
  /** Right edge of the chart: some way into the next window. */
  endMs: number;
  remaining: number;
  history: LimitPoint[];
  forecast: LimitPoint[];
  /** When it is used up, if that is before the reset. */
  usedUpAtMs: number | null;
  /** Percent left when the window resets, or 0 when used up. */
  leftAtReset: number;
  /** Who used what of this limit, now and by the end of the window; null when it can not be told. */
  split: { now: UsageSplit; atEnd: UsageSplit } | null;
  /** Usage a full limit buys right now; null until its size is measured. */
  full: LedgerValue | null;
  tone: LedgerTone;
};

/** paused: the 5-hour limit is used up, the week is not. */
export type LaneState = 'working' | 'waiting' | 'paused' | 'used_up';

/** What an account does from now until the horizon, without gaps. */
export type ForecastLane = {
  segments: Array<{ fromMs: number; toMs: number; state: LaneState }>;
  weeklyResets: number[];
  fiveHourResets: number[];
  weeklyPoints: LimitPoint[];
};

export type AccountForecast = {
  key: string;
  label: string;
  working: boolean;
  /** What is left of the week; the value is null until the limit is measured. */
  left: { percent: number; value: LedgerValue | null };
  weekly: LimitForecast | null;
  fiveHour: LimitForecast | null;
  /** The plan reports a 5-hour limit, but no window is open. */
  fiveHourIdle: boolean;
  /** Work moves to another account although this one has quota left. */
  handover: { atMs: number; to: string } | null;
  /** Usage outside the proxy at the chosen pace; it counts in every number of this account. */
  outsidePerHour: LedgerValue;
  nextHour: { value: LedgerValue; outsideUsd: number; weeklyPoints: number };
  lane: ForecastLane;
};

export type ForecastEvent =
  | { kind: 'switch'; atMs: number; to: string }
  | { kind: 'used_up' | 'reset'; atMs: number; label: string; limit: 'weekly' | 'five_hour' }
  | { kind: 'all_used_up'; atMs: number };

export type ProviderForecast = {
  /** Left of the week in all accounts together; null unless every limit is measured. */
  left: { percent: number; value: LedgerValue } | null;
  /** Through the proxy. */
  perHour: LedgerValue;
  /** By other programs signed in to these accounts. */
  outsidePerHour: LedgerValue;
  /** The proxy pace against the average of the last 24 hours; null without usage in either. */
  paceRatio: number | null;
  accounts: AccountForecast[];
  /** End of the simulated time: some way past the last weekly reset. */
  horizonMs: number;
  events: ForecastEvent[];
  /** First stretch in which no account can take work. */
  gap: { fromMs: number; untilMs: number | null } | null;
};

const usageOf = (seat: ForecastSeat, basis: ForecastBasis): UsageTotals | undefined =>
  basis === '30m' ? seat.usage?.last30m : basis === '3h' ? seat.usage?.last3h : seat.usage?.last24h;

function sumPerHour(accounts: readonly ForecastAccount[], basis: ForecastBasis): LedgerValue {
  const total = { usd: 0, tokens: 0 };
  for (const { seat } of accounts) {
    total.usd += usageOf(seat, basis)?.usd ?? 0;
    total.tokens += usageOf(seat, basis)?.tokens ?? 0;
  }
  return { usd: total.usd / BASIS_HOURS[basis], tokens: total.tokens / BASIS_HOURS[basis] };
}

function outsideOf(seat: ForecastSeat, basis: ForecastBasis): LedgerValue {
  const outside = seat.usage?.outside;
  const total =
    basis === '30m' ? outside?.last30m : basis === '3h' ? outside?.last3h : outside?.last24h;
  return {
    usd: (total?.usd ?? 0) / BASIS_HOURS[basis],
    tokens: (total?.tokens ?? 0) / BASIS_HOURS[basis],
  };
}

type SimLimit = {
  left: number;
  /** Percent used outside the proxy since the last reset. */
  outside: number;
  resetMs: number | null;
  windowMs: number;
  /** Cost of one percent at the normal rate; null when unknown, then the limit never moves. */
  usdPerPoint: number | null;
  points: LimitPoint[];
  usedUpAtMs: number[];
  resetsAtMs: number[];
};

type SimSeat = {
  account: ForecastAccount;
  weekly: SimLimit;
  fiveHour: SimLimit | null;
  outsidePerHour: LedgerValue;
  nextHour: LedgerValue & { outsideUsd: number };
  segments: ForecastLane['segments'];
};

const limitsOf = (sim: SimSeat): SimLimit[] =>
  sim.fiveHour ? [sim.weekly, sim.fiveHour] : [sim.weekly];

const outsideNow = (trace: SeatLimits['weekly']): number =>
  trace?.history[trace.history.length - 1]?.outside ?? 0;

function toSim(account: ForecastAccount, basis: ForecastBasis, nowMs: number): SimSeat {
  const { seat } = account;
  const limit = (
    left: number,
    resetMs: number | null | undefined,
    windowMs: number,
    fullUsd: number | undefined,
    outside: number
  ): SimLimit => ({
    left,
    outside,
    // An untouched window has not started: providers report a reset time that keeps sliding.
    resetMs: left < 100 && resetMs && resetMs > nowMs ? resetMs : null,
    windowMs,
    usdPerPoint: fullUsd ? fullUsd / 100 : null,
    points: [{ atMs: nowMs, remaining: left, outside }],
    usedUpAtMs: [],
    resetsAtMs: [],
  });
  return {
    account,
    weekly: limit(
      seat.weeklyRemaining,
      seat.weeklyResetAtMs,
      WEEK_MS,
      seat.capacity?.usd,
      outsideNow(seat.limits.weekly)
    ),
    fiveHour:
      typeof seat.fiveHourRemaining === 'number'
        ? limit(
            seat.fiveHourRemaining,
            seat.fiveHourResetAtMs,
            FIVE_HOURS_MS,
            seat.limits.fiveHourCapacity?.usd,
            outsideNow(seat.limits.fiveHour)
          )
        : null,
    outsidePerHour: outsideOf(seat, basis),
    nextHour: { usd: 0, tokens: 0, outsideUsd: 0 },
    segments: [],
  };
}

/** The accounts that take new work, following the balancer's order. */
function pickWorking(sims: readonly SimSeat[], standby: boolean): SimSeat[] {
  const open = sims.filter((s) => s.weekly.left > 0 && (s.fiveHour?.left ?? 100) > 0);
  if (open.length === 0) return [];
  if (!standby) return topPriority(open);
  const roomy = open.filter(
    (s) =>
      s.weekly.left > STANDBY_RESERVE.weekly && (s.fiveHour?.left ?? 100) > STANDBY_RESERVE.fiveHour
  );
  const usable = roomy.length > 0 ? roomy : open;
  if (!usable.every((s) => s.account.seat.plan === 'max20')) return topPriority(usable);
  // Among Ultra accounts the one whose week ends first goes first.
  const resetOf = (s: SimSeat) => s.weekly.resetMs ?? Infinity;
  return [usable.reduce((best, s) => (resetOf(s) < resetOf(best) ? s : best))];
}

function topPriority(sims: readonly SimSeat[]): SimSeat[] {
  const priority = (s: SimSeat) => s.account.seat.targetPriority ?? 0;
  const top = Math.max(...sims.map(priority));
  return sims.filter((s) => priority(s) === top);
}

const labelsOf = (sims: readonly SimSeat[]): string => sims.map((s) => s.account.label).join(' + ');

function describeLimit(
  sim: SimLimit,
  trace: SeatLimits['weekly'],
  afterResetMs: number,
  full: LedgerValue | null
): LimitForecast | null {
  if (!trace) return null;
  const { startMs, resetMs, history } = trace;
  const endMs = resetMs + afterResetMs;
  const usedUpAtMs = sim.usedUpAtMs.find((atMs) => atMs < resetMs) ?? null;
  const remaining = sim.points[0].remaining;
  const beforeReset = sim.points.filter((point) => point.atMs <= resetMs);
  // A reset adds two points at its own time, the level before it and the full limit.
  const last =
    beforeReset.find((point) => point.atMs === resetMs) ?? beforeReset[beforeReset.length - 1];
  const leftAtReset = usedUpAtMs === null ? last.remaining : 0;
  const splitOf = (point: LimitPoint): UsageSplit => {
    const outside = point.outside ?? 0;
    return { proxy: Math.max(0, 100 - point.remaining - outside), outside };
  };
  const isSplit = history[history.length - 1]?.outside !== undefined;
  return {
    startMs,
    resetMs,
    endMs,
    remaining,
    history,
    forecast: sim.points.filter((point) => point.atMs <= endMs),
    usedUpAtMs,
    leftAtReset,
    split: isSplit ? { now: splitOf(sim.points[0]), atEnd: splitOf(last) } : null,
    full,
    tone: remaining <= 0 ? 'low' : usedUpAtMs === null ? 'good' : remaining < 10 ? 'low' : 'warn',
  };
}

export function forecastProvider(
  accounts: readonly ForecastAccount[],
  basis: ForecastBasis,
  nowMs: number,
  options: { standby: boolean }
): ProviderForecast {
  const perHour = sumPerHour(accounts, basis);
  const average = sumPerHour(accounts, '24h');
  const sims = accounts.map((account) => toSim(account, basis, nowMs));
  const horizonMs =
    Math.max(nowMs + DAY_MS, ...sims.map((s) => s.weekly.resetMs ?? 0)) + WEEKLY_AFTER_RESET_MS;

  const events: ForecastEvent[] = [];
  const handovers = new Map<SimSeat, NonNullable<AccountForecast['handover']>>();
  let gap: ProviderForecast['gap'] = null;
  const first = pickWorking(sims, options.standby);
  let working = first;
  const isUsed = perHour.usd > 0 || sims.some((sim) => sim.outsidePerHour.usd > 0);

  const spend = (sim: SimSeat, by: 'proxy' | 'outside', share: number, atMs: number) => {
    const pace = by === 'proxy' ? perHour : sim.outsidePerHour;
    const hours = (STEP_MS / HOUR_MS) * share;
    const usd = pace.usd * hours;
    if (atMs - nowMs < HOUR_MS) {
      sim.nextHour.usd += usd;
      sim.nextHour.tokens += pace.tokens * hours;
      if (by === 'outside') sim.nextHour.outsideUsd += usd;
    }
    const { usageMultiplier = 1, usageMultiplierEndsAtMs } = sim.account.seat;
    const promoted = !usageMultiplierEndsAtMs || atMs < usageMultiplierEndsAtMs;
    for (const limit of limitsOf(sim)) {
      if (limit.usdPerPoint === null || limit.left === 0) continue;
      limit.resetMs ??= atMs + limit.windowMs;
      const points = usd / (limit.usdPerPoint * (promoted ? usageMultiplier : 1));
      if (by === 'outside') limit.outside += Math.min(points, limit.left);
      limit.left -= points;
      if (limit.left > 1e-6) continue;
      limit.left = 0;
      limit.usedUpAtMs.push(atMs + STEP_MS);
      events.push({
        kind: 'used_up',
        atMs: atMs + STEP_MS,
        label: sim.account.label,
        limit: limit === sim.weekly ? 'weekly' : 'five_hour',
      });
    }
  };

  for (let step = 0, atMs = nowMs; atMs < horizonMs; step += 1, atMs += STEP_MS) {
    for (const sim of sims) {
      for (const limit of limitsOf(sim)) {
        if (limit.resetMs === null || limit.resetMs > atMs) continue;
        const resetMs = limit.resetMs;
        limit.points.push({ atMs: resetMs, remaining: limit.left, outside: limit.outside });
        limit.points.push({ atMs: resetMs, remaining: 100, outside: 0 });
        // A 5-hour limit resets several times a day; only the running window is news.
        const isNews = limit === sim.weekly || limit.resetsAtMs.length === 0;
        limit.resetsAtMs.push(resetMs);
        if (isNews) {
          events.push({
            kind: 'reset',
            atMs: resetMs,
            label: sim.account.label,
            limit: limit === sim.weekly ? 'weekly' : 'five_hour',
          });
        }
        limit.left = 100;
        limit.outside = 0;
        limit.resetMs = null;
      }
    }

    // Without usage nothing moves between accounts either.
    const available = pickWorking(sims, options.standby);
    const next = perHour.usd > 0 ? available : [];
    // Usage outside the proxy alone can use everything up as well.
    if (isUsed && available.length === 0) gap ??= { fromMs: atMs, untilMs: null };
    else if (gap && gap.untilMs === null) gap.untilMs = atMs;
    for (const sim of sims) {
      const state: LaneState = next.includes(sim)
        ? 'working'
        : sim.weekly.left === 0
          ? 'used_up'
          : sim.fiveHour?.left === 0
            ? 'paused'
            : 'waiting';
      const last = sim.segments[sim.segments.length - 1];
      const toMs = Math.min(horizonMs, atMs + STEP_MS);
      if (last?.state === state) last.toMs = toMs;
      else sim.segments.push({ fromMs: atMs, toMs, state });
    }

    if (perHour.usd > 0) {
      const changed = next.length !== working.length || next.some((s) => !working.includes(s));
      if (changed) {
        for (const sim of working) {
          const hasRoom = sim.weekly.left > 0 && (sim.fiveHour?.left ?? 100) > 0;
          if (next.length > 0 && hasRoom && !next.includes(sim) && !handovers.has(sim)) {
            handovers.set(sim, { atMs, to: labelsOf(next) });
          }
        }
        events.push(
          next.length > 0
            ? { kind: 'switch', atMs, to: labelsOf(next) }
            : { kind: 'all_used_up', atMs }
        );
      }
      working = next;

      const weightOf = (s: SimSeat) => Math.max(1, s.account.seat.targetWeight ?? 1);
      const totalWeight = working.reduce((sum, s) => sum + weightOf(s), 0);
      for (const sim of working) spend(sim, 'proxy', weightOf(sim) / totalWeight, atMs);
    }

    for (const sim of sims) {
      const open = sim.weekly.left > 0 && (sim.fiveHour?.left ?? 100) > 0;
      if (open && sim.outsidePerHour.usd > 0) spend(sim, 'outside', 1, atMs);
    }

    for (const sim of sims) {
      const point = (limit: SimLimit) => {
        // A reset inside this step is added at its own time by the next round.
        if (limit.resetMs !== null && limit.resetMs < atMs + STEP_MS) return;
        limit.points.push({
          atMs: atMs + STEP_MS,
          remaining: limit.left,
          outside: limit.outside,
        });
      };
      if (step % WEEKLY_POINT_STEPS === WEEKLY_POINT_STEPS - 1 || sim.weekly.left === 0) {
        point(sim.weekly);
      }
      if (sim.fiveHour) point(sim.fiveHour);
    }
  }

  const fullOf = (seat: ForecastSeat, size: LedgerValue | null | undefined): LedgerValue | null => {
    if (!size) return null;
    const factor = seat.usageMultiplier ?? 1;
    return { usd: size.usd * factor, tokens: size.tokens * factor };
  };

  const left = { usd: 0, tokens: 0 };
  let fullUsd = 0;
  for (const { seat } of accounts) {
    const full = fullOf(seat, seat.capacity);
    fullUsd += full?.usd ?? 0;
    left.usd += ((full?.usd ?? 0) * seat.weeklyRemaining) / 100;
    left.tokens += ((full?.tokens ?? 0) * seat.weeklyRemaining) / 100;
  }
  const measured = fullUsd > 0 && accounts.every(({ seat }) => Boolean(seat.capacity));

  return {
    left: measured ? { percent: (left.usd / fullUsd) * 100, value: left } : null,
    perHour,
    outsidePerHour: sims.reduce(
      (sum, { outsidePerHour: o }) => ({ usd: sum.usd + o.usd, tokens: sum.tokens + o.tokens }),
      { usd: 0, tokens: 0 }
    ),
    paceRatio: perHour.usd > 0 && average.usd > 0 ? perHour.usd / average.usd : null,
    accounts: sims.map((sim) => {
      const { key, label, seat } = sim.account;
      const { limits } = seat;
      const weeklyFull = fullOf(seat, seat.capacity);
      const untouched = sim.fiveHour?.points[0].remaining === 100;
      return {
        key,
        label,
        working: first.includes(sim),
        left: {
          percent: seat.weeklyRemaining,
          value: weeklyFull && {
            usd: (weeklyFull.usd * seat.weeklyRemaining) / 100,
            tokens: (weeklyFull.tokens * seat.weeklyRemaining) / 100,
          },
        },
        weekly: describeLimit(sim.weekly, limits.weekly, WEEKLY_AFTER_RESET_MS, weeklyFull),
        fiveHour:
          sim.fiveHour && !untouched
            ? describeLimit(
                sim.fiveHour,
                limits.fiveHour,
                FIVE_HOURS_MS,
                fullOf(seat, limits.fiveHourCapacity)
              )
            : null,
        fiveHourIdle: sim.fiveHour !== null && (untouched || !limits.fiveHour),
        handover: handovers.get(sim) ?? null,
        outsidePerHour: sim.outsidePerHour,
        nextHour: {
          value: { usd: sim.nextHour.usd, tokens: sim.nextHour.tokens },
          outsideUsd: sim.nextHour.outsideUsd,
          weeklyPoints: weeklyFull ? (sim.nextHour.usd / weeklyFull.usd) * 100 : 0,
        },
        lane: {
          segments: sim.segments,
          weeklyResets: sim.weekly.resetsAtMs,
          fiveHourResets: sim.fiveHour?.resetsAtMs ?? [],
          weeklyPoints: sim.weekly.points,
        },
      };
    }),
    horizonMs,
    events: events.sort((a, b) => a.atMs - b.atMs),
    gap,
  };
}

/** Percent left at an instant, on the straight line between its two neighbouring points. */
export const remainingAt = (points: readonly LimitPoint[], atMs: number): number | null =>
  valueAt(points, atMs, (point) => point.remaining);

/** Percent used outside the proxy at an instant. */
export const outsideAt = (points: readonly LimitPoint[], atMs: number): number | null =>
  valueAt(points, atMs, (point) => point.outside ?? 0);

function valueAt(
  points: readonly LimitPoint[],
  atMs: number,
  read: (point: LimitPoint) => number
): number | null {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const from = points[index];
    if (from.atMs > atMs) continue;
    const to = points[index + 1];
    if (!to || to.atMs === from.atMs) return read(from);
    const share = (atMs - from.atMs) / (to.atMs - from.atMs);
    return read(from) + (read(to) - read(from)) * share;
  }
  return null;
}

/** Stretches in which nothing is left. */
export function emptyStretches(
  points: readonly LimitPoint[]
): Array<{ fromMs: number; toMs: number }> {
  const result: Array<{ fromMs: number; toMs: number }> = [];
  points.forEach((point, index) => {
    const next = points[index + 1];
    if (!next || point.remaining > 0 || next.remaining > 0) return;
    const last = result[result.length - 1];
    if (last?.toMs === point.atMs) last.toMs = next.atMs;
    else result.push({ fromMs: point.atMs, toMs: next.atMs });
  });
  return result;
}
