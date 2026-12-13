import type {
  AnalyticsSeriesPoint,
  AnalyticsViewMode,
  CostByTypeSummary,
} from '@/services/api/analytics';

export const PROVIDER_COLORS: Record<string, string> = {
  codex: '#3b82f6',
  claude: '#d97757',
  gemini: '#8b5cf6',
  'google-ultra': '#4285f4',
  other: '#64748b',
};

const PROVIDER_DISPLAY_LABELS: Record<string, string> = {
  codex: 'Codex',
  claude: 'Claude',
  gemini: 'Gemini',
  'google-ultra': 'Google Ultra',
  antigravity: 'Antigravity',
  xai: 'xAI',
  kimi: 'Kimi',
  devin: 'Devin',
  copilot: 'GitHub Copilot',
  meta: 'Meta',
  other: 'Other',
};

const PLAN_BADGE_LABELS: Record<string, string> = {
  max20: 'Max 20x',
  plan_max20: 'Max 20x',
  max5: 'Max 5x',
  plan_max5: 'Max 5x',
  max: 'Max',
  plan_max: 'Max',
  pro: 'Pro',
  plan_pro: 'Pro',
  team: 'Team',
  plan_team: 'Team',
  plus: 'Plus',
  plan_plus: 'Plus',
  free: 'Free',
  plan_free: 'Free',
  ultra: 'Ultra',
  'ultra-lite': 'Ultra Lite',
};

export function getProviderColor(provider: string): string {
  return PROVIDER_COLORS[(provider || 'other').toLowerCase()] ?? PROVIDER_COLORS.other;
}

export function formatProviderLabel(provider: string): string {
  const key = (provider || '').trim().toLowerCase();
  if (!key) return 'Other';
  const mapped = PROVIDER_DISPLAY_LABELS[key];
  if (mapped) return mapped;
  return key
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function formatPlanBadge(plan: string): string {
  const raw = (plan || '').trim();
  if (!raw) return '';
  const key = raw.toLowerCase();
  return PLAN_BADGE_LABELS[key] ?? raw;
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0.00';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 10) return `$${value.toFixed(2)}`;
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatUsdCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0';
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `$${(value / 1_000).toFixed(1)}K`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(2)}K`;
  if (value >= 10) {
    return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(0)}`;
  }
  if (value >= 1) {
    return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;
  }
  if (value >= 0.01) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(4)}`;
}

export function formatUsdAxisTick(value: number, maxValue: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0';
  if (maxValue >= 1000) {
    const k = value / 1000;
    return `$${Number.isInteger(k) ? k : k.toFixed(1)}K`;
  }
  if (maxValue >= 20) {
    return `$${Math.round(value).toLocaleString('en-US')}`;
  }
  if (maxValue >= 2) {
    return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(1)}`;
  }
  return `$${value.toFixed(2)}`;
}

export function formatTokensCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 100_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1)}K`;
  return String(Math.round(value));
}

export function formatPercent(ratio: number, digits = 1): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0%';
  const pct = Math.min(100, Math.max(0, ratio * 100));
  return `${pct.toFixed(digits)}%`;
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${m}m ${rem}s`;
}

export function formatRelativeTime(tsMs: number, nowMs: number): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  const d = new Date(tsMs);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export interface CostTypeSegment {
  key: keyof CostByTypeSummary;
  labelKey: string;
  color: string;
  amount: number;
  share: number;
}

export function buildCostTypeSegments(costByType: CostByTypeSummary): CostTypeSegment[] {
  const total =
    Math.max(0, costByType.input) +
    Math.max(0, costByType.cacheRead) +
    Math.max(0, costByType.cacheWrite) +
    Math.max(0, costByType.output) +
    Math.max(0, costByType.reasoning);

  const defs: Array<{ key: keyof CostByTypeSummary; labelKey: string; color: string }> = [
    { key: 'input', labelKey: 'analytics.type_input', color: '#3b82f6' },
    { key: 'cacheRead', labelKey: 'analytics.type_cache_read', color: '#10b981' },
    { key: 'cacheWrite', labelKey: 'analytics.type_cache_write', color: '#f59e0b' },
    { key: 'output', labelKey: 'analytics.type_output', color: '#8b5cf6' },
    { key: 'reasoning', labelKey: 'analytics.type_reasoning', color: '#ec4899' },
  ];

  return defs.map((def) => {
    const amount = Math.max(0, costByType[def.key] ?? 0);
    return {
      ...def,
      amount,
      share: total > 0 ? amount / total : 0,
    };
  });
}

