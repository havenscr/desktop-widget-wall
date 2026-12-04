// @ts-ignore node's own file call; the stylesheet rules are read as text (vitest hands a stylesheet import back empty).
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { REFRESH_MS as REFRESH } from '../tasks/model';
import { TICK_UNDO_MS } from '../tasks/pendingTick';
import { ANNOUNCE_MS, TasksPlace } from './TasksPlace';

const date = (n: number, from: Date = new Date()) => {
  const d = new Date(from);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const row = (id: string, title: string, quadrant: string | null, due: number | null, extra: Record<string, unknown> = {}, from?: Date) => ({
  id,
  title,
  due_at: due === null ? null : date(due, from),
  due_is_all_day: true,
  quadrant,
  est: '30',
  tags: [],
  ...extra,
});
const tasksFrom = (from?: Date) => [
  row('a', 'Overdue urgent thing', 'q1', -2, {}, from),
  row('b', 'Due today important', 'q3', 0, { tags: [{ label: 'Work', icon: null, color: null }, { label: 'Phone Call', icon: null, color: null }, { label: 'Finance', icon: null, color: null }] }, from),
  row('c', 'Later this week', 'q2', 3, {}, from),
  row('d', 'Someday', 'q4', null, {}, from),
  row('e', 'Unrated item', null, null, {}, from),
];
const TASKS = tasksFrom();

const css = readFileSync('src/styles/tasks.css', 'utf8') as string;
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
/** The control row's polite summary . */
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
  expect(within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe('true');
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

it('a closed row puts its tag and marks in a right column under the chips; with no chip or estimate the marks take the first line', async () => {
  mocks.set('wall2_tasks_board', () => [
    row('m1', 'Marked and due', 'q1', -1, { tags: [{ label: 'Work', icon: null, color: null }], has_notes: true, links: 2, subtasks_total: 3, subtasks_done: 1 }),
    row('m2', 'Marked, nothing due', 'q4', null, { est: null, has_notes: true, files: 1 }),
    row('m3', 'No marks, due', 'q3', 0),
  ]);
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  await flush();
  const li = (id: string) => document.querySelector(`.tb-row[data-task="${id}"]`) as HTMLElement;
  const m1 = li('m1');
  const rc1 = m1.querySelector('.tb-main > .tb-rc') as HTMLElement;
  // The chips are the first line, the tag tile and marks the second, both inside the column; nothing follows the title outside it.
  expect(rc1.children[0].className).toBe('tb-rc-top');
  expect(rc1.children[0].textContent).toContain('Overdue');
  expect(rc1.children[1].className).toBe('tb-rc-marks');
  expect(rc1.children[1].querySelector('.t-tags')).toBeTruthy();
  expect(rc1.children[1].querySelector('.tb-marks')).toBeTruthy();
  expect(Array.from(m1.querySelector('.tb-main')!.children).map((c) => c.className.split(' ')[0])).toEqual(['tb-title', 'tb-rc']);
  // No chip, no estimate: the marks are the column's only line.
  const rc2 = li('m2').querySelector('.tb-rc') as HTMLElement;
  expect(rc2.querySelector('.tb-rc-top')).toBeNull();
  expect(rc2.children[0].className).toBe('tb-rc-marks');
  // A row with a chip and no marks has no second line.
  const rc3 = li('m3').querySelector('.tb-rc') as HTMLElement;
  expect(rc3.querySelector('.tb-rc-marks')).toBeNull();
  // The marks still reach a screen reader through the row's description.
  const info = document.getElementById(m1.querySelector('.tb-main')!.getAttribute('aria-describedby') ?? '');
  expect(info?.textContent).toContain('1 of 3 subtasks');
});

it('a task with no title shows and is named Untitled task', async () => {
  mocks.set('wall2_tasks_board', () => [row('z', '  ', 'q1', 0)]);
  render(<TasksPlace />);
  await flush();
  expect(screen.getByRole('button', { name: 'Open Untitled task' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mark done: Untitled task' })).toBeTruthy();
  expect(screen.getByText('Untitled task')).toBeTruthy();
});

/** Lanes that overflow: the lists are 300 px of a 2000 px column. */
function overflowing() {
  const spies = [vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000), vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)];
  return () => spies.forEach((m) => m.mockRestore());
}
const MANY = Array.from({ length: 12 }, (_, i) => row(`m${i}`, `Many ${i}`, 'q1', 0));

it('a lane that holds more than fits fades at its foot and has no "plus N more" row; a lane that fits has neither', async () => {
  mocks.set('wall2_tasks_board', () => [...MANY, row('z', 'Lone', 'q3', 0)]);
  const undo = overflowing();
  try {
    render(<TasksPlace />);
    await flush();
    const list = (name: string) => screen.getByRole('region', { name }).querySelector('.tb-list') as HTMLElement;
    expect(list('Urgent + Important').className).toMatch(/sb-fade-bottom over/);
    expect(list('Urgent + Important').className).not.toMatch(/\bend\b/);
    expect(screen.queryByText(/^plus \d+ more$/)).toBeNull();
    // Scrolled to its foot, the fade goes.
    const el = list('Urgent + Important');
    Object.defineProperty(el, 'scrollTop', { configurable: true, value: 1700 });
    fireEvent.scroll(el);
    expect(el.className).toMatch(/\bend\b/);
  } finally {
    undo();
  }
  // No overflow in jsdom's layout: no fade.
  cleanup();
  render(<TasksPlace />);
  await flush();
  expect(document.querySelectorAll('.tb-list.over')).toHaveLength(0);
});

it('the lane list takes the wall scrollbar: no scrollbar rules of its own, the shared fade class', () => {
  const rule = /\.tb-list \{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(rule).not.toMatch(/scrollbar-width/);
  expect(css).not.toMatch(/::-webkit-scrollbar/);
});

it('a closed row clamps its title to two lines, fading (never dots) when it runs past; an open row shows it whole', async () => {
  mocks.set('wall2_tasks_board', () => [row('long', 'A very long title that goes on and on and on', 'q1', 0)]);
  const undo = overflowing();
  try {
    render(<TasksPlace />);
    await flush();
    const title = () => document.querySelector('.tb-lane .tb-title') as HTMLElement;
    expect(title().className).toMatch(/clamp/);
    expect(title().className).toMatch(/clip/);
    fireEvent.click(screen.getByRole('button', { name: /^Open A very long title/ }));
    await flush();
    expect(title().className).not.toMatch(/clamp/);
    expect(title().className).not.toMatch(/clip/);
  } finally {
    undo();
  }
  const rule = /\.tb-title\.clamp \{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(rule).toMatch(/max-height:\s*52px/);
  expect(rule).not.toMatch(/text-overflow:\s*ellipsis/);
  expect(/\.tb-title\.clamp\.clip \{([^}]*)\}/.exec(css)?.[1] ?? '').toMatch(/mask-image/);
});

it('a short title is not faded', async () => {
  render(<TasksPlace />);
  await flush();
  expect(document.querySelectorAll('.tb-title.clip')).toHaveLength(0);
});

it('Now is gone: no Now list, no Now button on an open row, no Now chip', async () => {
  render(<TasksPlace />);
  await flush();
  expect(screen.queryByRole('list', { name: /^Now/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Open Overdue urgent thing/ }));
  await flush();
  expect(screen.queryByRole('button', { name: /Now/ })).toBeNull();
  expect(document.querySelector('.tb-nowchip, .tb-now, .tb-slot')).toBeNull();
});

it('the left column runs the count cards, the time bar card, then Create a Task', async () => {
  const fake = new Date(2026, 11, 3, 10, 0);
  vi.setSystemTime(fake);
  const at = (h: number) => new Date(2026, 11, 3, h).toISOString();
  mocks.set('wall2_meet_day', () => ({ events: [{ key: 'm1', title: 'Meeting', start: at(11), end: at(12) }] }));
  // The task dates are counted from the fake day, not from the real clock the module loaded under.
  mocks.set('wall2_tasks_board', () => tasksFrom(fake));
  render(<TasksPlace />);
  await flush();
  const wing = document.querySelector('.tasks-place > .wing') as HTMLElement;
  const kids = Array.from(wing.children).map((c) => c.className.split(' ')[0]);
  expect(kids).toEqual(['tp-tiles', 'tp-free', 'tb-addbar']);
  expect(wing.querySelectorAll('.tp-tiles .tp-tile').length).toBe(2);
  expect(wing.querySelector('.tasks')).toBeNull();
  // 10:00 to 17:00 is 7h, less the 1h meeting; the Today board holds two 30 minute tasks.
  expect(wing.querySelector('.tp-free-txt')?.textContent).toBe('6h free, 1h on the board');
  expect(wing.querySelector('.tp-free-facts')?.textContent).toMatch(/^\d+ due tomorrow\d+ with no estimate$/);
});

it.each([new Date(2026, 11, 3, 10, 0), new Date(2027, 0, 15, 10, 0)])('Free today counts the same on a fake day apart from the real one: %s', async (fake) => {
  vi.setSystemTime(fake);
  const at = (h: number) => new Date(fake.getFullYear(), fake.getMonth(), fake.getDate(), h).toISOString();
  mocks.set('wall2_meet_day', () => ({ events: [{ key: 'm1', title: 'Meeting', start: at(11), end: at(12) }] }));
  mocks.set('wall2_tasks_board', () => tasksFrom(fake));
  render(<TasksPlace />);
  await flush();
  expect(document.querySelector('.tasks-place > .wing .tp-free-txt')?.textContent).toBe('6h free, 1h on the board');
});

it('the time bar card stays once the working day is over and reads Day over', async () => {
  const fake = new Date(2026, 11, 3, 17, 30);
  vi.setSystemTime(fake);
  mocks.set('wall2_meet_day', () => ({ events: [] }));
  mocks.set('wall2_tasks_board', () => tasksFrom(fake));
  render(<TasksPlace />);
  await flush();
  expect(document.querySelector('.tp-free-txt')?.textContent).toBe('Day over, 1h on the board');
});

it.each([
  [new Date(2026, 11, 3, 16, 59), true],
  [new Date(2026, 11, 3, 17, 0), false],
])('the working day ends at 17:00: at %s the card reads free time: %s', async (fake, reads) => {
  vi.setSystemTime(fake);
  mocks.set('wall2_meet_day', () => ({ events: [] }));
  mocks.set('wall2_tasks_board', () => tasksFrom(fake));
  render(<TasksPlace />);
  await flush();
  const text = document.querySelector('.tp-free-txt')?.textContent;
  expect(text).toBe(reads ? '1m free, 1h on the board' : 'Day over, 1h on the board');
});

it('the time bar card stays while the calendar cannot be read', async () => {
  const fake = new Date(2026, 11, 3, 10, 0);
  vi.setSystemTime(fake);
  mocks.set('wall2_tasks_board', () => tasksFrom(fake));
  render(<TasksPlace />);
  await flush();
  const wing = document.querySelector('.tasks-place > .wing') as HTMLElement;
  expect(Array.from(wing.children).map((c) => c.className.split(' ')[0])).toEqual(['tp-tiles', 'tp-free', 'tb-addbar']);
  expect(wing.querySelector('.tp-free-txt')?.textContent).toBe('Calendar not read, 1h on the board');
});

it('Add left the top row: the control row holds the view chips, Find and the summary only', async () => {
  // A Wednesday, so the Friday sweep chip stays out of the row whatever day the test runs.
  vi.setSystemTime(new Date(2026, 11, 2, 12, 0));
  render(<TasksPlace />);
  await flush();
  const ctl = document.querySelector('.tb-ctl') as HTMLElement;
  expect(within(ctl).getAllByRole('button').map((b) => b.textContent?.trim())).toEqual(['Today', 'Week', 'All', 'Find']);
  expect(screen.getByRole('textbox', { name: 'Add a task' }).closest('.wing')).not.toBeNull();
});

const tile = (name: string) => within(document.querySelector('.tp-tiles') as HTMLElement).getByRole('group', { name }).querySelector('.tp-tile-n')?.textContent;

it('the count cards split overdue from due today; later and undated tasks count in neither', async () => {
  mocks.set('wall2_tasks_board', () => [
    row('o1', 'o1', 'q1', -5),
    row('o2', 'o2', 'q2', -1),
    row('t1', 't1', 'q3', 0),
    row('l1', 'l1', 'q3', 1),
    row('l2', 'l2', 'q4', 30),
    row('n1', 'n1', 'q4', null),
  ]);
  render(<TasksPlace />);
  await flush();
  expect(tile('Overdue')).toBe('2');
  expect(tile('Due today')).toBe('1');
});

it('the count cards follow the board, not the view or Find', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name: 'All' }));
  await flush();
  expect(tile('Overdue')).toBe('1');
  expect(tile('Due today')).toBe('1');
});

