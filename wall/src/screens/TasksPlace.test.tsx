import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { TICK_UNDO_MS } from '../tasks/pendingTick';
import { TasksPlace } from './TasksPlace';

const date = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const row = (id: string, title: string, quadrant: string | null, due: number | null, extra: Record<string, unknown> = {}) => ({
  id,
  title,
  due_at: due === null ? null : date(due),
  due_is_all_day: true,
  quadrant,
  est: '30',
  tags: [],
  ...extra,
});
const TASKS = [
  row('a', 'Overdue urgent thing', 'q1', -2),
  row('b', 'Due today important', 'q3', 0, { tags: [{ label: 'Work', icon: null, color: null }, { label: 'Phone Call', icon: null, color: null }, { label: 'Finance', icon: null, color: null }] }),
  row('c', 'Later this week', 'q2', 3),
  row('d', 'Someday', 'q4', null),
  row('e', 'Unrated item', null, null),
];

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const lane = (name: string) => within(screen.getByRole('region', { name }));

beforeEach(() => {
  vi.useFakeTimers();
  mocks.set('wall2_tasks_board', () => TASKS);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('opens on Today: overdue and due today in their lanes, with counts and a summary', async () => {
  render(<TasksPlace />);
  await flush();
  expect(lane('Urgent + Important').getByText('Overdue urgent thing')).toBeTruthy();
  expect(lane('Important').getByText('Due today important')).toBeTruthy();
  expect(screen.queryByText('Later this week')).toBeNull();
  expect(screen.getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('status').textContent).toBe('2 shown, 1h');
  expect(lane('Urgent').getByText('Nothing here')).toBeTruthy();
});

it('Week adds the next six days and All shows unrated tasks in Neither', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Week' }));
  expect(lane('Urgent').getByText('Later this week')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(lane('Neither').getByText('Someday')).toBeTruthy();
  expect(lane('Neither').getByText('Unrated item')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('5 shown, 2h 30m');
});

it('Find narrows by title or tag', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  fireEvent.click(screen.getByRole('button', { name: 'Find' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Find a task' }), { target: { value: 'phone' } });
  expect(screen.getByText('Due today important')).toBeTruthy();
  expect(screen.queryByText('Someday')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('1 shown, 30m');
});

it('a tapped row opens in place with every tag and Open in AE Tasks; only one row is open', async () => {
  const opened: unknown[] = [];
  mocks.set('wall2_open_task', (a) => void opened.push(a));
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Open Due today important' }));
  expect(screen.getByText('Finance')).toBeTruthy();
  expect(screen.getByText('Phone Call')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Open in AE Tasks' }));
  expect(opened).toEqual([{ id: 'b' }]);
  // Another row opens and the first closes.
  fireEvent.click(screen.getByRole('button', { name: 'Open Overdue urgent thing' }));
  expect(screen.getAllByRole('button', { expanded: true })).toHaveLength(1);
  expect(screen.queryByText('Finance')).toBeNull();
  // Tapping the open row closes it.
  fireEvent.click(screen.getByRole('button', { name: 'Close Overdue urgent thing' }));
  expect(screen.queryByRole('button', { name: 'Open in AE Tasks' })).toBeNull();
});

it('a tick waits out the undo window, then completes through wall2_task_done', async () => {
  const done: unknown[] = [];
  mocks.set('wall2_task_done', (a) => void done.push(a));
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Mark done: Due today important' }));
  expect(done).toEqual([]);
  await flush(TICK_UNDO_MS + 100);
  expect(done).toEqual([{ id: 'b' }]);
});

it('says so when the task app is not set up or the read failed first', async () => {
  mocks.set('wall2_tasks_board', () => Promise.reject(new Error('not-configured')));
  render(<TasksPlace />);
  await flush();
  expect(screen.getByRole('status').textContent).toBe('Not set up');
});
