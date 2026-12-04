import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { TasksPlace } from './TasksPlace';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
type Est = '15' | '30' | '45' | '60plus' | null;
const item = (id: string, title: string, est: Est) => ({ id, title, due_at: null, due_is_all_day: false, quadrant: 'q1', est, tags: [] });
let board = [item('a', 'Alpha task', '30'), item('b', 'Bravo task', null)];
let writes: { id: string; estimate: string }[] = [];
let reads = 0;
let estImpl: (a: { id: string; estimate: string }) => Promise<void> = async () => {};

const rowOf = (id: string) => document.querySelector(`[data-task=${id}]`) as HTMLElement | null;
const open = async (title: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: `Open ${title}` }));
  await flush();
};
const estBtn = () => rowOf(openId())!.querySelector('.tb-est-btn') as HTMLElement;
const openId = () => (document.querySelector('.tb-row.open') as HTMLElement).dataset.task!;
const openMenu = async () => {
  fireEvent.click(estBtn());
  await flush();
};
const menuItems = () => Array.from(document.querySelectorAll<HTMLElement>('.tb-est-menu [role^="menuitem"]'));
const entries = () => menuItems().map((b) => b.textContent?.trim());
const pick = async (name: string) => {
  fireEvent.click(menuItems().find((b) => b.textContent?.trim() === name)!);
  await flush();
};
const note = () => (document.querySelector('[data-est-note]') as HTMLElement).textContent;
const chipOf = (id: string) => rowOf(id)!.querySelector('.tb-facts .tb-est-btn[data-has-est]')?.textContent ?? null;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 2, 8, 12, 0));
  board = [item('a', 'Alpha task', '30'), item('b', 'Bravo task', null)];
  writes = [];
  reads = 0;
  estImpl = async () => {};
  mocks.set('wall2_tasks_board', () => (reads += 1, board));
  mocks.set('wall2_task_estimate', (a) => {
    const args = a as { id: string; estimate: string };
    writes.push(args);
    return estImpl(args).then(() => {
      const est = args.estimate === 'clear' ? null : (args.estimate as Est);
      board = board.map((t) => (t.id === args.id ? { ...t, est } : t));
    });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('Estimate is a chip beside the estimate display (the action line keeps its four buttons), and opens a menu with the current size marked; Clear estimate shows only for a task that has one', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  const acts = document.querySelector('.tb-acts') as HTMLElement;
  expect(within(acts).getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Open in AE Tasks', 'Move', 'Due', 'Tags']);
  expect(estBtn().textContent).toBe('30 m');
  expect(estBtn().getAttribute('aria-label')).toBe('Estimate 30 m');
  expect(estBtn().closest('.tb-facts')).toBeTruthy();
  await openMenu();
  expect(screen.getByRole('menu', { name: 'Estimate' })).toBeTruthy();
  expect(entries()).toEqual(['15 min', '30 min', '45 min', '1 hr or more', 'Clear estimate']);
  expect(screen.getByRole('menuitemradio', { name: '30 min' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('menuitemradio', { name: '15 min' }).getAttribute('aria-checked')).toBe('false');
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'Close Alpha task' }));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Open Bravo task' }));
  await flush();
  await openMenu();
  expect(entries()).toEqual(['15 min', '30 min', '45 min', '1 hr or more']);
  expect(estBtn().textContent).toBe('Estimate');
});

it('arrow keys walk the items; Escape closes the menu first and focus returns to the button, a second Escape closes the row', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  const items = menuItems();
  // The current size cannot be picked, so focus starts on the first that can.
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items[1]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'End' });
  expect(document.activeElement).toBe(items[items.length - 1]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(items[items.length - 1]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Home' });
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(estBtn());
  expect(rowOf('a')!.hasAttribute('data-open')).toBe(true);
  fireEvent.keyDown(estBtn(), { key: 'Escape' });
  await flush();
  expect(rowOf('a')!.hasAttribute('data-open')).toBe(false);
});

it('a pick changes the estimate chip at once, writes the typed choice, and reads the board again', async () => {
  let release: () => void = () => {};
  estImpl = () => new Promise<void>((r) => (release = r));
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  const before = reads;
  await openMenu();
  await pick('45 min');
  expect(writes).toEqual([{ id: 'a', estimate: '45' }]);
  expect(chipOf('a')).toBe('45 m');
  expect(estBtn().getAttribute('aria-disabled')).toBe('true');
  expect(estBtn().getAttribute('aria-label')).toBe('Setting estimate');
  expect(note()).toMatch(/^Estimate 45 minutes\.?$/);
  release();
  await flush();
  expect(reads).toBeGreaterThan(before);
  expect(estBtn().getAttribute('aria-disabled')).toBeNull();
  expect(chipOf('a')).toBe('45 m');
});

it('Clear estimate writes clear and the chip goes; 1 hr or more writes 60plus', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Clear estimate');
  expect(writes).toEqual([{ id: 'a', estimate: 'clear' }]);
  expect(chipOf('a')).toBeNull();
  expect(note()).toMatch(/^Estimate cleared\.?$/);
  await openMenu();
  await pick('1 hr or more');
  expect(writes[1]).toEqual({ id: 'a', estimate: '60plus' });
  expect(chipOf('a')).toBe('60+ m');
});

it('a failed change puts the estimate back, opens the row again with the reason, and reads the board again', async () => {
  estImpl = () => Promise.reject(new Error('The service answered 500'));
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  const before = reads;
  await openMenu();
  await pick('15 min');
  await flush();
  const row = rowOf('a')!;
  expect(row.hasAttribute('data-open')).toBe(true);
  expect(within(row).getByRole('alert').textContent).toBe('Could not set the estimate: The service answered 500');
  expect(chipOf('a')).toBe('30 m');
  expect(reads).toBeGreaterThan(before);
  expect(note()).toMatch(/^Could not set the estimate: The service answered 500\.?$/);
  // A new try clears the reason.
  estImpl = async () => {};
  await openMenu();
  await pick('15 min');
  await flush();
  expect(document.querySelector('[data-task=a] [role=alert]')).toBeNull();
  expect(chipOf('a')).toBe('15 m');
});

it('a second pick of the same task while one runs is ignored', async () => {
  estImpl = () => new Promise<void>(() => {});
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('15 min');
  fireEvent.click(estBtn());
  await flush();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(writes).toHaveLength(1);
});
