import { expect, it } from 'vitest';
import type { TaskDraft } from '../../meet/taskDraft';
import type { TaskItem } from '../model';
import { DEFAULT_LIST_HINT, boardProblem, draftOf, editWrites, foldWrite } from './boardEdit';
import { inList, listCounts, summaryText } from './model';

const base: TaskDraft = { title: 'Call the marina', due: '2026-12-11', time: null, allDay: true, quadrant: 'q3', estimate: '30', list: 'Home', tags: ['work'] };
const task = (over: Partial<TaskItem> = {}): TaskItem => ({ id: 't', title: 'T', due_at: null, due_is_all_day: false, quadrant: 'q2', est: null, tags: [], ...over }) as TaskItem;

it('draftOf reads an all-day due as its stored day and a timed due as local day and time', () => {
  expect(draftOf(task({ due_at: '2026-12-11T00:00:00Z', due_is_all_day: true }))).toMatchObject({ due: '2026-12-11', time: null, allDay: true });
  expect(draftOf(task({ due_at: '2026-12-11', due_is_all_day: true }))).toMatchObject({ due: '2026-12-11', time: null });
  const at = new Date(2026, 11, 11, 13, 5);
  expect(draftOf(task({ due_at: at.toISOString(), due_is_all_day: false }))).toMatchObject({ due: '2026-12-11', time: '13:05', allDay: false });
  expect(draftOf(task({ quadrant: null }))).toMatchObject({ quadrant: 'q4', due: null, estimate: null, list: null });
});

it('editWrites names only what changed, each as its own write', () => {
  expect(editWrites(base, base)).toEqual([]);
  expect(editWrites(base, { ...base, title: ' Call the marina ' })).toEqual([]);
  expect(editWrites(base, { ...base, title: 'Call the yard' })).toEqual([{ kind: 'title', title: 'Call the yard' }]);
  expect(editWrites(base, { ...base, quadrant: 'q1' })).toEqual([{ kind: 'move', lane: 'q1' }]);
  expect(editWrites(base, { ...base, due: '2026-12-14' })).toEqual([{ kind: 'due', choice: 'date:2026-12-14' }]);
  expect(editWrites(base, { ...base, due: null, allDay: false })).toEqual([{ kind: 'due', choice: 'clear' }]);
  expect(editWrites(base, { ...base, time: '09:00', allDay: false })).toEqual([{ kind: 'time', due: '2026-12-11', time: '09:00' }]);
  const timed = { ...base, time: '09:00', allDay: false };
  expect(editWrites(timed, { ...timed, time: null, allDay: true })).toEqual([{ kind: 'time', due: '2026-12-11', time: null }]);
  expect(editWrites(timed, { ...timed, due: '2026-12-14' })).toEqual([{ kind: 'time', due: '2026-12-14', time: '09:00' }]);
  expect(editWrites(base, { ...base, estimate: null })).toEqual([{ kind: 'estimate', choice: 'clear' }]);
  expect(editWrites(base, { ...base, list: 'AE Work' })).toEqual([{ kind: 'list', list: 'AE Work' }]);
  // No command clears a list, so Default list makes no write; boardProblem blocks that Save (below), so it is never dropped silently.
  expect(editWrites(base, { ...base, list: null })).toEqual([]);
  expect(boardProblem(base, { lists: ['Home'], tags: [] }, new Date(2026, 11, 10))({ ...base, list: null })).toBe(DEFAULT_LIST_HINT);
  expect(editWrites(base, { ...base, tags: ['WORK'] })).toEqual([]);
  expect(editWrites(base, { ...base, tags: ['work', 'home'] })).toEqual([{ kind: 'tags', keys: ['work', 'home'] }]);
});

it('boardProblem lets a field left as it was pass, and checks a changed one', () => {
  const now = new Date(2026, 11, 13, 9);
  const known = { lists: ['AE Work'], tags: [{ label: 'Work', key: 'work' }] };
  const p = boardProblem(base, known, now);
  // Overdue date, a list the lists read does not name and a tag it does not know: all as they were.
  expect(p(base)).toBeNull();
  expect(p({ ...base, due: '2026-12-12' })).toBe('That date has passed');
  expect(p({ ...base, list: 'Nowhere' })).toBe('Pick a list');
  expect(p({ ...base, title: '  ' })).not.toBeNull();
  // The overdue day the task already has may take a time or lose one; a new past day may not.
  expect(p({ ...base, time: '09:00', allDay: false })).toBeNull();
  expect(p({ ...base, due: '2026-12-10', time: '09:00', allDay: false })).toBe('That date has passed');
  // A task with no list keeps Default list.
  expect(boardProblem({ ...base, list: null }, known, now)({ ...base, list: null })).toBeNull();
});

it('foldWrite takes each written field into the baseline and leaves the rest as stored', () => {
  const d: TaskDraft = { ...base, title: 'Renamed', quadrant: 'q1', due: '2026-12-20', time: '13:00', allDay: false, estimate: null, list: 'AE Work', tags: [] };
  const writes = editWrites(base, d);
  expect(writes.map((w) => w.kind)).toEqual(['title', 'move', 'time', 'estimate', 'list', 'tags']);
  // Only the title went through: the next Save still sends everything else, and typing the old title back is a change.
  const afterTitle = foldWrite(base, d, writes[0]!);
  expect(afterTitle).toEqual({ ...base, title: 'Renamed' });
  expect(editWrites(afterTitle, { ...d, title: 'Call the marina' })[0]).toEqual({ kind: 'title', title: 'Call the marina' });
  // Every write through: nothing is left to send.
  expect(editWrites(writes.reduce((b, w) => foldWrite(b, d, w), base), d)).toEqual([]);
  // A due cleared or set to a day folds its time away; an estimate cleared folds to none.
  expect(foldWrite(base, { ...base, due: null }, { kind: 'due', choice: 'clear' })).toMatchObject({ due: null, time: null, allDay: false });
  expect(foldWrite({ ...base, time: '09:00', allDay: false }, { ...base, due: '2026-12-14' }, { kind: 'due', choice: 'date:2026-12-14' })).toMatchObject({ due: '2026-12-14', time: null, allDay: true });
  expect(foldWrite(base, { ...base, estimate: null }, { kind: 'estimate', choice: 'clear' }).estimate).toBeNull();
});

it('the list filter matches names ignoring case and spaces, and the menu counts tasks under the view and Find', () => {
  const now = new Date(2026, 11, 11, 9);
  const t = (id: string, list?: string) => task({ id, title: id, quadrant: 'q1', ...(list ? { list } : {}) });
  expect(inList(t('a', ' Home '), 'home')).toBe(true);
  expect(inList(t('a'), 'Home')).toBe(false);
  expect(inList(t('a'), null)).toBe(true);
  const rows = [t('a', 'Home'), t('b', 'home'), t('c', 'Boat'), t('d')];
  expect(listCounts(rows, ['AE Work', 'Home'], 'all', '', now)).toEqual({ all: 4, lists: [{ name: 'AE Work', count: 0 }, { name: 'Home', count: 2 }, { name: 'Boat', count: 1 }] });
  expect(listCounts(rows, ['Home'], 'all', 'c', now).all).toBe(1);
  expect(summaryText({ shown: 2, minutes: 45 }, 'Home')).toBe('2 shown in Home, 45m');
  expect(summaryText({ shown: 2, minutes: 45 })).toBe('2 shown, 45m');
});