it('a ticked task leaves the count once its row is done', async () => {
  const gone = new Set<string>();
  mocks.set('wall2_tasks_board', () => TASKS.filter((x) => !gone.has(x.id)));
  mocks.set('wall2_task_done', (a) => void gone.add((a as { id: string }).id));
  render(<TasksPlace />);
  await flush();
  expect(tile('Overdue')).toBe('1');
  fireEvent.click(screen.getByRole('button', { name: 'Mark done: Overdue urgent thing' }));
  await flush(TICK_UNDO_MS + 2500);
  await flush(REFRESH);
  expect(tile('Overdue')).toBe('0');
});

it('the count cards show a dash while the board loads, then the numbers', async () => {
  let release: (v: unknown) => void = () => {};
  mocks.set('wall2_tasks_board', () => new Promise((r) => (release = r)));
  render(<TasksPlace />);
  await flush();
  expect(tile('Overdue')).toBe('\u2013');
  expect(tile('Due today')).toBe('\u2013');
  release(TASKS);
  await flush();
  expect(tile('Overdue')).toBe('1');
  expect(tile('Due today')).toBe('1');
});

it('the count cards read 0 when nothing is open', async () => {
  mocks.set('wall2_tasks_board', () => []);
  render(<TasksPlace />);
  await flush();
  expect(tile('Overdue')).toBe('0');
  expect(tile('Due today')).toBe('0');
});

