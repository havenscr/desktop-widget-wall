import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { placeMenu } from '../tasks/board/MoveMenu';
import { TasksPlace } from './TasksPlace';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const item = (id: string, title: string, quadrant: string | null) => ({ id, title, due_at: null, due_is_all_day: false, quadrant, est: null, tags: [] });
let board = [item('a', 'Alpha task', 'q1'), item('b', 'Bravo task', 'q3'), item('u', 'Unrated task', null)];
let writes: { id: string; lane: string }[] = [];
let reads = 0;
let moveImpl: (a: { id: string; lane: string }) => Promise<void> = async () => {};

const lane = (id: string) => document.querySelector(`.tb-lane[data-lane=${id}]`) as HTMLElement;
const rowIn = (laneId: string, id: string) => lane(laneId).querySelector(`[data-task=${id}]`) as HTMLElement | null;
const openRow = async (title: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: `Open ${title}` }));
  await flush();
};
const moveBtn = () => screen.getByRole('button', { name: 'Move' });
const openMenu = async () => {
  fireEvent.click(moveBtn());
  await flush();
};
const items = () => screen.getAllByRole('menuitemradio');
const pick = async (name: string) => {
  fireEvent.click(screen.getByRole('menuitemradio', { name }));
  await flush();
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  board = [item('a', 'Alpha task', 'q1'), item('b', 'Bravo task', 'q3'), item('u', 'Unrated task', null)];
  writes = [];
  reads = 0;
  moveImpl = async () => {};
  mocks.set('wall2_tasks_board', () => (reads += 1, board));
  mocks.set('wall2_task_move', (a) => {
    const args = a as { id: string; lane: string };
    writes.push(args);
    return moveImpl(args).then(() => {
      board = board.map((t) => (t.id === args.id ? { ...t, quadrant: args.lane } : t));
    });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('Move sits beside Open in AE Tasks and Now, and opens a menu of four radio items with the current lane checked', async () => {
  render(<TasksPlace />);
  await flush();
  await openRow('Alpha task');
  const acts = document.querySelector('.tb-acts') as HTMLElement;
  expect(within(acts).getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Open in AE Tasks', 'Move', 'Now', 'Due', 'Estimate']);
  expect(moveBtn().getAttribute('aria-expanded')).toBe('false');
  await openMenu();
  expect(screen.getByRole('menu')).toBeTruthy();
  expect(items().map((b) => b.textContent?.trim())).toEqual(['Urgent + Important', 'Urgent', 'Important', 'Neither']);
  expect(items().map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false']);
  expect(items()[0]!.getAttribute('aria-disabled')).toBe('true');
  expect(moveBtn().getAttribute('aria-expanded')).toBe('true');
  // Focus starts on the first item that can be picked, not the current lane.
  expect(document.activeElement).toBe(items()[1]);
});

it('arrow keys, Home and End walk the items; Escape closes only the menu and returns focus to Move', async () => {
  render(<TasksPlace />);
  await flush();
  await openRow('Alpha task');
  await openMenu();
  const menu = screen.getByRole('menu');
  fireEvent.keyDown(menu, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items()[2]);
  fireEvent.keyDown(menu, { key: 'End' });
  expect(document.activeElement).toBe(items()[3]);
  fireEvent.keyDown(menu, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items()[0]);
  fireEvent.keyDown(menu, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(items()[3]);
  fireEvent.keyDown(menu, { key: 'Home' });
  expect(document.activeElement).toBe(items()[0]);
  fireEvent.keyDown(menu, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(moveBtn());
  // The row stayed open.
  expect(screen.getByRole('button', { name: 'Close Alpha task' })).toBeTruthy();
});

it('a press outside closes the menu; the current lane cannot be picked', async () => {
  render(<TasksPlace />);
  await flush();
  await openRow('Alpha task');
  await openMenu();
  fireEvent.click(items()[0]!);
  await flush();
  expect(writes).toEqual([]);
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();
});

it('a pick moves the row at once, the row stays open in the new lane and says Moving, then the board is read again', async () => {
  let release: () => void = () => {};
  moveImpl = () => new Promise<void>((r) => (release = r));
  render(<TasksPlace />);
  await flush();
  await openRow('Alpha task');
  const before = reads;
  await openMenu();
  await pick('Urgent');
  expect(writes).toEqual([{ id: 'a', lane: 'q2' }]);
  // Optimistic: already in Urgent, open, saying Moving; gone from Urgent + Important.
  expect(rowIn('q1', 'a')).toBeNull();
  const row = rowIn('q2', 'a')!;
  expect(row.hasAttribute('data-open')).toBe(true);
  const busy = within(row).getByRole('button', { name: 'Moving' });
  expect(busy.getAttribute('aria-disabled')).toBe('true');
  release();
  await flush();
  expect(reads).toBeGreaterThan(before);
  expect(within(rowIn('q2', 'a')!).queryByRole('button', { name: 'Moving' })).toBeNull();
  expect(rowIn('q2', 'a')!.hasAttribute('data-open')).toBe(true);
  expect((document.querySelector('[data-moved]') as HTMLElement).textContent).toMatch(/^Moved to Urgent\.?$/);
});

it('a failed move sends the row back to its old lane, open, with the plain reason, and the board is read again', async () => {
  moveImpl = () => Promise.reject(new Error('The service answered 500'));
  render(<TasksPlace />);
  await flush();
  await openRow('Alpha task');
  const before = reads;
  await openMenu();
  await pick('Neither');
  await flush();
  expect(rowIn('q4', 'a')).toBeNull();
  const row = rowIn('q1', 'a')!;
  expect(row.hasAttribute('data-open')).toBe(true);
  expect(within(row).getByRole('alert').textContent).toBe('Could not move: The service answered 500');
  expect(reads).toBeGreaterThan(before);
  expect(document.activeElement).toBe(within(row).getByRole('button', { name: 'Move' }));
  // Nothing was announced as moved.
  expect((document.querySelector('[data-moved]') as HTMLElement).textContent).toBe('');
  // A new try clears the reason.
  moveImpl = async () => {};
  await openMenu();
  await pick('Neither');
  await flush();
  expect(within(rowIn('q4', 'a')!).queryByRole('alert')).toBeNull();
});

it('a second pick of the same task while one runs is ignored', async () => {
  moveImpl = () => new Promise<void>(() => {});
  render(<TasksPlace />);
  await flush();
  await openRow('Alpha task');
  await openMenu();
  await pick('Urgent');
  // The Move button reads Moving and does nothing meanwhile, so no menu opens for a second pick.
  fireEvent.click(screen.getByRole('button', { name: 'Moving' }));
  await flush();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(writes).toHaveLength(1);
});

it('an unrated task has no checked item and can be moved, even to Neither', async () => {
  render(<TasksPlace />);
  await flush();
  await openRow('Unrated task');
  await openMenu();
  expect(items().map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'false']);
  expect(items().every((b) => b.getAttribute('aria-disabled') === null)).toBe(true);
  await pick('Neither');
  expect(writes).toEqual([{ id: 'u', lane: 'q4' }]);
  await flush();
  expect(rowIn('q4', 'u')).not.toBeNull();
});

it('placeMenu opens below the button, above it when the foot would pass the floor, and never leaves the stage', () => {
  expect(placeMenu({ left: 100, top: 200, bottom: 240 }, 190, 500)).toEqual({ left: 100, top: 246 });
  expect(placeMenu({ left: 100, top: 400, bottom: 440 }, 190, 500)).toEqual({ left: 100, top: 204 });
  // The rightmost lane: pulled in from the right edge.
  expect(placeMenu({ left: 2500, top: 200, bottom: 240 }, 190, 500).left).toBe(2560 - 280 - 8);
  expect(placeMenu({ left: -50, top: 200, bottom: 240 }, 190, 500).left).toBe(8);
  // Neither side fits: the foot stays at the floor.
  const p = placeMenu({ left: 100, top: 100, bottom: 140 }, 190, 250);
  expect(p.top + 190).toBeLessThanOrEqual(250);
  expect(p.top).toBeGreaterThanOrEqual(8);
});

it('a move that times out rolls the row back with the reason; if the write had landed, the next read moves it and the reason goes', async () => {
  moveImpl = () => Promise.reject(new Error('The task app took too long'));
  render(<TasksPlace />);
  await flush();
  await openRow('Alpha task');
  await openMenu();
  await pick('Urgent');
  await flush();
  expect(within(rowIn('q1', 'a')!).getByRole('alert').textContent).toBe('Could not move: The task app took too long');
  // The write landed after all: the service now has it in Urgent.
  board = board.map((t) => (t.id === 'a' ? { ...t, quadrant: 'q2' } : t));
  await flush(2 * 60_000);
  expect(rowIn('q1', 'a')).toBeNull();
  expect(within(rowIn('q2', 'a')!).queryByRole('alert')).toBeNull();
});

it('one partial read that misses a Now pick, then a move of another task, does not drop the pick', async () => {
  localStorage.setItem('wall2.tasks.now', JSON.stringify(['gone']));
  moveImpl = () => new Promise<void>(() => {});
  render(<TasksPlace />);
  await flush();
  expect(JSON.parse(localStorage.getItem('wall2.tasks.now') ?? '[]')).toEqual(['gone']);
  await openRow('Alpha task');
  await openMenu();
  await pick('Urgent');
  await flush();
  // The optimistic move changed the list, but no second read landed, so no second miss counts.
  expect(JSON.parse(localStorage.getItem('wall2.tasks.now') ?? '[]')).toEqual(['gone']);
});

it('after a pick by keyboard, focus is on Move even when the row stays mounted (an unrated task moved to Neither)', async () => {
  render(<TasksPlace />);
  await flush();
  await openRow('Unrated task');
  await openMenu();
  const menu = screen.getByRole('menu');
  fireEvent.keyDown(menu, { key: 'End' });
  const neither = document.activeElement as HTMLElement;
  expect(neither.textContent?.trim()).toBe('Neither');
  fireEvent.click(neither);
  await flush();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move' }));
});

it('the menu closes when the lane list scrolls or the wheel turns', async () => {
  render(<TasksPlace />);
  await flush();
  await openRow('Alpha task');
  await openMenu();
  expect(screen.getByRole('menu')).toBeTruthy();
  const list = document.querySelector('.tb-lane [data-task]')!.parentElement as HTMLElement;
  // A scroll that leaves the button where it is keeps the menu.
  fireEvent.scroll(list);
  expect(screen.getByRole('menu')).toBeTruthy();
  // A scroll that carries the button away closes it.
  const rect = moveBtn().getBoundingClientRect();
  vi.spyOn(moveBtn(), 'getBoundingClientRect').mockReturnValue({ left: rect.left, right: rect.right, width: rect.width, height: rect.height, x: rect.x, y: rect.y - 80, top: rect.top - 80, bottom: rect.bottom - 80 } as DOMRect);
  fireEvent.scroll(list);
  expect(screen.queryByRole('menu')).toBeNull();
  await openMenu();
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.wheel(document.querySelector('.tb-lane [data-task]')!.parentElement as HTMLElement);
  expect(screen.queryByRole('menu')).toBeNull();
});
