import { expect, it } from 'vitest';
import type { TaskItem } from '../model';
import { buildBoard, dueCounts, estMinutes, factCounts, laneOf, matchesFind, minutesText, sortByDue, summaryText } from './model';

const NOW = new Date(2026, 10, 11, 10, 0);
const day = (n: number) => {
  const d = new Date(2026, 10, 11 + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const task = (id: string, extra: Partial<TaskItem> = {}): TaskItem => ({ id, title: `Task ${id}`, due_at: null, due_is_all_day: true, quadrant: 'q4', ...extra });

it('maps quadrant values to lanes, unrated and unknown to Neither', () => {
  expect(['q1', 'q2', 'q3', 'q4'].map(laneOf)).toEqual(['q1', 'q2', 'q3', 'q4']);
  expect(laneOf(null)).toBe('q4');
  expect(laneOf(undefined)).toBe('q4');
  expect(laneOf('hotfix')).toBe('q4');
  expect(laneOf('toString')).toBe('q4');
});

it('counts estimates and writes the total', () => {
  expect([null, '15', '30', '45', '60plus'].map((e) => estMinutes(e as TaskItem['est']))).toEqual([0, 15, 30, 45, 60]);
  expect([0, 45, 120, 735].map(minutesText)).toEqual(['0m', '45m', '2h', '12h 15m']);
});

it('Today keeps overdue and due today across lists, Week adds six days, All keeps everything', () => {
  const tasks = [task('a', { due_at: day(-3) }), task('b', { due_at: day(0) }), task('c', { due_at: day(1) }), task('d', { due_at: day(6) }), task('e', { due_at: day(7) }), task('f')];
  const ids = (v: 'today' | 'week' | 'all') => buildBoard(tasks, v, '', NOW).lanes.flatMap((l) => l.tasks.map((t) => t.id));
  expect(ids('today')).toEqual(['a', 'b']);
  expect(ids('week')).toEqual(['a', 'b', 'c', 'd']);
  expect(ids('all')).toHaveLength(6);
});

it('sorts each lane by due, no due last, ties in server order', () => {
  const tasks = [task('n1'), task('late', { due_at: day(5) }), task('over', { due_at: day(-2) }), task('n2'), task('same', { due_at: day(5) })];
  expect(sortByDue(tasks, NOW).map((t) => t.id)).toEqual(['over', 'late', 'same', 'n1', 'n2']);
});

it('puts tasks in their lane with counts and time totals, and keeps empty lanes', () => {
  const tasks = [task('a', { quadrant: 'q1', est: '30' }), task('b', { quadrant: 'q1', est: '60plus' }), task('c', { quadrant: 'q3', est: '15' }), task('d', { quadrant: null })];
  const b = buildBoard(tasks, 'all', '', NOW);
  expect(b.lanes.map((l) => [l.id, l.tasks.length, l.minutes])).toEqual([['q1', 2, 90], ['q2', 0, 0], ['q3', 1, 15], ['q4', 1, 0]]);
  expect(summaryText(b)).toBe('4 shown, 1h 45m');
});

it('finds by title or tag name, every word', () => {
  const t = task('a', { title: 'Fix the garage door', tags: [{ label: 'Phone Call' }] });
  expect(matchesFind(t, '')).toBe(true);
  expect(matchesFind(t, 'GARAGE')).toBe(true);
  expect(matchesFind(t, 'phone door')).toBe(true);
  expect(matchesFind(t, 'door cat')).toBe(false);
  expect(buildBoard([t], 'all', 'zzz', NOW).shown).toBe(0);
});

it('23:59 and 00:01 fall on different days, so Today keeps a late-night task and drops the next minute', () => {
  const late = task('l', { due_at: new Date(2026, 10, 11, 23, 59).toISOString(), due_is_all_day: false });
  const early = task('e', { due_at: new Date(2026, 10, 12, 0, 1).toISOString(), due_is_all_day: false });
  const ids = (v: 'today' | 'week', now: Date) => buildBoard([late, early], v, '', now).lanes.flatMap((l) => l.tasks.map((t) => t.id));
  expect(ids('today', NOW)).toEqual(['l']);
  expect(ids('week', NOW)).toEqual(['l', 'e']);
  // Just after midnight the late task is overdue (still Today) and the early one is due today.
  expect(ids('today', new Date(2026, 10, 12, 0, 2))).toEqual(['l', 'e']);
});

it('counts calendar days across a daylight saving change', () => {
  // US clocks go forward 2026-03-08; a task due the next day is one day away, not zero or two.
  const now = new Date(2026, 2, 8, 12, 0);
  const next = task('n', { due_at: '2026-03-09', due_is_all_day: true });
  const same = task('s', { due_at: new Date(2026, 2, 8, 23, 30).toISOString(), due_is_all_day: false });
  expect(buildBoard([next, same], 'today', '', now).lanes.flatMap((l) => l.tasks.map((t) => t.id))).toEqual(['s']);
  expect(buildBoard([next, same], 'week', '', now).shown).toBe(2);
  const fall = new Date(2026, 10, 1, 12, 0);
  expect(buildBoard([task('f', { due_at: '2026-11-02' })], 'today', '', fall).shown).toBe(0);
  expect(buildBoard([task('f', { due_at: '2026-11-02' })], 'week', '', fall).shown).toBe(1);
});

it('a malformed due date is treated as no due date: out of Today and Week, in All, sorted last', () => {
  const bad = task('bad', { due_at: 'not a date', due_is_all_day: false });
  const bad2 = task('bad2', { due_at: 'soon', due_is_all_day: true });
  const ok = task('ok', { due_at: day(1) });
  expect(buildBoard([bad, bad2, ok], 'week', '', NOW).lanes.flatMap((l) => l.tasks.map((t) => t.id))).toEqual(['ok']);
  expect(buildBoard([bad, bad2, ok], 'all', '', NOW).lanes.flatMap((l) => l.tasks.map((t) => t.id))).toEqual(['ok', 'bad', 'bad2']);
});

it('an all-day task six days out is in Week, seven is not, whatever the time of day', () => {
  const evening = new Date(2026, 10, 11, 23, 30);
  const tasks = [task('d6', { due_at: day(6) }), task('d7', { due_at: day(7) })];
  expect(buildBoard(tasks, 'week', '', evening).lanes.flatMap((l) => l.tasks.map((t) => t.id))).toEqual(['d6']);
  expect(buildBoard(tasks, 'week', '', new Date(2026, 10, 11, 0, 5)).lanes.flatMap((l) => l.tasks.map((t) => t.id))).toEqual(['d6']);
});

it('dueCounts: a timed due is today whatever the hour, an all day ISO string reads its date, a malformed or missing due counts in neither', () => {
  const at = (h: number, m: number, extra = 0) => new Date(2026, 10, 11 + extra, h, m).toISOString();
  const tasks = [
    task('late', { due_at: at(23, 59), due_is_all_day: false }),
    task('early', { due_at: at(0, 1), due_is_all_day: false }),
    task('iso-today', { due_at: '2026-11-11T00:00:00Z', due_is_all_day: true }),
    task('iso-yesterday', { due_at: '2026-11-10T00:00:00Z', due_is_all_day: true }),
    task('last-night', { due_at: at(23, 59, -1), due_is_all_day: false }),
    task('tomorrow-early', { due_at: at(0, 1, 1), due_is_all_day: false }),
    task('bad', { due_at: 'not a date', due_is_all_day: false }),
    task('bad-all-day', { due_at: 'soon', due_is_all_day: true }),
    task('none'),
  ];
  expect(dueCounts(tasks, NOW)).toEqual({ overdue: 2, today: 3 });
  expect(dueCounts([], NOW)).toEqual({ overdue: 0, today: 0 });
});

it('factCounts counts tasks due tomorrow from the full list and tasks with no estimate from today\'s board', () => {
  const t = (id: string, d: number | null, est: TaskItem['est']) => task(id, { due_at: d === null ? null : day(d), est });
  // Today's board holds overdue and due today: b (no estimate, due tomorrow) and d (no due date) are off it.
  const tasks = [t('a', 1, '15'), t('b', 1, null), t('c', 0, undefined), t('d', null, null), t('e', 2, '30'), t('f', -1, null)];
  expect(factCounts(tasks, NOW)).toEqual({ tomorrow: 2, noEstimate: 2 });
  expect(factCounts([], NOW)).toEqual({ tomorrow: 0, noEstimate: 0 });
});

it('factCounts counts all day and timed tasks due tomorrow, at 23:59 as at noon', () => {
  const late = new Date(2026, 10, 11, 23, 59);
  const noon = new Date(2026, 10, 11, 12, 0);
  const tomorrowMorning = new Date(2026, 10, 12, 0, 30).toISOString();
  const tomorrowNight = new Date(2026, 10, 12, 23, 30).toISOString();
  const tasks = [
    task('allday', { due_at: day(1), due_is_all_day: true, est: '15' }),
    task('morning', { due_at: tomorrowMorning, due_is_all_day: false, est: '15' }),
    task('night', { due_at: tomorrowNight, due_is_all_day: false, est: '15' }),
    task('today', { due_at: day(0), due_is_all_day: true, est: '15' }),
  ];
  expect(factCounts(tasks, late).tomorrow).toBe(3);
  expect(factCounts(tasks, noon).tomorrow).toBe(3);
});
