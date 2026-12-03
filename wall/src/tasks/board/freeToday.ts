import type { DayEvent } from '../../ribbon/model';

/** The working day the free time is counted in (local clock). */
export const DAY_START_HOUR = 9;
export const DAY_END_HOUR = 17;
/** A calendar entry this long or longer is an all-day marker (a holiday, an out-of-office), not a meeting. */
const ALL_DAY_MS = 12 * 3_600_000;

/**
 * Minutes of today's working day (9:00 to 17:00 local) still free: from the later of now and 9:00 to 17:00, less the
 * time the day's meetings cover (overlapping meetings count once; all-day entries are not meetings). Never below 0.
 */
export function freeMinutes(events: readonly DayEvent[], nowMs: number): number {
  const now = new Date(nowMs);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), DAY_START_HOUR).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), DAY_END_HOUR).getTime();
  const from = Math.max(nowMs, start);
  if (from >= end) return 0;
  const spans = events
    .map((e) => [Date.parse(e.start), Date.parse(e.end)] as const)
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a && b - a < ALL_DAY_MS)
    .map(([a, b]) => [Math.max(a, from), Math.min(b, end)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let covered = 0;
  let edge = from;
  for (const [a, b] of spans) {
    const lo = Math.max(a, edge);
    if (b > lo) covered += b - lo;
    edge = Math.max(edge, b);
  }
  return Math.max(0, Math.round((end - from - covered) / 60_000));
}
