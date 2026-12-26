const sameDay = (a: number, b: number): boolean =>
  new Date(a).toDateString() === new Date(b).toDateString();

/** "18:00" today, "Mon 18:00" otherwise; the weekday is always shown without a reference day. */
export function formatForecastTime(ms: number, nowMs: number | null, locale?: string): string {
  const time = new Date(ms).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  if (nowMs !== null && sameDay(ms, nowMs)) return time;
  return `${new Date(ms).toLocaleDateString(locale, { weekday: 'short' })} ${time}`;
}

/** "2d 5h", "3h 20m" or "12m". */
export function formatForecastDuration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes}m`;
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours / 24}d`;
}
