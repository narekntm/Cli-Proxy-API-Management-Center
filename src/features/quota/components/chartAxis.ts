import { useEffect, useState, type RefObject } from 'react';

const HOUR_MS = 60 * 60 * 1000;
const MIN_TICK_GAP = 48;

/** Local midnights for spans of days, whole hours for shorter ones; thinned to fit the width. */
export function buildTicks(startMs: number, endMs: number, width: number, locale?: string) {
  const daily = endMs - startMs > 48 * HOUR_MS;
  const date = new Date(startMs);
  if (daily) date.setHours(24, 0, 0, 0);
  else date.setHours(date.getHours() + 1, 0, 0, 0);
  const all: number[] = [];
  while (date.getTime() < endMs) {
    all.push(date.getTime());
    if (daily) date.setDate(date.getDate() + 1);
    else date.setHours(date.getHours() + 1);
  }
  const every = Math.max(1, Math.ceil((all.length * MIN_TICK_GAP) / Math.max(1, width)));
  return all
    .filter((_, index) => index % every === 0)
    .map((atMs) => ({
      atMs,
      label: new Date(atMs).toLocaleString(
        locale,
        daily
          ? { weekday: 'short', day: 'numeric' }
          : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      ),
    }));
}

/** The element's width in pixels, kept up to date; `initial` until it is measured. */
export function useElementWidth(ref: RefObject<HTMLElement | null>, initial: number): number {
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(220, Math.round(el.clientWidth)));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
