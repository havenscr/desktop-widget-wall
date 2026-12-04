import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { TasksPlace } from './TasksPlace';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const FRI = new Date(2026, 10, 13, 10, 24);
const WED = new Date(2026, 10, 11, 10, 24);
const ago = (d: number) => new Date(2026, 10, 13 - d, 9).toISOString();
const item = (id: string, title: string, o: Record<string, unknown> = {}) => ({ id, title, due_at: null, due_is_all_day: false, quadrant: 'q1', est: null, tags: [], updated_at: ago(1), ...o });
const board = () => [
  item('a', 'Alpha late', { due_at: '2026-11-04T00:00:00Z', due_is_all_day: true }),
  item('b', 'Bravo idle', { updated_at: ago(40), quadrant: 'q3' }),
  item('c', 'Charlie fresh'),
];
let dues: { id: string; due: string }[] = [];
let dones: string[] = [];
let moves: { id: string; lane: string }[] = [];
let dueFails = false;

const start = async (when: Date) => {
  vi.setSystemTime(when);
  render(<TasksPlace />);
  await flush();
};
const chip = () => screen.queryByRole('button', { name: /Friday sweep/ });
const key = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });
// A decision locks the keys for 400 ms; a press waits it out.
const press = async (name: string) => {
  fireEvent.click(key(name));
  await flush(450);
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  dues = [];
  dones = [];
  moves = [];
  dueFails = false;
  mocks.set('wall2_tasks_board', () => board());
  mocks.set('wall2_task_due', async (a) => {
    dues.push(a as { id: string; due: string });
    if (dueFails) throw new Error('The service answered 500');
  });
  mocks.set('wall2_task_done', async (a) => void dones.push((a as { id: string }).id));
  mocks.set('wall2_task_move', async (a) => void moves.push(a as { id: string; lane: string }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('the chip shows on a Friday with the stale count, and not on another day', async () => {
  await start(FRI);
  expect(chip()?.textContent).toBe('Friday sweep 2');
  cleanup();
  await start(WED);
  expect(chip()).toBeNull();
});

it('a card shows the task, a progress line and four keys; Keep writes nothing and is remembered for the week', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  expect(screen.getByRole('heading', { name: 'Alpha late' })).toBeTruthy();
  expect(document.querySelector('.sw-count')?.textContent).toBe('1 of 2');
  expect(['Keep', 'Next week', 'Move', 'Close'].map((n) => key(n).textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Keep'), expect.stringContaining('Next week'), expect.stringContaining('Move'), expect.stringContaining('Close')]));
  await press('Keep');
  expect(dues.length + dones.length + moves.length).toBe(0);
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem('wall2.tasks.sweep')!).ids).toEqual(['a']);
});

it('Next week writes the coming Monday, Close ticks done, then the done screen tallies and the chip is gone', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  expect(dues).toEqual([{ id: 'a', due: 'next_week' }]);
  await press('Close');
  expect(dones).toEqual(['b']);
  expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
  expect(document.querySelector('[data-tally="Next week"] dd')?.textContent).toBe('1');
  expect(document.querySelector('[data-tally="Closed"] dd')?.textContent).toBe('1');
  fireEvent.click(screen.getByRole('button', { name: 'Back to the board' }));
  await flush();
  expect(chip()).toBeNull();
});

it('Move opens the Move menu and writes the picked lane', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Move');
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Neither' }));
  await flush();
  expect(moves).toEqual([{ id: 'a', lane: 'q4' }]);
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
});

const back = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^Back to \d+ that did not save/ }));
  await flush(450);
};

it('a failed write keeps its place: the pass goes on, then the task comes back with the reason; Try again retries', async () => {
  dueFails = true;
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  await press('Keep');
  expect(screen.getByRole('heading', { name: 'Not everything saved' })).toBeTruthy();
  await back();
  expect(screen.getByRole('heading', { name: 'Alpha late' })).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('Could not set the due date: The service answered 500');
  dueFails = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await flush(450);
  expect(dues.length).toBe(2);
  expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
});

it('a failure behind the pass never swaps the card under the finger', async () => {
  dueFails = true;
  mocks.set('wall2_tasks_board', () => [...board(), item('d', 'Delta idle', { updated_at: ago(30) })]);
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  expect(document.querySelector('.sw-note')?.textContent).toContain('1 did not save');
  await press('Keep');
  expect(screen.getByRole('heading', { name: 'Delta idle' })).toBeTruthy();
});

