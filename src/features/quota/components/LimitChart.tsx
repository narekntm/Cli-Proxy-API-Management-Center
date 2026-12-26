import { useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatTokensCompact, formatUsdCompact } from '@/features/analytics/analyticsModel';
import type { LimitPoint } from '@/services/api/analytics';
import { formatForecastTime } from '../forecastFormat';
import { emptyStretches, outsideAt, remainingAt, type LimitForecast } from '../forecastModel';
import { buildTicks, useElementWidth } from './chartAxis';
import { LEDGER_TONE_COLOR } from './ledgerTone';
import { USAGE_SPLIT_COLOR, formatShare } from './usageSplit';
import styles from './LimitChart.module.scss';

const HEIGHT = 168;
const PLOT_TOP = 22;
const PLOT_BOTTOM = HEIGHT - 22;
const PLOT_LEFT = 36;
const PLOT_RIGHT = 6;

export function LimitChart(props: { limit: LimitForecast; nowMs: number; summary: string }) {
  const { limit, nowMs, summary } = props;
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // One SVG unit per pixel, so labels keep their size.
  const width = useElementWidth(wrapRef, 520);
  const [hoverMs, setHoverMs] = useState<number | null>(null);

  const { startMs, endMs, resetMs, history, forecast, full } = limit;
  const right = width - PLOT_RIGHT;
  const x = (atMs: number) =>
    PLOT_LEFT + ((atMs - startMs) / (endMs - startMs)) * (right - PLOT_LEFT);
  const y = (percent: number) => PLOT_BOTTOM - (percent / 100) * (PLOT_BOTTOM - PLOT_TOP);
  const line = (points: readonly LimitPoint[]) =>
    points
      .map((p, i) => `${i ? 'L' : 'M'}${x(p.atMs).toFixed(1)} ${y(p.remaining).toFixed(1)}`)
      .join('');
  const area = (points: readonly LimitPoint[]) => {
    if (points.length < 2) return '';
    const from = x(points[0].atMs).toFixed(1);
    const to = x(points[points.length - 1].atMs).toFixed(1);
    return `${line(points)}L${to} ${PLOT_BOTTOM}L${from} ${PLOT_BOTTOM}Z`;
  };

  /** What would be left without the usage outside the proxy. */
  const proxyLevel = (points: readonly LimitPoint[]): LimitPoint[] =>
    points.map((p) => ({ atMs: p.atMs, remaining: Math.min(100, p.remaining + (p.outside ?? 0)) }));
  const band = (upper: readonly LimitPoint[], lower: readonly LimitPoint[]) =>
    upper.length < 2 ? '' : `${line(upper)}${line([...lower].reverse()).replace('M', 'L')}Z`;
  const full100 = (points: readonly LimitPoint[]) =>
    points.map((p) => ({ atMs: p.atMs, remaining: 100 }));
  const { split } = limit;

  const color = LEDGER_TONE_COLOR[limit.tone];
  const nowX = x(nowMs);
  const resetX = x(resetMs);

  const handlePointer = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - rect.left - PLOT_LEFT) / (right - PLOT_LEFT);
    setHoverMs(startMs + Math.min(1, Math.max(0, share)) * (endMs - startMs));
  };

  const hoverLeft =
    hoverMs === null ? null : remainingAt(hoverMs <= nowMs ? history : forecast, hoverMs);

  const hoverOutside =
    hoverMs === null ? null : outsideAt(hoverMs <= nowMs ? history : forecast, hoverMs);

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <svg
        className={styles.svg}
        width={width}
        height={HEIGHT}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        role="img"
        aria-label={summary}
        onPointerMove={handlePointer}
        onPointerDown={handlePointer}
        onPointerLeave={() => setHoverMs(null)}
      >
        <rect
          x={resetX}
          y={PLOT_TOP}
          width={Math.max(0, right - resetX)}
          height={PLOT_BOTTOM - PLOT_TOP}
          className={styles.nextWindow}
        />
        {[0, 50, 100].map((percent) => (
          <g key={percent}>
            <line
              x1={PLOT_LEFT}
              x2={right}
              y1={y(percent)}
              y2={y(percent)}
              className={percent === 0 ? styles.baseline : styles.grid}
            />
            <text x={PLOT_LEFT - 6} y={y(percent) + 4} textAnchor="end" className={styles.label}>
              {percent}%
            </text>
          </g>
        ))}
        {buildTicks(startMs, endMs, right - PLOT_LEFT, locale).map((tick) => {
          const tickX = x(tick.atMs);
          return (
            <g key={tick.atMs}>
              <line
                x1={tickX}
                x2={tickX}
                y1={PLOT_BOTTOM}
                y2={PLOT_BOTTOM + 4}
                className={styles.baseline}
              />
              {tickX > PLOT_LEFT + 14 && tickX < right - 16 && (
                <text x={tickX} y={HEIGHT - 5} textAnchor="middle" className={styles.label}>
                  {tick.label}
                </text>
              )}
            </g>
          );
        })}

        {emptyStretches(forecast).map((gap) => (
          <rect
            key={gap.fromMs}
            x={x(gap.fromMs)}
            y={PLOT_TOP}
            width={Math.max(1, x(gap.toMs) - x(gap.fromMs))}
            height={PLOT_BOTTOM - PLOT_TOP}
            className={styles.empty}
          />
        ))}
        {split &&
          [history, forecast].map((points, index) => {
            const level = proxyLevel(points);
            const hasOutside = points.some((p) => (p.outside ?? 0) > 0);
            return (
              <g key={index} className={index ? styles.futureBands : styles.pastBands}>
                <path d={band(full100(points), level)} fill={USAGE_SPLIT_COLOR.proxy} />
                {hasOutside && (
                  <>
                    <path
                      d={band(level, points)}
                      fill={USAGE_SPLIT_COLOR.outside}
                      className={styles.outsideBand}
                    />
                    <path
                      d={line(level)}
                      stroke={USAGE_SPLIT_COLOR.outside}
                      className={styles.proxyLine}
                    />
                  </>
                )}
              </g>
            );
          })}
        <path d={area(history)} fill={color} className={styles.pastArea} />
        <path d={area(forecast)} fill={color} className={styles.futureArea} />
        <path d={line(history)} stroke={color} className={styles.pastLine} />
        <path d={line(forecast)} stroke={color} className={styles.futureLine} />

        <line x1={resetX} x2={resetX} y1={PLOT_TOP} y2={PLOT_BOTTOM} className={styles.reset} />
        <text x={resetX} y={13} className={styles.label}>
          {t('quota_management.forecast_reset_mark')}
        </text>
        <line x1={nowX} x2={nowX} y1={PLOT_TOP} y2={PLOT_BOTTOM} className={styles.now} />
        <text
          x={nowX - PLOT_LEFT < 40 ? nowX : nowX + (resetX - nowX > 50 ? 0 : -6)}
          y={13}
          textAnchor={nowX - PLOT_LEFT < 40 ? 'start' : resetX - nowX > 50 ? 'middle' : 'end'}
          className={styles.nowLabel}
        >
          {t('quota_management.forecast_now_mark')}
        </text>
        <circle cx={nowX} cy={y(limit.remaining)} r={4} fill={color} className={styles.dot} />

        {hoverMs !== null && hoverLeft !== null && (
          <>
            <line
              x1={x(hoverMs)}
              x2={x(hoverMs)}
              y1={PLOT_TOP}
              y2={PLOT_BOTTOM}
              className={styles.crosshair}
            />
            <circle cx={x(hoverMs)} cy={y(hoverLeft)} r={4} fill={color} className={styles.dot} />
          </>
        )}
      </svg>

      {hoverMs !== null && hoverLeft !== null && (
        <div
          className={`${styles.tooltip} ${x(hoverMs) > width * 0.55 ? styles.tooltipLeft : ''}`}
          style={{ left: x(hoverMs) }}
        >
          <span>
            {formatForecastTime(hoverMs, null, locale)}
            {' · '}
            {t(
              hoverMs <= nowMs
                ? 'quota_management.forecast_measured'
                : 'quota_management.forecast_expected'
            )}
          </span>
          <strong>
            {Math.round(hoverLeft)}% {t('quota_management.ledger_left_suffix')}
          </strong>
          {split && hoverOutside !== null && (
            <>
              <span className={styles.splitItem}>
                <i style={{ background: USAGE_SPLIT_COLOR.proxy }} aria-hidden="true" />
                {t('quota_management.split_proxy')}{' '}
                {formatShare(Math.max(0, 100 - hoverLeft - hoverOutside))}
              </span>
              <span className={styles.splitItem}>
                <i style={{ background: USAGE_SPLIT_COLOR.outside }} aria-hidden="true" />
                {t('quota_management.split_outside')} {formatShare(hoverOutside)}
              </span>
            </>
          )}
          {full && (
            <span>
              ≈ {formatUsdCompact((full.usd * hoverLeft) / 100)}
              {' · '}
              {t('quota_management.token_amount', {
                tokens: formatTokensCompact((full.tokens * hoverLeft) / 100),
              })}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
