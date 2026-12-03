import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { NOW_KEY } from '../tasks/board/nowSlots';
import { TICK_UNDO_MS } from '../tasks/pendingTick';
import { ANNOUNCE_MS, TasksPlace } from './TasksPlace';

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
  localStorage.clear();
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
  await flush(ANNOUNCE_MS);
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
  await flush(ANNOUNCE_MS);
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
  await flush(ANNOUNCE_MS);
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

it('Escape in an open row closes it and puts focus back on its title', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Open Due today important' }));
  fireEvent.keyDown(screen.getByRole('button', { name: 'Open in AE Tasks' }), { key: 'Escape' });
  expect(screen.queryByRole('button', { name: 'Open in AE Tasks' })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open Due today important' }));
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

it('the live summary waits for typing to settle; the visible one updates at once', async () => {
  const { container } = render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  await flush(ANNOUNCE_MS);
  fireEvent.click(screen.getByRole('button', { name: 'Find' }));
  const box = screen.getByRole('textbox', { name: 'Find a task' });
  fireEvent.change(box, { target: { value: 'p' } });
  fireEvent.change(box, { target: { value: 'ph' } });
  expect(container.querySelector('.tb-sum')?.textContent).toBe('1 shown, 30m');
  expect(screen.getByRole('status').textContent).toBe('5 shown, 2h 30m');
  expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite');
  expect(screen.getByRole('status').getAttribute('aria-atomic')).toBe('true');
  await flush(ANNOUNCE_MS);
  expect(screen.getByRole('status').textContent).toBe('1 shown, 30m');
});

it('closing Find with the X puts focus back on the Find button', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Find' }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear find' }));
  await flush();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Find' }));
});

