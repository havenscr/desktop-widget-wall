import { expect, it } from 'vitest';
import { occurrenceId } from './model';
import { dayWord, daysAhead, latestEnd, meetingsAfter, todayRest, whenText } from './todayModel';

// Local times, so the days are right in any time zone.
const NOW = new Date(2026, 10, 12, 10, 0).getTime();
const local = (day: number, h: number, mins = 0) => new Date(2026, 10, 12 + day, h, mins).toISOString();
const ev = (title: string, start: string, end: string, accountId = 'work') => ({ accountId, title, start, end });

it('days ahead and the words for them follow the local calendar day', () => {
  expect(daysAhead(new Date(2026, 10, 12, 23, 59).getTime(), NOW)).toBe(0);
  expect(daysAhead(new Date(2026, 10, 13, 0, 1).getTime(), NOW)).toBe(1);
  expect(dayWord(new Date(2026, 10, 12, 15).getTime(), NOW)).toBe('');
  expect(dayWord(new Date(2026, 10, 13, 9).getTime(), NOW)).toBe('Tomorrow');
  expect(dayWord(new Date(2026, 10, 15, 9).getTime(), NOW)).toBe('Sun');
  expect(whenText(new Date(2026, 10, 13, 9).getTime(), NOW)).toBe('Tomorrow 9 AM');
  expect(whenText(new Date(2026, 10, 12, 14, 30).getTime(), NOW)).toBe('2:30 PM');
});

it('nine meetings today after the hero are nine, with no cap', () => {
  const hero = ev('Hero', local(0, 9), local(0, 10, 30));
  const events = [hero, ...Array.from({ length: 9 }, (_, i) => ev(`M${i}`, local(0, 11 + i), local(0, 11 + i, 30)))];
  const rest = todayRest(events, hero, NOW);
  expect(rest).toHaveLength(9);
  expect(rest[0].title).toBe('M0');
});

it('the latest end is the maximum, not the last row\'s', () => {
  const hero = ev('Hero', local(0, 9), local(0, 10, 30));
  const rest = todayRest([ev('Long', local(0, 11), local(0, 18)), ev('Short', local(0, 12), local(0, 12, 30)), ev('Late', local(0, 13), local(0, 13, 30))], hero, NOW);
  expect(latestEnd(rest)).toBe(new Date(2026, 10, 12, 18).getTime());
  expect(latestEnd([])).toBeNull();
});

it('a meeting tomorrow is never counted as today, and one that ended is not counted', () => {
  const hero = ev('Hero', local(0, 9), local(0, 10, 30));
  const rest = todayRest([ev('Tomorrow', local(1, 9), local(1, 10)), ev('Done', local(0, 8), local(0, 8, 30)), ev('Later', local(0, 15), local(0, 16))], hero, NOW);
  expect(rest.map((e) => e.title)).toEqual(['Later']);
  expect(todayRest([ev('Tomorrow', local(1, 9), local(1, 10))], hero, NOW)).toEqual([]);
});

it('a meeting that starts today and crosses midnight is today\'s, with its real end', () => {
  const hero = ev('Hero', local(0, 9), local(0, 10, 30));
  const rest = todayRest([ev('Night', local(0, 23), local(1, 0, 30))], hero, NOW);
  expect(rest).toHaveLength(1);
  expect(latestEnd(rest)).toBe(new Date(2026, 10, 13, 0, 30).getTime());
});

it('the hero itself and anything starting before it are left out; with no hero everything left today counts', () => {
  const hero = ev('Hero', local(0, 9), local(0, 11));
  const events = [hero, ev('Earlier', local(0, 8), local(0, 12)), ev('Next', local(0, 11), local(0, 12))];
  expect(todayRest(events, hero, NOW).map((e) => e.title)).toEqual(['Next']);
  expect(todayRest(events, undefined, NOW).map((e) => e.title)).toEqual(['Earlier', 'Hero', 'Next']);
});

it('meetings after the hero come from the read without a cap and without the hero', () => {
  const mk = (n: number, startH: number) => ({ key: `k${n}`, accountId: 'work', title: `M${n}`, start: local(0, startH), end: local(0, startH, 30), canJoin: false });
  const list = Array.from({ length: 20 }, (_, i) => mk(i, 9 + (i % 12)));
  const hero = list[0];
  const out = meetingsAfter(list, hero, NOW - 3_600_000 * 2);
  expect(out.some((m) => occurrenceId(m) === occurrenceId(hero))).toBe(false);
  expect(out.length).toBeGreaterThan(14);
});

it('a meeting that starts at the same minute as the hero is after it, not lost', () => {
  const hero = ev('Hero', local(0, 10), local(0, 11));
  const other = ev('Same minute', local(0, 10), local(0, 10, 45), 'second');
  const twin = ev('Hero', local(0, 10), local(0, 11), 'second');
  const rest = todayRest([hero, other, twin], hero, NOW - 60_000);
  expect(rest.map((e) => e.title)).toEqual(['Same minute', 'Hero']);
  // Only the hero's own occurrence is left out.
  expect(todayRest([hero], hero, NOW)).toEqual([]);
  const mk = (key: string, title: string, accountId = 'work') => ({ key, accountId, title, start: local(0, 10), end: local(0, 11), canJoin: false });
  expect(meetingsAfter([mk('a', 'Hero'), mk('b', 'Same minute')], mk('a', 'Hero'), NOW - 60_000).map((m) => m.title)).toEqual(['Same minute']);
});

