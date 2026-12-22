import { isAllDay } from '../ribbon/model';
import { clockText, occurrenceId, type Meeting } from './model';

const MIN = 60_000;

/** The part of a day event (or of a meeting) the day counts need. */
export interface DayLike {
  accountId?: string;
  title: string;
  start: string;
  end: string;
}

const dayStart = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** 0 for today, 1 for tomorrow, and so on, by the local calendar day. */
export function daysAhead(startMs: number, now: number): number {
  return Math.round((dayStart(startMs) - dayStart(now)) / 86_400_000);
}

/** "" for today, "Tomorrow" for tomorrow, the short weekday after that. */
export function dayWord(startMs: number, now: number): string {
  const n = daysAhead(startMs, now);
  if (n <= 0) return '';
  if (n === 1) return 'Tomorrow';
  return new Date(startMs).toLocaleDateString('en-US', { weekday: 'short' });
}

/** "9:00 AM", or "Tomorrow 9:00 AM". */
export function whenText(startMs: number, now: number): string {
  const w = dayWord(startMs, now);
  return w ? `${w} ${clockText(startMs)}` : clockText(startMs);
}

/** The hero's words for a picked meeting: "Earlier today at 9 AM", "Today at 2 PM", "Tomorrow at 9:30 AM", "Monday at 9 AM", "Next Monday at 9 AM" a week on. */
export function pickedWhen(m: Pick<Meeting, 'start' | 'end'>, now: number): string {
  const start = Date.parse(m.start);
  const n = daysAhead(start, now);
  const weekday = new Date(start).toLocaleDateString('en-US', { weekday: 'long' });
  const day = Date.parse(m.end) <= now ? 'Earlier today' : n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : n >= 7 ? `Next ${weekday}` : weekday;
  return `${day} at ${clockText(start)}`;
}

const same = (a: DayLike, b: DayLike) => occurrenceId({ accountId: a.accountId ?? '', ...a }) === occurrenceId({ accountId: b.accountId ?? '', ...b });

/**
 * The rest of today after the hero: events that start today (by the local day), have not ended, are not the
 * hero itself and do not start before it (one that starts at the same minute is after it). Nothing is capped, and a meeting tomorrow is never in it.
 */
export function todayRest(events: readonly DayLike[], hero: DayLike | undefined, now: number): DayLike[] {
  return events
    .filter((e) => Date.parse(e.end) > now && daysAhead(Date.parse(e.start), now) === 0 && !(hero && same(e, hero)) && (!hero || Date.parse(e.start) >= Date.parse(hero.start)))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** The latest end among these (not the last row's: an earlier meeting may run longer), or null with none. */
export function latestEnd(list: readonly DayLike[]): number | null {
  return list.length === 0 ? null : Math.max(...list.map((e) => Date.parse(e.end)));
}

/** The meetings the next read lists after the hero: not ended, not the hero, starting after it. Nothing is capped here. */
export function meetingsAfter(meetings: readonly Meeting[], hero: Meeting | undefined, now: number): Meeting[] {
  return meetings.filter((m) => Date.parse(m.end) > now && !(hero && occurrenceId(m) === occurrenceId(hero)) && (!hero || Date.parse(m.start) >= Date.parse(hero.start)));
}

/** What the Today list needs of a day-feed event: a meeting with no people or invite words. */
export interface DayEventLike extends DayLike {
  key: string;
  canJoin?: boolean;
  series?: string;
}

/**
 * Every meeting that starts today (by the local day), earlier ones included, in start order. The read's meetings come first
 * (they carry people and invite words); a day-feed event that the read does not hold joins as a meeting without details.
 * All-day events are not meetings and are left out.
 */
export function todayMeetings(list: readonly Meeting[], dayEvents: readonly DayEventLike[], now: number): Meeting[] {
  const have = new Set(list.map(occurrenceId));
  const extra: Meeting[] = dayEvents
    .filter((e) => typeof e.accountId === 'string' && !isAllDay(Date.parse(e.start), Date.parse(e.end)))
    .map((e) => ({ key: e.key, accountId: e.accountId as string, title: e.title, start: e.start, end: e.end, canJoin: e.canJoin === true, details: null, ...(typeof e.series === 'string' && /^s[0-9a-f]{16}$/.test(e.series) ? { series: e.series } : {}) }))
    .filter((m) => !have.has(occurrenceId(m)));
  return [...list, ...extra]
    .filter((m) => daysAhead(Date.parse(m.start), now) === 0)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

export interface TodayRow {
  id: string;
  meeting: Meeting;
  /** The meeting has ended: the row is drawn a little dimmer. */
  past: boolean;
  /** The meeting in the hero: the "On screen" tag and the cyan fill. */
  onScreen: boolean;
}

/** One row per meeting of today. `shownId` is the occurrence in the hero, or null. */
export function todayRows(meetings: readonly Meeting[], shownId: string | null, now: number): TodayRow[] {
  return meetings.map((meeting) => {
    const id = occurrenceId(meeting);
    return { id, meeting, past: Date.parse(meeting.end) <= now, onScreen: id === shownId };
  });
}

/** "5 meetings", "1 meeting", "No meetings". */
export function countWords(n: number): string {
  return n === 0 ? 'No meetings' : n === 1 ? '1 meeting' : `${n} meetings`;
}

/** What a picked row (an occurrence id, or null) means now. `meeting` is the one to show; `clear` says the pick has to be forgotten. */
export function resolvePick(pick: string | null, meetings: readonly Meeting[], inCall: boolean): { meeting: Meeting | undefined; clear: boolean } {
  if (pick === null) return { meeting: undefined, clear: false };
  // A call starting wins over a pick; a meeting that is not in today's list any more (gone from the calendar, or the day turned) ends it too.
  if (inCall) return { meeting: undefined, clear: true };
  const meeting = meetings.find((m) => occurrenceId(m) === pick);
  return { meeting, clear: !meeting };
}

export { MIN };