it('Skip drops a failed task without a write; Escape and Done for now close the sweep', async () => {
  dueFails = true;
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  await press('Keep');
  await back();
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  await flush(450);
  expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
  expect(document.querySelector('[data-tally="Skipped"] dd')?.textContent).toBe('1');
  fireEvent.keyDown(screen.getByRole('region', { name: 'Friday sweep' }), { key: 'Escape' });
  await flush();
  expect(screen.queryByRole('region', { name: 'Friday sweep' })).toBeNull();
  expect(JSON.parse(localStorage.getItem('wall2.tasks.sweep')!).ids).toEqual(['b']);
});

const stored = () => JSON.parse(localStorage.getItem('wall2.tasks.sweep') ?? '{"ids":[]}').ids as string[];

it('a kept task is asked again next Friday on a wall left running', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Keep');
  await press('Keep');
  fireEvent.click(screen.getByRole('button', { name: 'Back to the board' }));
  await flush();
  expect(chip()).toBeNull();
  vi.setSystemTime(new Date(2026, 10, 20, 10, 24));
  await flush(30_000);
  expect(chip()?.textContent).toBe('Friday sweep 2');
});

it('every settled decision is stored for the week, so a reload does not bring them back', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  await press('Close');
  expect(stored().sort()).toEqual(['a', 'b']);
  cleanup();
  await start(FRI);
  expect(chip()).toBeNull();
});

it('leaving while a write is pending, then it fails: the task is not stored and comes back on the chip', async () => {
  let fail: (e: Error) => void = () => {};
  mocks.set('wall2_task_due', () => new Promise<void>((_, rej) => (fail = rej)));
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  fireEvent.click(screen.getByRole('button', { name: 'Done for now' }));
  await flush();
  expect(stored()).toEqual([]);
  await act(async () => {
    fail(new Error('The service answered 500'));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(stored()).toEqual([]);
  expect(chip()?.textContent).toBe('Friday sweep 2');
});

it('each board read refreshes the card and drops tasks that left the board', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  expect(screen.getByRole('heading', { name: 'Alpha late' })).toBeTruthy();
  mocks.set('wall2_tasks_board', () => [item('a', 'Alpha renamed', { due_at: '2026-11-04T00:00:00Z', due_is_all_day: true, quadrant: 'q2' }), item('c', 'Charlie fresh')]);
  await flush(120_000);
  expect(screen.getByRole('heading', { name: 'Alpha renamed' })).toBeTruthy();
  expect(document.querySelector('.sw-count')?.textContent).toBe('1 of 1');
  await press('Keep');
  expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
  expect(stored()).toEqual(['a']);
});

it('the current task leaving the board moves to the next one, and a tap meant for it is ignored', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  const staleKey = key('Close');
  const stale = staleKey.dataset.task;
  mocks.set('wall2_tasks_board', () => board().filter((x) => x.id !== 'a'));
  await flush(120_000);
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  staleKey.dataset.task = stale;
  fireEvent.click(staleKey);
  await flush(450);
  expect(dones).toEqual([]);
});

it('a double tap on Close closes one task only, and a held Enter does not act', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  const close = key('Close');
  fireEvent.click(close);
  fireEvent.click(close);
  await flush();
  expect(dones).toEqual(['a']);
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  await flush(450);
  const held = fireEvent.keyDown(key('Close'), { key: 'Enter', repeat: true });
  expect(held).toBe(false);
});

it('the Move menu is shut when the card changes', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Move');
  expect(screen.getByRole('menuitemradio', { name: 'Neither' })).toBeTruthy();
  await press('Keep');
  expect(screen.queryByRole('menuitemradio', { name: 'Neither' })).toBeNull();
});

it('closing the sweep returns focus to the chip while it shows, else to Find', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Done for now' }));
  await flush();
  expect(document.activeElement).toBe(chip());
  fireEvent.click(chip()!);
  await flush();
  await press('Keep');
  await press('Keep');
  fireEvent.click(screen.getByRole('button', { name: 'Back to the board' }));
  await flush();
  expect(chip()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Find/ }));
});