export function getSeriesPointValue(point: AnalyticsSeriesPoint, mode: AnalyticsViewMode): number {
  switch (mode) {
    case 'cost':
      return point.cost;
    case 'tokens':
      return point.tokens;
    case 'cache':
      return point.cacheSavings;
    case 'health':
      return point.requests;
  }
}

export function getProviderSeriesValue(
  point: AnalyticsSeriesPoint,
  provider: string,
  mode: AnalyticsViewMode
): number {
  const prov = point.byProvider[provider];
  if (!prov) return 0;
  switch (mode) {
    case 'cost':
      return prov.cost;
    case 'tokens':
      return prov.tokens;
    case 'cache':
      return prov.cacheRead;
    case 'health':
      return prov.requests;
  }
}

export interface ChartCoordinate {
  x: number;
  y: number;
  value: number;
  bucket: string;
  label: string;
}

export interface ChartProviderSeries {
  provider: string;
  color: string;
  linePath: string;
  areaPath: string;
  points: ChartCoordinate[];
}

export interface ChartGeometry {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  baselineY: number;
  maxValue: number;
  multiProviderMode: boolean;
  yTicks: Array<{ value: number; y: number }>;
  xLabelIndices: number[];
  totalPoints: ChartCoordinate[];
  totalLinePath: string;
  totalAreaPath: string;
  providerLines: ChartProviderSeries[];
  errorPoints: ChartCoordinate[];
}

function niceCeilAndTicks(maxVal: number): { maxValue: number; tickCount: number } {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return { maxValue: 1, tickCount: 4 };
  const exp = Math.pow(10, Math.floor(Math.log10(maxVal)));
  const frac = maxVal / exp;
  if (frac <= 1) return { maxValue: exp, tickCount: 4 };
  if (frac <= 2) return { maxValue: 2 * exp, tickCount: 4 };
  if (frac <= 2.5) return { maxValue: 2.5 * exp, tickCount: 5 };
  if (frac <= 3) return { maxValue: 3 * exp, tickCount: 3 };
  if (frac <= 5) return { maxValue: 5 * exp, tickCount: 5 };
  return { maxValue: 10 * exp, tickCount: 5 };
}

/**
 * Fritsch-Carlson monotone cubic Bezier spline clamped between padTop and baselineY
 * so curves look sleek like T3 Code without ever dipping below the X axis.
 */
