import css from '../styles/tasks.css?raw';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { NOW_KEY } from '../tasks/board/nowStore';
import { REFRESH_MS } from '../tasks/model';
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
/** The control row's polite summary (the Now lane has its own status line). */
const summaryStatus = () => within(document.querySelector('.tb-ctl') as HTMLElement).getByRole('status');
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
  expect(summaryStatus().textContent).toBe('2 shown, 1h');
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
  expect(summaryStatus().textContent).toBe('5 shown, 2h 30m');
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
  expect(summaryStatus().textContent).toBe('1 shown, 30m');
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
  expect(summaryStatus().textContent).toBe('Not set up');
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
  expect(summaryStatus().textContent).toBe('5 shown, 2h 30m');
  expect(summaryStatus().getAttribute('aria-live')).toBe('polite');
  expect(summaryStatus().getAttribute('aria-atomic')).toBe('true');
  await flush(ANNOUNCE_MS);
  expect(summaryStatus().textContent).toBe('1 shown, 30m');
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
    expect(lane('Urgent + Important').getByText(/^plus \d+ more$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a task' }), { target: { value: 'zzz' } });
    await flush();
    expect(lane('Urgent + Important').getByText('Nothing here')).toBeTruthy();
    expect(lane('Urgent + Important').queryByText(/^plus \d+ more$/)).toBeNull();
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
  const btn = screen.getByRole('button', { name: 'Now is full' }) as HTMLButtonElement;
  // Off by aria-disabled, so it stays focusable and its reason is read; the click does nothing.
  expect(btn.disabled).toBe(false);
  expect(btn.getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByText('Now is full: finish or take one out')).toBeTruthy();
  expect(btn.getAttribute('aria-describedby')).toBe(screen.getByText('Now is full: finish or take one out').id);
  // A fourth add through the UI is refused: still three ids, none of them the new one.
  fireEvent.click(btn);
  expect(screen.getByRole('list', { name: 'Now, 3 of 3' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual(['a', 'b', 'c']);
  fireEvent.click(slots().getByRole('button', { name: 'Take out of Now: Later this week' }));
  expect(screen.getByRole('button', { name: 'Now' }).getAttribute('aria-disabled')).toBeNull();
});

it('drops stored ids that are no longer open on a board read', async () => {
  localStorage.setItem(NOW_KEY, JSON.stringify(['a', 'gone']));
  render(<TasksPlace />);
  await flush();
  expect(screen.getByRole('list', { name: 'Now, 1 of 3' })).toBeTruthy();
  // One read that misses an id keeps it; the second successive miss drops it.
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual(['a', 'gone']);
  await flush(REFRESH_MS);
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

it('an Undo inside the window keeps the task in its slot and never calls wall2_task_done', async () => {
  const done = vi.fn();
  mocks.set('wall2_task_done', done);
  localStorage.setItem(NOW_KEY, JSON.stringify(['a']));
  render(<TasksPlace />);
  await flush();
  fireEvent.click(slots().getByRole('button', { name: 'Mark done: Overdue urgent thing' }));
  // Ticked: the slot waits in its undo window, so the Undo control is showing.
  expect(slots().getAllByRole('button', { name: 'Undo: Overdue urgent thing' }).length).toBeGreaterThan(0);
  fireEvent.click(slots().getAllByRole('button', { name: 'Undo: Overdue urgent thing' })[0]);
  // Undone: no waiting state, no Undo control, the tick is a plain "Mark done" again.
  expect(slots().queryByRole('button', { name: 'Undo: Overdue urgent thing' })).toBeNull();
  expect(slots().getByRole('button', { name: 'Mark done: Overdue urgent thing' })).toBeTruthy();
  await flush(TICK_UNDO_MS + 3000);
  expect(done).not.toHaveBeenCalled();
  expect(slots().getByText('Overdue urgent thing')).toBeTruthy();
  expect(screen.getByRole('list', { name: 'Now, 1 of 3' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual(['a']);
});

it('an empty read keeps the Now ids; one miss keeps an id; two misses in a row drop it', async () => {
  localStorage.setItem(NOW_KEY, JSON.stringify(['a', 'b']));
  let list: unknown[] = TASKS;
  mocks.set('wall2_tasks_board', () => list);
  render(<TasksPlace />);
  await flush();
  const stored = () => JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]');
  expect(stored()).toEqual(['a', 'b']);
  // One empty read: nothing is wiped.
  list = [];
  await flush(REFRESH_MS);
  expect(stored()).toEqual(['a', 'b']);
  // The tasks come back: the count starts over.
  list = TASKS;
  await flush(REFRESH_MS);
  list = TASKS.filter((x) => x.id !== 'b');
  await flush(REFRESH_MS);
  expect(stored()).toEqual(['a', 'b']);
  // A second miss in a row drops only b.
  await flush(REFRESH_MS);
  expect(stored()).toEqual(['a']);
});

it('a tick fading out after one missed read does not count as a second miss', async () => {
  localStorage.setItem(NOW_KEY, JSON.stringify(['a', 'b']));
  let list: unknown[] = TASKS.filter((x) => x.id !== 'b');
  mocks.set('wall2_tasks_board', () => list);
  // The done call stays in flight, so no read follows it: only the fade happens.
  mocks.set('wall2_task_done', () => new Promise(() => undefined));
  render(<TasksPlace />);
  await flush();
  const stored = () => JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]');
  // One read missed b: it stays.
  expect(stored()).toEqual(['a', 'b']);
  // a is ticked from its slot and fades out with no new read in between.
  fireEvent.click(slots().getByRole('button', { name: 'Mark done: Overdue urgent thing' }));
  await flush(TICK_UNDO_MS);
  await flush(2500);
  expect(stored()).toEqual(['b']);
  // b comes back on the next read and keeps its slot.
  list = TASKS;
  await flush(REFRESH_MS);
  expect(stored()).toEqual(['b']);
});

it('Now prunes stale ids first, so a missed id cannot block the slot being filled', async () => {
  localStorage.setItem(NOW_KEY, JSON.stringify(['a', 'b', 'gone']));
  render(<TasksPlace />);
  await flush();
  // One read missed "gone": it is still stored and still takes a slot's worth of room.
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual(['a', 'b', 'gone']);
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  fireEvent.click(lane('Neither').getByRole('button', { name: 'Open Someday' }));
  expect(screen.getByRole('button', { name: 'Now' }).getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Now' }));
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? '[]')).toEqual(['a', 'b', 'd']);
});

it('taking a task out of Now moves focus to the next slot, then the one before, then the Now heading', async () => {
  localStorage.setItem(NOW_KEY, JSON.stringify(['a', 'b', 'c']));
  render(<TasksPlace />);
  await flush();
  const out = (title: string) => slots().getByRole('button', { name: `Take out of Now: ${title}` });
  out('Due today important').focus();
  fireEvent.click(out('Due today important'));
  expect(document.activeElement).toBe(out('Later this week'));
  out('Later this week').focus();
  fireEvent.click(out('Later this week'));
  expect(document.activeElement).toBe(out('Overdue urgent thing'));
  out('Overdue urgent thing').focus();
  fireEvent.click(out('Overdue urgent thing'));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Now' }));
});

it('finishing a task from a slot moves focus to the next slot when it leaves', async () => {
  let open = [...TASKS];
  mocks.set('wall2_tasks_board', () => open);
  mocks.set('wall2_task_done', (a) => {
    open = open.filter((t) => t.id !== (a as { id: string }).id);
  });
  localStorage.setItem(NOW_KEY, JSON.stringify(['a', 'b']));
  render(<TasksPlace />);
  await flush();
  const tick = slots().getByRole('button', { name: 'Mark done: Overdue urgent thing' });
  tick.focus();
  fireEvent.click(tick);
  await flush(TICK_UNDO_MS);
  await flush(2500);
  expect(screen.getByRole('list', { name: 'Now, 1 of 3' })).toBeTruthy();
  expect(document.activeElement).toBe(slots().getByRole('button', { name: 'Take out of Now: Due today important' }));
});

it('the Now status line reads the slot count as slots change', async () => {
  render(<TasksPlace />);
  await flush();
  const status = () => (document.querySelector('.tb-now') as HTMLElement).querySelector('[role=status]');
  expect(status()?.textContent).toBe('Now, 0 of 3');
  fireEvent.click(lane('Important').getByRole('button', { name: 'Open Due today important' }));
  fireEvent.click(screen.getByRole('button', { name: 'Now' }));
  expect(status()?.textContent).toBe('Now, 1 of 3');
  expect(status()?.getAttribute('aria-live')).toBe('polite');
});

it('a full Now says so on the button itself and keeps no extra line, no fade', () => {
  const rule = /\.tb-now-why \{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(rule).not.toMatch(/flex:\s*1 1 100%/);
  expect(css).not.toMatch(/\.tb-open:disabled/);
  expect(/\.tb-open\[aria-disabled='true'\] \{([^}]*)\}/.exec(css)?.[1] ?? '').not.toMatch(/opacity/);
});
