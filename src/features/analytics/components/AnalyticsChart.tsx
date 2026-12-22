import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { AnalyticsSeriesPoint, AnalyticsViewMode } from '@/services/api/analytics';
import {
  computeChartGeometry,
  formatMetricValue,
  formatPercent,
  formatProviderLabel,
  formatTokensCompact,
  formatUsd,
  formatUsdAxisTick,
  getProviderColor,
  getProviderSeriesValue,
  getSeriesPointValue,
} from '../analyticsModel';
import styles from './AnalyticsChart.module.scss';

export interface AnalyticsChartProps {
  series: readonly AnalyticsSeriesPoint[];
  mode: AnalyticsViewMode;
  providers: readonly string[];
  bucketUnit: 'hour' | 'day';
}

const CHART_HEIGHT = 240;

function formatAxisTick(value: number, maxValue: number, mode: AnalyticsViewMode): string {
  if (mode === 'cost' || mode === 'cache') return formatUsdAxisTick(value, maxValue);
  if (mode === 'tokens') return formatTokensCompact(value);
  return value >= 1000 ? `${Number((value / 1000).toFixed(1))}K` : String(Math.round(value));
}

export function AnalyticsChart({ series, mode, providers, bucketUnit }: AnalyticsChartProps) {
  const { t } = useTranslation();
  const gradientId = useId().replace(/:/g, '');
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(860);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  // Keep SVG viewBox strictly 1:1 with rendered pixel width so labels & dots never stretch
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.max(320, Math.round(el.clientWidth));
      setChartWidth((prev) => (Math.abs(prev - next) >= 2 ? next : prev));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const geo = useMemo(
    () => computeChartGeometry(series, mode, providers, chartWidth, CHART_HEIGHT),
    [series, mode, providers, chartWidth]
  );

  const singleStroke = useMemo(() => {
    if (providers.length === 1) return getProviderColor(providers[0]);
    return 'var(--primary-color)';
  }, [providers]);

  const handleMouseMove = (event: MouseEvent<SVGSVGElement>) => {
    if (series.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = ((event.clientX - rect.left) / rect.width) * geo.width;
    const plotW = geo.width - geo.padLeft - geo.padRight;
    const ratio = Math.max(0, Math.min(1, (relX - geo.padLeft) / Math.max(1, plotW)));
    const idx = series.length === 1 ? 0 : Math.round(ratio * (series.length - 1));
    setHoverIndex(idx);
  };

  if (series.length === 0) {
    return (
      <div className={styles.empty} ref={wrapRef}>
        {t('analytics.chart_empty')}
      </div>
    );
  }

  const activeIndex = hoverIndex !== null && hoverIndex < series.length ? hoverIndex : null;
  const activePoint = activeIndex !== null ? series[activeIndex] : null;
  const activeX = activeIndex !== null ? geo.totalPoints[activeIndex]?.x ?? null : null;
  const activeCoord = activeIndex !== null ? geo.totalPoints[activeIndex] ?? null : null;
  const tooltipAlignRight = activeX !== null ? activeX / geo.width > 0.64 : false;
  const tooltipLeftPct = activeX !== null ? (activeX / geo.width) * 100 : 0;

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <svg
        className={styles.svg}
        width={geo.width}
        height={geo.height}
        viewBox={`0 0 ${geo.width} ${geo.height}`}
        role="img"
        aria-label={t('analytics.chart_aria')}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIndex(null)}
      >
        <defs>
          <linearGradient id={`area-single-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={singleStroke} stopOpacity="0.22" />
            <stop offset="100%" stopColor={singleStroke} stopOpacity="0.01" />
          </linearGradient>
          {geo.providerLines.map((line) => (
            <linearGradient
              key={`grad-${line.provider}`}
              id={`area-${line.provider}-${gradientId}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop offset="0%" stopColor={line.color} stopOpacity="0.16" />
              <stop offset="100%" stopColor={line.color} stopOpacity="0.0" />
            </linearGradient>
          ))}
        </defs>

        {/* Horizontal gridlines + crisp Y axis ticks */}
        {geo.yTicks.map((tick, idx) => (
          <g key={idx}>
            <line
              x1={geo.padLeft}
              x2={geo.width - geo.padRight}
              y1={tick.y}
              y2={tick.y}
              className={idx === geo.yTicks.length - 1 ? styles.axisBaseline : styles.gridLine}
            />
            <text
              x={geo.padLeft - 10}
              y={tick.y + 4}
              textAnchor="end"
              className={styles.axisLabel}
            >
              {formatAxisTick(tick.value, geo.maxValue, mode)}
            </text>
          </g>
        ))}

        {/* Multi-provider mode: separate smooth colored curves + subtle fills (no colliding total line) */}
        {geo.multiProviderMode ? (
          <>
            {geo.providerLines.map((line) => (
              <g key={line.provider}>
                {line.areaPath && (
                  <path d={line.areaPath} fill={`url(#area-${line.provider}-${gradientId})`} />
                )}
                {line.linePath && (
                  <path
                    d={line.linePath}
                    fill="none"
                    stroke={line.color}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
              </g>
            ))}
          </>
        ) : (
          <>
            {geo.totalAreaPath && (
              <path d={geo.totalAreaPath} fill={`url(#area-single-${gradientId})`} />
            )}
            {geo.totalLinePath && (
              <path
                d={geo.totalLinePath}
                fill="none"
                stroke={singleStroke}
                strokeWidth={2.25}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
          </>
        )}

        {/* Failed request markers in health mode */}
        {mode === 'health' &&
          geo.errorPoints.map((pt, idx) =>
            pt.value > 0 ? (
              <circle
                key={`err-${idx}`}
                cx={pt.x}
                cy={pt.y}
                r={4}
                className={styles.errorDot}
              />
            ) : null
          )}

        {/* Hover crosshair & circular active dots */}
        {activeX !== null && (
          <g>
            <line
              x1={activeX}
              x2={activeX}
              y1={geo.padTop}
              y2={geo.baselineY}
              className={styles.crosshair}
            />
            {geo.multiProviderMode
              ? geo.providerLines.map((line) => {
                  const p = line.points[activeIndex!];
                  if (!p) return null;
                  return (
                    <circle
                      key={`dot-${line.provider}`}
                      cx={p.x}
                      cy={p.y}
                      r={4.2}
                      fill={line.color}
                      className={styles.activeDotRing}
                    />
                  );
                })
              : activeCoord && (
                  <circle
                    cx={activeCoord.x}
                    cy={activeCoord.y}
                    r={4.5}
                    fill={singleStroke}
                    className={styles.activeDotRing}
                  />
                )}
          </g>
        )}

        {/* X axis ticks */}
        {geo.xLabelIndices.map((idx) => {
          const pt = geo.totalPoints[idx];
          if (!pt) return null;
          return (
            <text
              key={`x-${idx}`}
              x={pt.x}
              y={geo.height - 8}
              textAnchor={
                idx === 0 ? 'start' : idx === geo.totalPoints.length - 1 ? 'end' : 'middle'
              }
              className={styles.axisLabel}
            >
              {pt.label}
            </text>
          );
        })}
      </svg>

      {/* Floating hover tooltip */}
      {activePoint && activeX !== null && (
        <div
          className={`${styles.tooltip} ${tooltipAlignRight ? styles.tooltipLeft : ''}`}
          style={{ left: `${Math.max(4, Math.min(96, tooltipLeftPct))}%` }}
          role="status"
          aria-live="polite"
        >
          <div className={styles.tooltipHeader}>
            <span>
              {bucketUnit === 'hour' ? activePoint.bucket.replace('T', ' ') : activePoint.bucket}
            </span>
            <strong>{formatMetricValue(getSeriesPointValue(activePoint, mode), mode)}</strong>
          </div>

          <div className={styles.tooltipRows}>
            {/* The selected metric is already the tooltip's headline. */}
            {mode !== 'cost' && (
              <div className={styles.tooltipRow}>
                <span>{t('analytics.col_cost')}</span>
                <span>{formatUsd(activePoint.cost)}</span>
              </div>
            )}
            {mode !== 'tokens' && (
              <div className={styles.tooltipRow}>
                <span>{t('analytics.col_tokens')}</span>
                <span>{formatTokensCompact(activePoint.tokens)}</span>
              </div>
            )}
            {mode !== 'health' && (
              <div className={styles.tooltipRow}>
                <span>{t('analytics.col_requests')}</span>
                <span>{activePoint.requests.toLocaleString('en-US')}</span>
              </div>
            )}
            {activePoint.failedRequests > 0 && (
              <div className={styles.tooltipRow}>
                <span>{t('analytics.chart_failed')}</span>
                <span>{activePoint.failedRequests.toLocaleString('en-US')}</span>
              </div>
            )}
            {mode !== 'cache' && activePoint.cacheSavings > 0 && (
              <div className={styles.tooltipRow}>
                <span>{t('analytics.cache_saved_short')}</span>
                <span className={styles.tooltipGood}>{formatUsd(activePoint.cacheSavings)}</span>
              </div>
            )}
            {activePoint.tokens > 0 && activePoint.cacheRead > 0 && (
              <div className={styles.tooltipRow}>
                <span>{t('analytics.col_cache_hit')}</span>
                <span>
                  {formatPercent(activePoint.cacheRead / Math.max(1, activePoint.tokens))}
                </span>
              </div>
            )}
          </div>

          {providers.length > 1 && (
            <div className={styles.tooltipProviders}>
              {providers.map((prov) => {
                const v = getProviderSeriesValue(activePoint, prov, mode);
                if (v <= 0) return null;
                return (
                  <div key={prov} className={styles.tooltipProviderRow}>
                    <span className={styles.tooltipProviderName}>
                      <span
                        className={styles.providerDot}
                        style={{ backgroundColor: getProviderColor(prov) }}
                      />
                      {formatProviderLabel(prov)}
                    </span>
                    <span>{formatMetricValue(v, mode)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