it('the picked lane chip is an outline in the lane colour, not a teal fill; day chips keep the teal fill', () => {
  const body = (sel: string) => {
    const at = css.indexOf(sel + ' {');
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  };
  const picked = body(".tb-addlanes .tb-addchip[aria-pressed='true']");
  expect(picked).toContain('border-color: var(--lane)');
  expect(picked).not.toContain('background: var(--cyan)');
  expect(body('.tb-addlanes .tb-addchip')).toContain('border: 2px solid transparent');
  expect(body(".tb-addlanes .tb-addchip[data-lane='q2']")).toContain('--lane: var(--amber)');
  expect(body(".tb-chip[aria-pressed='true']")).toContain('background: var(--cyan)');
});

it('a ticked row shows Done., the struck title and Undo inside the board row', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Mark done: Due today important' }));
  const wait = document.querySelector('.tb-row.pending .tick-wait') as HTMLElement;
  expect(wait.textContent).toContain('Done.');
  expect(wait.querySelector('s')?.textContent).toBe('Due today important');
  expect(within(wait).getByRole('button', { name: 'Undo: Due today important' })).toBeTruthy();
});

it('the count cards do not move with Find: a query that hides every counted task leaves both counts', async () => {
  render(<TasksPlace />);
  await flush();
  expect([tile('Overdue'), tile('Due today')]).toEqual(['1', '1']);
  fireEvent.click(screen.getByRole('button', { name: 'Find' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Find a task' }), { target: { value: 'zzz nothing matches' } });
  await flush();
  expect(screen.queryByText('Overdue urgent thing')).toBeNull();
  expect(screen.queryByText('Due today important')).toBeNull();
  expect([tile('Overdue'), tile('Due today')]).toEqual(['1', '1']);
});
