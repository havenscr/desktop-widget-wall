import { expect, it } from 'vitest';
import type { BriefOut } from '../bridge/meetBrief';
import { AHEAD_MAX_AGE_MS, aheadOf, briefChip, busyMinutes, currentAhead, firstUpText, lengthText, untilWord } from './nextDayModel';
import { pickedWhen } from './todayModel';

// Local times, so the days are right in any time zone. A Wednesday.
const NOW = new Date(2026, 10, 11, 8, 24).getTime();
const on = (day: number, h: number, min = 0) => new Date(2026, 10, day, h, min).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const ev = (key: string, from: number, to: number, over = {}) => ({ key, accountId: 'work', title: `T ${key}`, start: iso(from), end: iso(to), canJoin: true, canOpen: true, isLive: false, ...over });

it('takes a complete answer in start order, with the number of people only when the calendar said', () => {
  const a = aheadOf({ complete: true, events: [ev('a1-1', on(12, 11), on(12, 12)), ev('a1-0', on(12, 9, 30), on(12, 10), { people: 4 })] }, NOW);
  expect(a?.meetings.map((m) => [m.key, m.people])).toEqual([['a1-0', 4], ['a1-1', undefined]]);
  expect(aheadOf({ complete: true, events: [] }, NOW)).toEqual({ meetings: [], at: NOW });
});

it('says nothing for an answer that is not complete or cannot be read', () => {
  const good = ev('a1-0', on(12, 9), on(12, 10));
  for (const raw of [null, undefined, {}, { complete: false, events: [] }, { complete: false, events: [good] }, { complete: true }, { complete: true, events: [good, { ...good, start: 'x' }] }]) expect(aheadOf(raw, NOW)).toBeNull();
});

it('drops an answer that is old or whose first meeting has started', () => {
  const a = aheadOf({ complete: true, events: [ev('a1-0', on(12, 9), on(12, 10))] }, NOW);
  expect(currentAhead(a, NOW + AHEAD_MAX_AGE_MS)).toBe(a);
  expect(currentAhead(a, NOW + AHEAD_MAX_AGE_MS + 1)).toBeNull();
  expect(currentAhead(a && { ...a, at: on(12, 9) }, on(12, 9))).toBeNull();
});

it('names the day: tomorrow, the weekday, next and the weekday a week on', () => {
  expect([on(12, 9), on(13, 9), on(17, 9), on(18, 9), on(11, 23)].map((t) => untilWord(t, NOW))).toEqual(['tomorrow', 'Friday', 'Tuesday', 'next Wednesday', '11 PM']);
});

it('counts shared time once', () => {
  const list = [ev('1', on(12, 9), on(12, 10)), ev('2', on(12, 9, 30), on(12, 10, 30)), ev('3', on(12, 14), on(12, 15, 15))];
  expect(busyMinutes(list)).toBe(165);
  expect([165, 45, 180, 0].map(lengthText)).toEqual(['2 h 45 m', '45 m', '3 h', '0 m']);
});

it('shows a brief state only when the box said one', () => {
  const out = (over: object) => ({ state: 'ready', items: [], ...over }) as unknown as BriefOut;
  expect(briefChip(null)).toBeNull();
  expect(briefChip(out({}))).toBeNull();
  expect(briefChip(out({ state: 'failed' }))).toBeNull();
  expect(briefChip(out({ state: 'building' }))?.tone).toBe('building');
  expect(briefChip(out({ items: [{}] }))).toEqual({ text: 'Brief ready', tone: 'ready' });
  expect(firstUpText(null)).toBeNull();
  expect(firstUpText(out({}))).toBeNull();
});

it('drops "nothing for 7 days" when the date changes, but not a day with meetings', () => {
  const late = new Date(2026, 10, 11, 23, 58).getTime();
  const none = aheadOf({ complete: true, events: [] }, late);
  expect(currentAhead(none, late + 60_000)).toBe(none);
  expect(currentAhead(none, late + 3 * 60_000)).toBeNull();
  const some = aheadOf({ complete: true, events: [ev('a1-0', on(13, 9), on(13, 10))] }, late);
  expect(currentAhead(some, late + 3 * 60_000)).toBe(some);
});

it('says nothing on a row once the box gave the brief up', () => {
  const building = { state: 'building', items: [] } as unknown as BriefOut;
  expect(briefChip(building)?.text).toBe('Brief on its way');
  expect(briefChip(building, true)).toBeNull();
});

it('a picked meeting a week on is next week', () => {
  const at = (day: number) => ({ start: iso(on(day, 9)), end: iso(on(day, 10)) });
  expect([12, 13, 17, 18].map((d) => pickedWhen(at(d), NOW))).toEqual(['Tomorrow at 9 AM', 'Friday at 9 AM', 'Tuesday at 9 AM', 'Next Wednesday at 9 AM']);
});
