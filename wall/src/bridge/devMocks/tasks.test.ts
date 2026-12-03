import { afterEach, beforeEach, expect, it } from 'vitest';
import { NOW_KEY } from '../../tasks/board/nowStore';
import { mocks } from '../tauri';
import { registerTaskMocks } from './tasks';

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  window.history.replaceState(null, '', '/');
  mocks.clear();
  localStorage.clear();
});

const board = () => (mocks.get('wall2_tasks_board') as () => { id: string; title: string }[])();

it('?now=N fills that many Now slots with long-titled tasks that are on the board', () => {
  window.history.replaceState(null, '', '/?now=2');
  registerTaskMocks();
  const rows = board();
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual(['nw1', 'nw2']);
  for (const id of ['nw1', 'nw2']) expect(rows.some((r) => r.id === id && r.title.length > 80)).toBe(true);
});

it('?now=0 empties the slots and no ?now leaves the stored ones alone', () => {
  window.history.replaceState(null, '', '/?now=0');
  registerTaskMocks();
  board();
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual([]);
  localStorage.setItem(NOW_KEY, JSON.stringify(['x']));
  window.history.replaceState(null, '', '/');
  registerTaskMocks();
  board();
  expect(localStorage.getItem(NOW_KEY)).toBe(JSON.stringify(['x']));
});
