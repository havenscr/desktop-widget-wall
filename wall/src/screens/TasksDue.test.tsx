import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { monthCells, stepDay, stepMonth } from '../tasks/board/DueMenu';
import { TasksPlace } from './TasksPlace';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const item = (id: string, title: string, due: string | null) => ({ id, title, due_at: due, due_is_all_day: due !== null, quadrant: 'q1', est: null, tags: [] });
let board = [item('a', 'Alpha task', '2026-03-08'), item('b', 'Bravo task', null)];
let writes: { id: string; due: string }[] = [];
let reads = 0;
let dueImpl: (a: { id: string; due: string }) => Promise<void> = async () => {};

const rowOf = (id: string) => document.querySelector(`[data-task=${id}]`) as HTMLElement | null;
const open = async (title: string, view = 'All') => {
  fireEvent.click(within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name: view }));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: `Open ${title}` }));
  await flush();
};
const dueBtn = () => screen.getByRole('button', { name: /^(Due|Setting)$/ });
const openMenu = async () => {
  fireEvent.click(dueBtn());
  await flush();
};
const entries = () => screen.getAllByRole('menuitem').map((b) => b.textContent?.trim());
const pick = async (name: string) => {
  fireEvent.click(screen.getByRole('menuitem', { name }));
  await flush();
};
const note = () => (document.querySelector('[data-due-note]') as HTMLElement).textContent;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  // Sunday 8 March 2026, local noon.
  vi.setSystemTime(new Date(2026, 2, 8, 12, 0));
  board = [item('a', 'Alpha task', '2026-03-08'), item('b', 'Bravo task', null)];
  writes = [];
  reads = 0;
  dueImpl = async () => {};
  mocks.set('wall2_tasks_board', () => (reads += 1, board));
  mocks.set('wall2_task_due', (a) => {
    const args = a as { id: string; due: string };
    writes.push(args);
    return dueImpl(args).then(() => {
      const day = args.due === 'tomorrow' ? '2026-03-09' : args.due.startsWith('date:') ? args.due.slice(5) : null;
      board = board.map((t) => (t.id === args.id ? { ...t, due_at: day, due_is_all_day: day !== null } : t));
    });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('Due sits on the second action line, and opens a menu; Clear due date shows only for a task that has one', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  const acts = document.querySelector('.tb-acts') as HTMLElement;
  expect(within(acts).getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Open in AE Tasks', 'Move', 'Due', 'Tags']);
  await openMenu();
  expect(screen.getByRole('menu', { name: 'Due date' })).toBeTruthy();
  expect(entries()).toEqual(['Today', 'Tomorrow', 'Next week', 'Pick a date', 'Clear due date']);
  expect(document.activeElement).toBe(screen.getAllByRole('menuitem')[0]);
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(dueBtn());
  // A task with no due date has nothing to clear.
  fireEvent.click(screen.getByRole('button', { name: 'Close Alpha task' }));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Open Bravo task' }));
  await flush();
  await openMenu();
  expect(entries()).toEqual(['Today', 'Tomorrow', 'Next week', 'Pick a date']);
});

it('a pick changes the row at once, writes the typed choice, and reads the board again', async () => {
  let release: () => void = () => {};
  dueImpl = () => new Promise<void>((r) => (release = r));
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  const before = reads;
  await openMenu();
  await pick('Tomorrow');
  expect(writes).toEqual([{ id: 'a', due: 'tomorrow' }]);
  const row = rowOf('a')!;
  expect(within(row).getByText('Due tomorrow')).toBeTruthy();
  expect(within(row).getByRole('button', { name: 'Setting' }).getAttribute('aria-disabled')).toBe('true');
  expect(note()).toMatch(/^Due tomorrow\.?$/);
  release();
  await flush();
  expect(reads).toBeGreaterThan(before);
  expect(within(rowOf('a')!).getByRole('button', { name: 'Due' })).toBeTruthy();
  expect(within(rowOf('a')!).getByText('Due tomorrow')).toBeTruthy();
});

it('a pick that takes the row out of the view says so, and the row leaves at once', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task', 'Today');
  await openMenu();
  await pick('Tomorrow');
  expect(note()).toMatch(/^Due tomorrow \(not in this view\)\.?$/);
  expect(rowOf('a')).toBeNull();
  expect(writes).toEqual([{ id: 'a', due: 'tomorrow' }]);
});

it('a failed change puts the date back, opens the row again with the reason, and reads the board again', async () => {
  dueImpl = () => Promise.reject(new Error('The service answered 500'));
  render(<TasksPlace />);
  await flush();
  await open('Alpha task', 'Today');
  const before = reads;
  await openMenu();
  await pick('Tomorrow');
  await flush();
  const row = rowOf('a')!;
  expect(row).not.toBeNull();
  expect(row.hasAttribute('data-open')).toBe(true);
  expect(within(row).getByRole('alert').textContent).toBe('Could not set the due date: The service answered 500');
  expect(within(row).queryByText('Due tomorrow')).toBeNull();
  expect(reads).toBeGreaterThan(before);
  expect(note()).toMatch(/^Could not set the due date: The service answered 500\.?$/);
  // A new try clears the reason.
  dueImpl = async () => {};
  await openMenu();
  await pick('Next week');
  await flush();
  expect(document.querySelector('[data-task=a] [role=alert]')).toBeNull();
});

it('a second pick of the same task while one runs is ignored', async () => {
  dueImpl = () => new Promise<void>(() => {});
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Tomorrow');
  fireEvent.click(screen.getByRole('button', { name: 'Setting' }));
  await flush();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(writes).toHaveLength(1);
});

it('Clear due date writes clear and the row has no due line', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Clear due date');
  expect(writes).toEqual([{ id: 'a', due: 'clear' }]);
  expect(note()).toMatch(/^Due date cleared\.?$/);
  expect(within(rowOf('a')!).getByText('No due date, no estimate')).toBeTruthy();
});

