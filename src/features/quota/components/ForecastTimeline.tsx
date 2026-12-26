import { useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatForecastTime } from '../forecastFormat';
import {
  remainingAt,
  type ForecastEvent,
  type LaneState,
  type ProviderForecast,
} from '../forecastModel';
import { buildTicks, useElementWidth } from './chartAxis';
import styles from './ForecastTimeline.module.scss';

/** Narrower bars show the state alone, or no text at all. */
const FULL_LABEL_WIDTH = 176;
const SHORT_LABEL_WIDTH = 70;
/** Room a reset caption needs to the right of its mark. */
const RESET_CAPTION_WIDTH = 130;

const STATE_CLASS: Record<LaneState, string> = {
  working: styles.working,
  waiting: styles.waiting,
  paused: styles.paused,
  used_up: styles.usedUp,
};

/** One lane per account on a shared time scale: when it works, waits or is used up. */
export function ForecastTimeline(props: { forecast: ProviderForecast; nowMs: number }) {
  const { forecast, nowMs } = props;
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const at = (ms: number) => formatForecastTime(ms, nowMs, locale);
  const axisRef = useRef<HTMLDivElement | null>(null);
  const width = useElementWidth(axisRef, 900);
  const [hoverMs, setHoverMs] = useState<number | null>(null);

  const { accounts, horizonMs, events } = forecast;
  const spanMs = horizonMs - nowMs;
  const share = (ms: number) => ((ms - nowMs) / spanMs) * 100;
  const pixels = (fromMs: number, toMs: number) => ((toMs - fromMs) / spanMs) * width;
  const ticks = buildTicks(nowMs, horizonMs, width, locale);
  const hasFiveHourResets = accounts.some((account) => account.lane.fiveHourResets.length > 0);

  const stateLabel: Record<LaneState, string> = {
    working: t('quota_management.timeline_working'),
    waiting: t('quota_management.forecast_waiting'),
    paused: t('quota_management.timeline_paused'),
    used_up: t('quota_management.status_used_up'),
  };

  const describe = (event: ForecastEvent): string => {
    if (event.kind === 'switch') {
      return t('quota_management.forecast_event_switch', { account: event.to });
    }
    if (event.kind === 'all_used_up') return t('quota_management.forecast_event_all_out');
    return t(`quota_management.forecast_event_${event.kind}_${event.limit}`, {
      account: event.label,
    });
  };

  const handlePointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = axisRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const position = (event.clientX - rect.left) / rect.width;
    setHoverMs(position < 0 || position > 1 ? null : nowMs + position * spanMs);
  };

  return (
    <div className={styles.wrap}>
      <div
        className={styles.timeline}
        aria-hidden="true"
        onPointerMove={handlePointer}
        onPointerDown={handlePointer}
        onPointerLeave={() => setHoverMs(null)}
      >
        <span className={styles.corner} />
        <div className={styles.axis} ref={axisRef}>
          <strong>{t('quota_management.forecast_now_mark')}</strong>
          {ticks.map((tick) => {
            const left = pixels(nowMs, tick.atMs);
            return left > 36 && left < width - 40 ? (
              <span key={tick.atMs} style={{ left: `${share(tick.atMs)}%` }}>
                {tick.label}
              </span>
            ) : null;
          })}
        </div>

        {accounts.map(({ key, label, lane }) => (
          <div key={key} className={styles.lane}>
            <span className={styles.name} title={label}>
              {label}
            </span>
            <div className={styles.track}>
              {ticks.map((tick) => (
                <i
                  key={tick.atMs}
                  className={styles.gridLine}
                  style={{ left: `${share(tick.atMs)}%` }}
                />
              ))}
              {lane.segments.map((segment) => {
                // The label ends before a reset mark that falls inside the bar.
                const mark = lane.weeklyResets.find(
                  (ms) => ms > segment.fromMs && ms < segment.toMs
                );
                const room = pixels(segment.fromMs, mark ?? segment.toMs);
                const state = stateLabel[segment.state];
                return (
                  <div
                    key={segment.fromMs}
                    className={`${styles.segment} ${STATE_CLASS[segment.state]}`}
                    style={{
                      left: `${share(segment.fromMs)}%`,
                      width: `${share(segment.toMs) - share(segment.fromMs)}%`,
                    }}
                  >
                    {room >= FULL_LABEL_WIDTH && segment.toMs < horizonMs
                      ? t('quota_management.timeline_until', { state, time: at(segment.toMs) })
                      : room >= SHORT_LABEL_WIDTH
                        ? state
                        : null}
                  </div>
                );
              })}
              {lane.fiveHourResets.map((ms) => (
                <i key={ms} className={styles.fiveHourReset} style={{ left: `${share(ms)}%` }} />
              ))}
              {lane.weeklyResets.map((ms) => (
                <span
                  key={ms}
                  className={`${styles.weeklyReset} ${
                    pixels(ms, horizonMs) < RESET_CAPTION_WIDTH ? styles.captionLeft : ''
                  }`}
                  style={{ left: `${share(ms)}%` }}
                >
                  <span>{t('quota_management.timeline_weekly_reset', { time: at(ms) })}</span>
                </span>
              ))}
              {hoverMs !== null && (
                <i className={styles.cursor} style={{ left: `${share(hoverMs)}%` }} />
              )}
            </div>
          </div>
        ))}

        {hoverMs !== null && (
          <div className={styles.overlay}>
            <div
              className={`${styles.tooltip} ${share(hoverMs) > 55 ? styles.tooltipLeft : ''}`}
              style={{ left: `${share(hoverMs)}%` }}
            >
              <strong>{formatForecastTime(hoverMs, null, locale)}</strong>
              {accounts.map(({ key, label, lane }) => {
                const segment = lane.segments.find((s) => hoverMs < s.toMs);
                const left = remainingAt(lane.weeklyPoints, hoverMs);
                return (
                  <div key={key}>
                    <i className={segment ? STATE_CLASS[segment.state] : undefined} />
                    <span>{label}</span>
                    <span>{segment && stateLabel[segment.state]}</span>
                    <span>
                      {left !== null &&
                        t('quota_management.timeline_week_left', { percent: Math.round(left) })}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {hasFiveHourResets && (
        <p className={styles.caption} aria-hidden="true">
          <i /> {t('quota_management.timeline_five_hour_mark')}
        </p>
      )}

      <ol className={styles.srOnly} aria-label={t('quota_management.forecast_coming_up')}>
        {events.map((event, index) => (
          <li key={`${event.kind}-${event.atMs}-${index}`}>
            {at(event.atMs)}: {describe(event)}
          </li>
        ))}
      </ol>
    </div>
  );
}