export function buildMonotonePath(
  points: readonly ChartCoordinate[],
  minY: number,
  maxY: number
): string {
  const n = points.length;
  if (n === 0) return '';
  if (n === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  if (n === 2) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} L ${points[1].x.toFixed(1)} ${points[1].y.toFixed(1)}`;
  }

  const dx: number[] = [];
  const dy: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dxi = points[i + 1].x - points[i].x;
    const dyi = points[i + 1].y - points[i].y;
    dx.push(dxi);
    dy.push(dyi);
    slopes.push(dxi !== 0 ? dyi / dxi : 0);
  }

  const tangents: number[] = new Array(n).fill(0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) / 2;
    }
  }

  // Clamp tangents to preserve monotonicity
  for (let i = 0; i < n - 1; i++) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slopes[i];
      const b = tangents[i + 1] / slopes[i];
      const norm = Math.hypot(a, b);
      if (norm > 3) {
        const tau = 3 / norm;
        tangents[i] = tau * a * slopes[i];
        tangents[i + 1] = tau * b * slopes[i];
      }
    }
  }

  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
  let path = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const segDx = dx[i] / 3;
    const c1x = p0.x + segDx;
    const c1y = clampY(p0.y + tangents[i] * segDx);
    const c2x = p1.x - segDx;
    const c2y = clampY(p1.y - tangents[i + 1] * segDx);
    path += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return path;
}

function buildAreaFromLine(
  linePath: string,
  points: readonly ChartCoordinate[],
  baselineY: number
): string {
  if (!linePath || points.length === 0) return '';
  return `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${points[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
}

export function computeChartGeometry(
  series: readonly AnalyticsSeriesPoint[],
  mode: AnalyticsViewMode,
  providers: readonly string[],
  width = 860,
  height = 240
): ChartGeometry {
  const padLeft = 56;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 30;
  const plotW = Math.max(10, width - padLeft - padRight);
  const plotH = Math.max(10, height - padTop - padBottom);
  const baselineY = padTop + plotH;

  // In Cost/Tokens/Health with >1 provider, plot separate per-provider curves (matching T3 Code)
  // so providers never visually collide with a duplicate blue "Total" line.
  const multiProviderMode = mode !== 'cache' && providers.length > 1;

  let rawMax = 0;
  if (multiProviderMode) {
    for (const pt of series) {
      for (const prov of providers) {
        const v = getProviderSeriesValue(pt, prov, mode);
        if (v > rawMax) rawMax = v;
      }
    }
  } else {
    for (const pt of series) {
      const v = getSeriesPointValue(pt, mode);
      if (v > rawMax) rawMax = v;
    }
  }
  const { maxValue, tickCount } = niceCeilAndTicks(rawMax);

  const yTicks = Array.from({ length: tickCount + 1 }, (_, i) => {
    const ratio = i / tickCount;
    const value = maxValue * (1 - ratio);
    const y = padTop + plotH * ratio;
    return { value, y };
  });

  const n = series.length;
  const xFor = (i: number) =>
    n <= 1 ? padLeft + plotW / 2 : padLeft + (i / (n - 1)) * plotW;
  const yFor = (val: number) =>
    baselineY - (Math.max(0, val) / maxValue) * plotH;

  const totalPoints: ChartCoordinate[] = series.map((pt, i) => {
    const value = getSeriesPointValue(pt, mode);
    return { x: xFor(i), y: yFor(value), value, bucket: pt.bucket, label: pt.label };
  });

  const totalLinePath = buildMonotonePath(totalPoints, padTop, baselineY);
  const totalAreaPath = buildAreaFromLine(totalLinePath, totalPoints, baselineY);

  const providerLines: ChartProviderSeries[] = multiProviderMode
    ? providers.map((provider) => {
        const pts: ChartCoordinate[] = series.map((pt, i) => {
          const val = getProviderSeriesValue(pt, provider, mode);
          return { x: xFor(i), y: yFor(val), value: val, bucket: pt.bucket, label: pt.label };
        });
        const linePath = buildMonotonePath(pts, padTop, baselineY);
        const areaPath = buildAreaFromLine(linePath, pts, baselineY);
        return {
          provider,
          color: getProviderColor(provider),
          linePath,
          areaPath,
          points: pts,
        };
      })
    : [];

  const errorPoints: ChartCoordinate[] = series.map((pt, i) => ({
    x: xFor(i),
    y: yFor(pt.failedRequests),
    value: pt.failedRequests,
    bucket: pt.bucket,
    label: pt.label,
  }));

  // Adapt X-axis label count to container width so labels never crowd or overlap
  const maxLabels = Math.max(3, Math.min(8, Math.floor(plotW / 110) + 1));
  const xLabelIndices: number[] = [];
  if (n > 0) {
    const desired = Math.min(maxLabels, n);
    if (desired === 1) {
      xLabelIndices.push(0);
    } else {
      for (let k = 0; k < desired; k++) {
        const idx = Math.round((k / (desired - 1)) * (n - 1));
        if (!xLabelIndices.includes(idx)) xLabelIndices.push(idx);
      }
    }
  }

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    baselineY,
    maxValue,
    multiProviderMode,
    yTicks,
    xLabelIndices,
    totalPoints,
    totalLinePath,
    totalAreaPath,
    providerLines,
    errorPoints,
  };
}
