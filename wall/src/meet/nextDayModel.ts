import type { BriefOut } from '../bridge/meetBrief';
import { isAllDay, type DayEvent } from '../ribbon/model';
import { BUILDING_LINE } from './briefModel';
import { isV2, upNextLines } from './briefV2Model';
import { REFRESH_MS, clockText, type Meeting } from './model';
import { daysAhead } from './todayModel';

/** What `wall2_meet_ahead` answers: the meetings of the next day that has any. `complete` false says nothing about them. */
export interface AheadPayload {
  complete: boolean;
  events: (DayEvent & { people?: number })[];
  seq?: number;
}

export interface AheadMeeting extends Meeting {
  /** How many people the invite holds, when the calendar said. */
  people?: number;
  canOpen?: boolean;
}

export interface Ahead {
  meetings: AheadMeeting[];
  /** When the read answered. */
  at: number;
}

/** An answer older than this is not shown: two normal reads have gone by without a newer one. */
export const AHEAD_MAX_AGE_MS = 2 * REFRESH_MS + 60_000;

const SERIES = /^s[0-9a-f]{16}$/;

/** A complete answer as meetings in start order, or null for one that is not complete or not readable (the page then stays as it is). */
export function aheadOf(raw: unknown, now: number): Ahead | null {
  const p = raw as AheadPayload | null | undefined;
  if (!p || p.complete !== true || !Array.isArray(p.events)) return null;
  const meetings: AheadMeeting[] = [];
  for (const e of p.events) {
    const start = Date.parse(e.start);
    const end = Date.parse(e.end);
    // One unreadable meeting spoils the whole answer: a count that leaves one out would be wrong.
    if (typeof e.key !== 'string' || typeof e.accountId !== 'string' || typeof e.title !== 'string' || !(end >= start)) return null;
    if (isAllDay(start, end)) continue;
    meetings.push({
      key: e.key,
      accountId: e.accountId,
      title: e.title,
      start: e.start,
      end: e.end,
      canJoin: e.canJoin === true,
      canOpen: e.canOpen === true,
      details: null,
      ...(typeof e.series === 'string' && SERIES.test(e.series) ? { series: e.series } : {}),
      ...(typeof e.people === 'number' && Number.isInteger(e.people) && e.people > 0 ? { people: e.people } : {}),
    });
  }
  if (meetings.length === 0 && p.events.length > 0) return null;
  meetings.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return { meetings, at: now };
}

/** The answer while it can still be trusted: recent, its first meeting has not started, and "nothing for 7 days" only on the day it was read. */
export function currentAhead(a: Ahead | null, now: number): Ahead | null {
  if (!a || now - a.at > AHEAD_MAX_AGE_MS) return null;
  if (a.meetings.length === 0 && daysAhead(now, a.at) !== 0) return null;
  return a.meetings.some((m) => Date.parse(m.start) <= now) ? null : a;
}

/** "tomorrow", "Monday", or "next Monday" for the same weekday a week from now; the time for a meeting still today. */
export function untilWord(startMs: number, now: number): string {
  const n = daysAhead(startMs, now);
  if (n <= 0) return clockText(startMs);
  if (n === 1) return 'tomorrow';
  const day = new Date(startMs).toLocaleDateString('en-US', { weekday: 'long' });
  return n >= 7 ? `next ${day}` : day;
}

export const NOTHING_AHEAD = 'Nothing in the next 7 days';

/** "Thursday, November 12". */
export function dateText(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

/** The minutes the meetings cover; time two of them share counts once. */
export function busyMinutes(list: readonly Pick<Meeting, 'start' | 'end'>[]): number {
  let total = 0;
  let reach = -Infinity;
  for (const m of [...list].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const from = Math.max(Date.parse(m.start), reach);
    const to = Date.parse(m.end);
    if (to > from) total += to - from;
    reach = Math.max(reach, to);
  }
  return Math.round(total / 60_000);
}

/** "2 h 45 m", "45 m", "3 h". */
export function lengthText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h > 0 ? `${h} h` : '', m > 0 || h === 0 ? `${m} m` : ''].filter(Boolean).join(' ');
}

export interface BriefChip {
  text: string;
  tone: 'ready' | 'settle' | 'building';
}

/** The row's brief state, only when the box said it: nothing for a brief not read, not connected, failed, given up on or with nothing on file. */
export function briefChip(out: BriefOut | null, gaveUp = false): BriefChip | null {
  if (!out) return null;
  if (out.state === 'building') return gaveUp ? null : { text: 'Brief on its way', tone: 'building' };
  if (out.state !== 'ready' || !hasBrief(out)) return null;
  const open = openCount(out);
  return open > 0 ? { text: `${open} to settle`, tone: 'settle' } : { text: 'Brief ready', tone: 'ready' };
}

const openCount = (out: BriefOut) => out.digest?.openItems.filter((o) => o.status !== 'done').length ?? 0;

/** A ready brief that holds something to read. */
export function hasBrief(out: BriefOut | null): boolean {
  return !!out && out.state === 'ready' && (out.items.length > 0 || isV2(out));
}

/** The first meeting's brief in a few sentences; null when there is nothing to say yet. */
export function firstUpText(out: BriefOut | null): string | null {
  if (!out) return null;
  if (out.state === 'building') return `${BUILDING_LINE}.`;
  if (!hasBrief(out)) return null;
  const lines = upNextLines(out);
  return lines.length > 0 ? lines.join(' ') : `${out.items.length === 1 ? '1 item' : `${out.items.length} items`} on file for this meeting.`;
}