it('an open row closes when its task leaves the board', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Open Due today important' }));
  expect(screen.getByRole('button', { name: 'Open in AE Tasks' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Week' }));
  fireEvent.click(screen.getByRole('button', { name: 'Find' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Find a task' }), { target: { value: 'later' } });
  expect(screen.queryByText('Due today important')).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Find a task' }), { target: { value: '' } });
  // Back on the board, the row is closed, not still open.
  expect(screen.queryByRole('button', { name: 'Open in AE Tasks' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Open Due today important' }).getAttribute('aria-expanded')).toBe('false');
});

it('a row button points at its detail, and a closed one is described by its chips', async () => {
  render(<TasksPlace />);
  await flush();
  const closed = screen.getByRole('button', { name: 'Open Overdue urgent thing' });
  const info = document.getElementById(closed.getAttribute('aria-describedby') ?? '');
  expect(info?.textContent).toContain('Overdue');
  expect(info?.textContent).toContain('Overdue 30');
  expect(closed.getAttribute('aria-controls')).toBeNull();
  fireEvent.click(closed);
  const open = screen.getByRole('button', { name: 'Close Overdue urgent thing' });
  expect(open.getAttribute('aria-expanded')).toBe('true');
  const detail = document.getElementById(open.getAttribute('aria-controls') ?? '');
  expect(detail?.textContent).toContain('Open in AE Tasks');
});

it('a task with no title shows and is named Untitled task', async () => {
  mocks.set('wall2_tasks_board', () => [row('z', '  ', 'q1', 0)]);
  render(<TasksPlace />);
  await flush();
  expect(screen.getByRole('button', { name: 'Open Untitled task' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mark done: Untitled task' })).toBeTruthy();
  expect(screen.getByText('Untitled task')).toBeTruthy();
});

it('a lane that overflowed shows no "plus N more" once every row is filtered out', async () => {
  const many = Array.from({ length: 12 }, (_, i) => row(`m${i}`, `Many ${i}`, 'q1', 0));
  mocks.set('wall2_tasks_board', () => many);
  const heights = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
  const room = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
  const top = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return Array.from(this.parentElement?.children ?? []).indexOf(this) * 100;
  });
  const high = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100);
  try {
    render(<TasksPlace />);
    await flush();
    expect(screen.getByText(/^plus \d+ more$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a task' }), { target: { value: 'zzz' } });
    await flush();
    expect(lane('Urgent + Important').getByText('Nothing here')).toBeTruthy();
    expect(screen.queryByText(/^plus \d+ more$/)).toBeNull();
  } finally {
    [heights, room, top, high].forEach((m) => m.mockRestore());
  }
});

const slots = () => within(screen.getByRole('list', { name: /^Now, \d of 3$/ }));

it('shows three empty slots under a labelled list, "Now, 0 of 3"', async () => {
  render(<TasksPlace />);
  await flush();
  expect(screen.getByRole('list', { name: 'Now, 0 of 3' })).toBeTruthy();
  expect(slots().getAllByText('Free slot: open a task and tap Now')).toHaveLength(3);
});

it('fills slots from the stored ids with the whole title, due chip and estimate, and a Now chip on the lane row', async () => {
  localStorage.setItem(NOW_KEY, JSON.stringify(['a']));
  render(<TasksPlace />);
  await flush();
  expect(screen.getByRole('list', { name: 'Now, 1 of 3' })).toBeTruthy();
  const slot = slots().getByText('Overdue urgent thing').closest('li') as HTMLElement;
  expect(within(slot).getByText('Overdue')).toBeTruthy();
  expect(within(slot).getByText('30 m')).toBeTruthy();
  expect(within(slot).getByRole('button', { name: 'Take out of Now: Overdue urgent thing' })).toBeTruthy();
  expect(slots().getAllByText('Free slot: open a task and tap Now')).toHaveLength(2);
  const rowEl = lane('Urgent + Important').getByText('Overdue urgent thing').closest('li') as HTMLElement;
  expect(within(rowEl).getByText('Now')).toBeTruthy();
  expect(lane('Important').getByText('Due today important').closest('li')?.textContent).not.toMatch(/Now/);
});

it('the Now button on an open row fills a slot; Out of Now takes it back out', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(lane('Important').getByRole('button', { name: 'Open Due today important' }));
  fireEvent.click(screen.getByRole('button', { name: 'Now' }));
  expect(screen.getByRole('list', { name: 'Now, 1 of 3' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual(['b']);
  fireEvent.click(screen.getByRole('button', { name: 'Out of Now' }));
  expect(screen.getByRole('list', { name: 'Now, 0 of 3' })).toBeTruthy();
});

it('with three slots full the Now button is disabled and says why; a slot out re-enables it', async () => {
  localStorage.setItem(NOW_KEY, JSON.stringify(['a', 'b', 'c']));
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  fireEvent.click(lane('Neither').getByRole('button', { name: 'Open Someday' }));
  const btn = screen.getByRole('button', { name: 'Now' }) as HTMLButtonElement;
  expect(btn.disabled).toBe(true);
  expect(screen.getByText('Now is full: finish or take one out')).toBeTruthy();
  expect(btn.getAttribute('aria-describedby')).toBe(screen.getByText('Now is full: finish or take one out').id);
  fireEvent.click(btn);
  expect(screen.getByRole('list', { name: 'Now, 3 of 3' })).toBeTruthy();
  fireEvent.click(slots().getByRole('button', { name: 'Take out of Now: Later this week' }));
  expect((screen.getByRole('button', { name: 'Now' }) as HTMLButtonElement).disabled).toBe(false);
});

it('drops stored ids that are no longer open on a board read', async () => {
  localStorage.setItem(NOW_KEY, JSON.stringify(['a', 'gone']));
  render(<TasksPlace />);
  await flush();
  expect(screen.getByRole('list', { name: 'Now, 1 of 3' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual(['a']);
});

it('a task done from a slot frees its slot once the undo window passes', async () => {
  let open = [...TASKS];
  mocks.set('wall2_tasks_board', () => open);
  mocks.set('wall2_task_done', (a) => {
    open = open.filter((t) => t.id !== (a as { id: string }).id);
  });
  localStorage.setItem(NOW_KEY, JSON.stringify(['a']));
  render(<TasksPlace />);
  await flush();
  fireEvent.click(slots().getByRole('button', { name: 'Mark done: Overdue urgent thing' }));
  expect(screen.getByRole('list', { name: 'Now, 1 of 3' })).toBeTruthy();
  await flush(TICK_UNDO_MS);
  await flush(2500);
  expect(screen.getByRole('list', { name: 'Now, 0 of 3' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual([]);
});

it('an Undo inside the window keeps the task in its slot', async () => {
  localStorage.setItem(NOW_KEY, JSON.stringify(['a']));
  render(<TasksPlace />);
  await flush();
  fireEvent.click(slots().getByRole('button', { name: 'Mark done: Overdue urgent thing' }));
  fireEvent.click(slots().getAllByRole('button', { name: 'Undo: Overdue urgent thing' })[0]);
  await flush(TICK_UNDO_MS + 100);
  expect(slots().getByText('Overdue urgent thing')).toBeTruthy();
});