// ---------- the Today list ----------

import { countWords, resolvePick, todayMeetings, todayRows } from './todayModel';
import { sharpenKey } from './sharpen';

const mt = (title: string, start: string, end: string, extra: Record<string, unknown> = {}) => ({ key: title, accountId: 'work', title, start, end, canJoin: false, ...extra });

it('today\'s meetings: the read and the day feed together, earlier ones included, tomorrow and all-day left out, in start order', () => {
  const read = [mt('Planning', local(0, 13), local(0, 14), { details: { calledBy: null, people: [], peopleMore: 0, invite: 'x' } }), mt('Tomorrow call', local(1, 9), local(1, 10))];
  const day = [
    { key: 'd1', accountId: 'work', title: 'Standup', start: local(0, 8), end: local(0, 8, 30) },
    { key: 'd2', accountId: 'work', title: 'Planning', start: local(0, 13), end: local(0, 14), canJoin: true },
    { key: 'd3', accountId: 'work', title: 'Offsite', start: local(0, 0), end: local(1, 0) },
  ];
  const all = todayMeetings(read as never, day, NOW);
  expect(all.map((x) => x.title)).toEqual(['Standup', 'Planning']);
  // The read's own meeting wins over the day feed's copy of it, so its details stay.
  expect(all[1].details?.invite).toBe('x');
  expect(all[0].details).toBeNull();
});

it('a recurring meeting gets one sharpen key whether it comes from the Next card or the day list', () => {
  const tag = 's0123456789abcdef';
  // The Next card's copy (from the next read) and the day feed's copy of the same occurrence, each on its own.
  const fromNext = mt('Weekly sync', local(0, 15), local(0, 15, 30), { key: '1-1', series: tag });
  const [fromDay] = todayMeetings([], [{ key: 'd1-4', accountId: 'work', title: 'Weekly sync', start: local(0, 15), end: local(0, 15, 30), series: tag }], NOW);
  expect(fromDay.series).toBe(tag);
  expect(sharpenKey(fromDay)).toBe(sharpenKey(fromNext as never));
  expect(sharpenKey(fromDay)).toBe(`s:work|${tag}`);
  // Next week's occurrence picked from the day list shares it too.
  const [nextWeek] = todayMeetings([], [{ key: 'd2-0', accountId: 'work', title: 'Weekly sync', start: local(7, 15), end: local(7, 15, 30), series: tag }], NOW + 7 * 86_400_000);
  expect(sharpenKey(nextWeek)).toBe(sharpenKey(fromDay));
  // A malformed tag is not trusted: that meeting keys per occurrence.
  const [bad] = todayMeetings([], [{ key: 'd1-5', accountId: 'work', title: 'Odd', start: local(0, 16), end: local(0, 17), series: 'AAMk-raw-id' }], NOW);
  expect(bad.series).toBeUndefined();
  expect(sharpenKey(bad)).toMatch(/^o:/);
});

it('rows: one per meeting, the hero\'s is On screen, ended ones are past', () => {
  const list = [mt('A', local(0, 8), local(0, 9)), mt('B', local(0, 10), local(0, 11)), mt('C', local(0, 13), local(0, 14))];
  const rows = todayRows(list as never, occurrenceId(list[1] as never), NOW + 60_000);
  expect(rows.map((r) => [r.meeting.title, r.past, r.onScreen])).toEqual([
    ['A', true, false],
    ['B', false, true],
    ['C', false, false],
  ]);
  expect(todayRows(list as never, null, NOW).some((r) => r.onScreen)).toBe(false);
});

it('the heading counts meetings', () => {
  expect(countWords(0)).toBe('No meetings');
  expect(countWords(1)).toBe('1 meeting');
  expect(countWords(5)).toBe('5 meetings');
});

it('a pick holds while its meeting is on today\'s list and no call runs, and clears otherwise', () => {
  const list = [mt('A', local(0, 8), local(0, 9)), mt('B', local(0, 13), local(0, 14))] as never[];
  const id = occurrenceId(list[0]);
  expect(resolvePick(null, list, false)).toEqual({ meeting: undefined, clear: false });
  expect(resolvePick(id, list, false)).toEqual({ meeting: list[0], clear: false });
  // The meeting is gone from the calendar.
  expect(resolvePick(id, [list[1]], false)).toEqual({ meeting: undefined, clear: true });
  // A call starting wins.
  expect(resolvePick(id, list, true)).toEqual({ meeting: undefined, clear: true });
  // A new day: yesterday's meeting is no longer on today's list.
  const tomorrow = NOW + 24 * 3_600_000;
  expect(resolvePick(id, todayMeetings(list, [], tomorrow), false).clear).toBe(true);
});
