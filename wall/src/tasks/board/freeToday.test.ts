import { expect, it } from 'vitest';
import type { DayEvent } from '../../ribbon/model';
import { freeMinutes } from './freeToday';

const at = (h: number, m = 0) => new Date(2026, 11, 3, h, m).getTime();
const ev = (key: string, a: number, b: number): DayEvent => ({ key, title: 'x', start: new Date(a).toISOString(), end: new Date(b).toISOString() });

it('counts the working day from 9:00 when it has not started, less the meetings', () => {
  expect(freeMinutes([], at(7))).toBe(480);
  expect(freeMinutes([ev('a', at(10), at(11)), ev('b', at(14), at(14, 30))], at(7))).toBe(480 - 90);
});

it('counts from now once the day has started, and clips a meeting already under way', () => {
  expect(freeMinutes([ev('a', at(10), at(12))], at(11))).toBe(360 - 60);
});

it('counts overlapping meetings once and ignores all-day entries', () => {
  expect(freeMinutes([ev('a', at(10), at(11)), ev('b', at(10, 30), at(11, 30))], at(9))).toBe(480 - 90);
  expect(freeMinutes([ev('d', at(0), at(23, 59))], at(9))).toBe(480);
});

it('is 0 after 17:00 and never negative', () => {
  expect(freeMinutes([], at(18))).toBe(0);
  expect(freeMinutes([ev('a', at(8), at(18))], at(9))).toBe(0);
});

it('counts a 12 hour timed block as a meeting, the same test the ribbon uses for all-day', () => {
  expect(freeMinutes([ev('a', at(8), at(20))], at(9))).toBe(0);
  expect(freeMinutes([ev('d', at(0), at(0) + 86_400_000)], at(9))).toBe(480);
});