const grid = () => screen.getByRole('dialog', { name: 'Pick a date' });
const days = () => Array.from(grid().querySelectorAll<HTMLElement>('[data-day]'));
const day = (k: string) => grid().querySelector(`[data-day="${k}"]`) as HTMLElement;

it('Pick a date opens a month grid in the same popup: today is focused, days before today are off, Escape goes back to the list', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Pick a date');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(grid().textContent).toContain('March 2026');
  expect(document.activeElement).toBe(day('2026-03-08'));
  expect(day('2026-03-07').getAttribute('aria-disabled')).toBe('true');
  expect(day('2026-03-08').getAttribute('aria-disabled')).toBeNull();
  expect(days()).toHaveLength(31);
  // A press on a past day does nothing.
  fireEvent.click(day('2026-03-07'));
  await flush();
  expect(writes).toEqual([]);
  fireEvent.keyDown(day('2026-03-08'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('menu', { name: 'Due date' })).toBeTruthy();
  // The row stayed open and the menu is still there; a second Escape closes the menu.
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'Close Alpha task' })).toBeTruthy();
});

it('arrow keys move by a day or a week, never before today; Page Down changes month; Enter-style click picks the day', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Pick a date');
  const press = (key: string) => fireEvent.keyDown(document.activeElement as HTMLElement, { key });
  press('ArrowLeft');
  expect(document.activeElement).toBe(day('2026-03-08'));
  press('ArrowUp');
  expect(document.activeElement).toBe(day('2026-03-08'));
  press('ArrowRight');
  await flush();
  expect(document.activeElement).toBe(day('2026-03-09'));
  press('ArrowDown');
  await flush();
  expect(document.activeElement).toBe(day('2026-03-16'));
  press('PageDown');
  await flush();
  expect(grid().textContent).toContain('April 2026');
  expect(document.activeElement).toBe(day('2026-04-16'));
  // Previous month button goes back; March's past days are still off.
  fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
  await flush();
  expect(grid().textContent).toContain('March 2026');
  fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
  await flush();
  expect(grid().textContent).toContain('March 2026');
  expect(screen.getByRole('button', { name: 'Previous month' }).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(day('2026-03-20'));
  await flush();
  expect(writes).toEqual([{ id: 'a', due: 'date:2026-03-20' }]);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(note()).toMatch(/^Due Friday 20 Mar\.?$/);
});

it('the grid stops at two years: the last day is pickable, the next month button turns off, later days are off', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Pick a date');
  for (let i = 0; i < 24; i++) {
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'PageDown' });
    await flush();
  }
  expect(grid().textContent).toContain('March 2028');
  expect(day('2028-03-08').getAttribute('aria-disabled')).toBeNull();
  expect(day('2028-03-09').getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByRole('button', { name: 'Next month' }).getAttribute('aria-disabled')).toBe('true');
});

it('the date helpers: Monday first weeks, day and month steps held inside the range', () => {
  const cells = monthCells(2026, 2);
  expect(cells.length % 7).toBe(0);
  expect(cells.slice(0, 7).filter((c) => c === null)).toHaveLength(6);
  expect(cells[6]!.getDate()).toBe(1);
  const min = new Date(2026, 2, 8);
  const max = new Date(2028, 2, 8);
  expect(stepDay(min, -1, min, max)).toEqual(min);
  expect(stepDay(max, 1, min, max)).toEqual(max);
  expect(stepMonth(new Date(2026, 0, 31), 1, min, max)).toEqual(new Date(2026, 2, 8));
  expect(stepMonth(new Date(2026, 4, 31), -1, min, max)).toEqual(new Date(2026, 3, 30));
});
