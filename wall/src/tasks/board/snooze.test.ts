import { expect, it } from 'vitest';
import cases from './snoozeCases.json';
import { dateSlot, dueDayOf, snoozeRows, type SnoozeResolved } from './snooze';
import { snoozeItems } from './taskMenuItems';
import type { TaskItem } from '../model';

const local = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s)!;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
};

it.each(cases.shown.map((c) => [c.name, c] as const))('the rows Rust offers are the rows the menu shows: %s', (_name, c) => {
  const resolved: SnoozeResolved = {};
  const rows = snoozeRows(c.due, local(c.now), resolved);
  // A null in the shared file is a row not offered.
  const offered = Object.fromEntries(Object.entries(c.expect).filter(([, v]) => v !== null));
  expect(resolved).toEqual(offered);
  // Each resolved key has its row; nothing else is shown.
  const keyOf: Record<string, string[]> = { later: ['later'], tonight: ['tonight'], tomorrow: ['tomorrow_am', 'tomorrow_pm'], weekend: ['weekend'], next_mon: ['next_mon'], next_tue: ['next_tue'] };
  expect(rows.map((r) => r.key)).toEqual(Object.keys(keyOf).flatMap((k) => (k in offered ? keyOf[k]! : [])));
  // The two reminder rows send the hour they show, the one Rust checks again.
  for (const k of ['later', 'tonight'] as const) {
    const hm = resolved[k];
    if (hm !== undefined) expect(rows.find((r) => r.key === k)!.slot).toBe(`later:${hm.slice(0, 2)}`);
  }
});

it('a row shown at 10:59 still sends 1 PM when the click lands after 11, so Rust can refuse it', () => {
  const task = { id: 't1', title: 'A', due_at: null, due_is_all_day: false } as TaskItem;
  const shown = snoozeItems(task, local('2027-03-10T10:59'));
  expect(shown.find((i) => i.id === 's-later')!.action).toEqual({ kind: 'snooze', slot: 'later:13' });
  expect(shown.find((i) => i.id === 's-tonight')!.action).toEqual({ kind: 'snooze', slot: 'later:18' });
  const write = cases.writes.find((w) => w.now === '2027-03-10T11:01' && w.slot === 'later:13');
  expect(write?.error).toBe('That time has passed');
});

it('the hints name the hour the row lands on, as the mockup', () => {
  const rows = snoozeRows(null, local('2027-03-10T10:59'));
  expect(rows.map((r) => [r.label, r.hint])).toEqual([
    ['Later today', '1 PM'],
    ['Tonight', '6 PM'],
    ['Tomorrow morning', '9 AM'],
    ['Tomorrow afternoon', '1 PM'],
    ['This weekend', 'Sat 9 AM'],
    ['Next Monday', '9 AM'],
    ['Next Tuesday', '9 AM'],
  ]);
  expect(snoozeRows(null, local('2027-03-10T12:30')).slice(0, 1)).toEqual([{ key: 'later', slot: 'later:18', label: 'Later today', hint: '6 PM' }]);
});

it('a due day is read from an all-day date or a timed instant, and nothing else', () => {
  expect(dueDayOf({ due_at: '2027-03-10T00:00:00Z', due_is_all_day: true })).toBe('2027-03-10');
  expect(dueDayOf({ due_at: '2027-03-10', due_is_all_day: false })).toBe('2027-03-10');
  const timed = new Date(2027, 2, 10, 15, 0).toISOString();
  expect(dueDayOf({ due_at: timed, due_is_all_day: false })).toBe('2027-03-10');
  expect(dueDayOf({ due_at: null, due_is_all_day: false })).toBeNull();
  expect(dueDayOf({ due_at: 'soon', due_is_all_day: false })).toBeNull();
});

it('a picked date is a date slot; a malformed one is none', () => {
  expect(dateSlot('2027-03-12', '')).toBe('date:2027-03-12');
  expect(dateSlot('2027-03-12', '08:30')).toBe('date:2027-03-12T08:30');
  expect(dateSlot('2027-02-30', '')).toBeNull();
  expect(dateSlot('2027-03-12', '24:00')).toBeNull();
});

it('the flyout is the rows, a rule, Pick a date and Clear due; the repeat confirm puts the question in Clear due\'s place', () => {
  const task = { id: 't1', title: 'A', due_at: null, due_is_all_day: false } as TaskItem;
  const items = snoozeItems(task, local('2027-03-10T10:59'));
  expect(items.map((i) => i.id)).toEqual(['s-later', 's-tonight', 's-tomorrow_am', 's-tomorrow_pm', 's-weekend', 's-next_mon', 's-next_tue', 's-pick', 's-clear']);
  expect(items.map((i) => i.icon)).toEqual(['sun', 'moon', 'clock', 'clock', 'cal', 'cal', 'cal', 'cal', 'x']);
  expect(items.find((i) => i.id === 's-pick')).toMatchObject({ rule: true, panel: 'date' });
  expect(items.find((i) => i.id === 's-clear')!.action).toEqual({ kind: 'snooze', slot: 'clear' });
  const ask = snoozeItems(task, local('2027-03-10T10:59'), true);
  expect(ask.slice(-3).map((i) => [i.id, i.label])).toEqual([
    ['s-ask', 'Clear due and stop repeating?'],
    ['s-stop', 'Stop repeating'],
    ['s-keep', 'Keep it'],
  ]);
  expect(ask.find((i) => i.id === 's-ask')!.note).toBe(true);
  expect(ask.find((i) => i.id === 's-stop')!.action).toEqual({ kind: 'snooze', slot: 'clear', stopRepeat: true });
  expect(ask.find((i) => i.id === 's-keep')!.action).toEqual({ kind: 'keep' });
});
