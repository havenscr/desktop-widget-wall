import { expect, it } from 'vitest';
import { catchUpDue, catchUpHead } from './catchUpModel';

const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m);
const span = (h1: number, m1: number, h2: number, m2: number) => ({ start: at(h1, m1).getTime(), end: at(h2, m2).getTime() });
const BUSY = [span(9, 0, 9, 45), span(10, 0, 10, 30), span(11, 0, 12, 0)];

it('shows at the first free 15 minutes before the next meeting, once per free stretch', () => {
  const none = new Set<string>();
  // Inside a meeting: no.
  expect(catchUpDue(at(9, 20), BUSY, 3, none)).toBeNull();
  // 9:45 to 10:00 is exactly 15 free minutes: yes.
  const k = catchUpDue(at(9, 45), BUSY, 3, none);
  expect(k).toBe(`gap:2026-12-9:${at(10).getTime()}`);
  // 10:31 leaves 29 minutes: a new stretch.
  expect(catchUpDue(at(10, 31), BUSY, 3, new Set([k!]))).toBe(`gap:2026-12-9:${at(11).getTime()}`);
  // 10:50 leaves 10 minutes: no.
  expect(catchUpDue(at(10, 50), BUSY, 3, none)).toBeNull();
  // Already shown for this stretch: no.
  expect(catchUpDue(at(9, 46), [span(9, 0, 9, 45), span(10, 30, 11, 0)], 3, new Set([`gap:2026-12-9:${at(10, 30).getTime()}`]))).toBeNull();
});

it('nothing pending means nothing shows', () => {
  expect(catchUpDue(at(9, 45), BUSY, 0, new Set())).toBeNull();
  expect(catchUpDue(at(17, 5), BUSY, 0, new Set())).toBeNull();
});

it('shows once at 5 PM, even inside a meeting', () => {
  const late = [span(16, 30, 18, 0)];
  expect(catchUpDue(at(17, 0), late, 2, new Set())).toBe('five:2026-12-9');
  expect(catchUpDue(at(17, 30), late, 2, new Set(['five:2026-12-9']))).toBeNull();
  // Free after the last meeting: the rest of the day is one stretch.
  expect(catchUpDue(at(12, 5), BUSY, 2, new Set())).toBe('gap:2026-12-9:end');
});

it('the header line', () => {
  expect(catchUpHead(2, at(9), 7, 5)).toBe('2 calls since 9 AM · 7 suggestions · 5 ticked as most important');
  expect(catchUpHead(1, at(13, 30), 1, 0)).toBe('1 call since 1:30 PM · 1 suggestion');
  expect(catchUpHead(0, null, 0, 0)).toBe('0 calls · 0 suggestions');
});
