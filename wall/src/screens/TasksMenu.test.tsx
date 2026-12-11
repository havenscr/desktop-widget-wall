import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { REFRESH_MS } from '../tasks/model';
import { TasksPlace } from './TasksPlace';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const item = (id: string, title: string, quadrant: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  title,
  due_at: `${day(0)}`,
  due_is_all_day: true,
  quadrant,
  est: '30',
  tags: [],
  list: 'AE Work',
  ...extra,
});
let board: ReturnType<typeof item>[] = [];
let sent: [string, unknown][] = [];
let reads = 0;
let fail: string | null = null;
let hold: string | null = null;
let release: () => void = () => {};
let lists = ['AE Work', 'Home'];

const card = (title: string) => screen.getByRole('button', { name: `Edit ${title}` });
const menu = () => screen.getByRole('menu', { name: /^Actions for / });
const queryMenu = () => screen.queryByRole('menu', { name: /^Actions for / });
const items = (root: ParentNode = document) => Array.from(root.querySelectorAll<HTMLElement>('.tm-mi'));
const label = (b: HTMLElement) => b.querySelector('.tm-label')?.textContent ?? '';
// A menu item by its label (exact), or by a pattern tested against its label and hint.
const mi = (name: string | RegExp) => {
  const found = items().filter((b) => (typeof name === 'string' ? label(b) === name : name.test(b.textContent ?? '')));
  if (found.length !== 1) throw new Error(`${found.length} menu items match ${String(name)}`);
  return found[0]!;
};
const focused = () => (document.activeElement as HTMLElement | null)?.dataset.item ?? document.activeElement?.getAttribute('role');
const key = (k: string, extra: Record<string, unknown> = {}) => fireEvent.keyDown(document.activeElement!, { key: k, ...extra });
const commands = (cmd: string) => sent.filter(([c]) => c === cmd).map(([, a]) => a);
// jsdom lays nothing out: each card's box is 600 by 60 at the origin, so a right-click at (100, 20) lands inside it.
const rclick = async (title: string) => {
  fireEvent.contextMenu(card(title), { clientX: 100, clientY: 20 });
  await flush();
};
const openByKey = async (title: string) => {
  const c = card(title);
  c.focus();
  fireEvent.keyDown(c, { key: 'ContextMenu' });
  await flush();
  return c;
};

const realRect = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.classList.contains('tb-main')) return { left: 0, top: 0, right: 600, bottom: 60, width: 600, height: 60, x: 0, y: 0 } as DOMRect;
    // A card's row is 67 px tall (66 and its rule).
    if (this.classList.contains('tb-row')) return { left: 0, top: 0, right: 600, bottom: 67, width: 600, height: 67, x: 0, y: 0 } as DOMRect;
    return realRect.call(this);
  };
  localStorage.clear();
  vi.useFakeTimers();
  board = [item('a', 'Alpha task', 'q1'), item('b', 'Bravo task', 'q3', { list: 'Home', est: null })];
  sent = [];
  reads = 0;
  fail = null;
  hold = null;
  lists = ['AE Work', 'Home'];
  mocks.set('wall2_tasks_board', () => (reads += 1, board));
  mocks.set('wall2_tasks_lists', () => lists);
  mocks.set('wall2_task_tag_list', () => []);
  for (const cmd of ['wall2_task_move', 'wall2_task_estimate', 'wall2_task_list', 'wall2_task_done', 'wall2_task_title', 'wall2_task_kind', 'wall2_task_delete']) {
    mocks.set(cmd, (a) => {
      sent.push([cmd, a]);
      // A held write waits until `release()`.
      if (hold === cmd) return new Promise<undefined>((r) => (release = () => r(undefined)));
      if (fail === cmd) throw new Error('The service answered 500');
      const { id, lane } = a as { id: string; lane?: string };
      if (cmd === 'wall2_task_move') board = board.map((t) => (t.id === id ? { ...t, quadrant: lane === 'clear' ? null : lane! } : t));
      if (cmd === 'wall2_task_kind' || cmd === 'wall2_task_delete') board = board.filter((t) => t.id !== id);
      return undefined;
    });
  }
});
afterEach(() => {
  Element.prototype.getBoundingClientRect = realRect;
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('a right-click opens the menu on the row; the menu itself takes focus so no item looks picked', async () => {
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  expect(menu().getAttribute('aria-label')).toBe('Actions for Alpha task');
  expect(document.activeElement).toBe(menu());
  expect(items(menu()).map(label)).toEqual([
    'Open',
    'Complete',
    'Quadrant',
    'Snooze',
    'Estimate',
    'Move to list',
    'Turn into note',
    'Copy title',
    'Delete',
  ]);
  // Down walks from the top.
  key('ArrowDown');
  expect(focused()).toBe('open');
});

it('the ContextMenu key and Shift+F10 open it with focus on Open; Escape closes it and focus goes back to the row', async () => {
  render(<TasksPlace />);
  await flush();
  const c = await openByKey('Alpha task');
  expect(focused()).toBe('open');
  key('Escape');
  await flush(20);
  expect(queryMenu()).toBeNull();
  expect(document.activeElement).toBe(c);
  fireEvent.keyDown(c, { key: 'F10', shiftKey: true });
  await flush();
  expect(focused()).toBe('open');
  key('Tab');
  await flush(20);
  expect(queryMenu()).toBeNull();
  expect(document.activeElement).toBe(c);
  // F10 alone opens nothing.
  fireEvent.keyDown(c, { key: 'F10' });
  await flush();
  expect(queryMenu()).toBeNull();
});

it('a press held 500 ms opens the menu and its click opens nothing; a shorter press opens the editor', async () => {
  render(<TasksPlace />);
  await flush();
  const c = card('Alpha task');
  fireEvent.pointerDown(c, { button: 0, clientX: 100, clientY: 100 });
  await flush(499);
  expect(queryMenu()).toBeNull();
  await flush(1);
  expect(queryMenu()).not.toBeNull();
  fireEvent.pointerUp(c);
  fireEvent.click(c);
  await flush();
  expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
  fireEvent.pointerUp(window);
  await flush(1);
  // A press anywhere else closes the menu; a short press then opens the editor as before.
  fireEvent.pointerDown(document.body);
  await flush();
  expect(queryMenu()).toBeNull();
  fireEvent.pointerDown(c, { button: 0, clientX: 100, clientY: 100 });
  await flush(200);
  fireEvent.pointerUp(c);
  fireEvent.click(c);
  await flush();
  expect(queryMenu()).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Edit task' })).toBeTruthy();
});

it('a press that moves more than 12 px opens no menu and its click opens nothing; 12 px is still a hold', async () => {
  render(<TasksPlace />);
  await flush();
  const c = card('Alpha task');
  fireEvent.pointerDown(c, { button: 0, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(c, { clientX: 113, clientY: 100 });
  await flush(600);
  expect(queryMenu()).toBeNull();
  fireEvent.pointerUp(c);
  fireEvent.click(c);
  await flush();
  expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
  fireEvent.pointerUp(window);
  await flush(1);
  fireEvent.pointerDown(c, { button: 0, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(c, { clientX: 112, clientY: 100 });
  await flush(500);
  expect(queryMenu()).not.toBeNull();
});

it('the keys walk the menu: Up, Down, Home, End; Right opens a flyout on its first item; Left and Escape go back', async () => {
  render(<TasksPlace />);
  await flush();
  await openByKey('Alpha task');
  key('ArrowUp');
  expect(focused()).toBe('delete');
  key('Home');
  expect(focused()).toBe('open');
  key('End');
  expect(focused()).toBe('delete');
  key('ArrowDown');
  expect(focused()).toBe('open');
  // Disabled items are walked too.
  for (let i = 0; i < 6; i++) key('ArrowDown');
  expect(focused()).toBe('note');
  key('ArrowRight');
  await flush();
  expect(screen.queryAllByRole('menu')).toHaveLength(1);
  for (let i = 0; i < 4; i++) key('ArrowUp');
  expect(focused()).toBe('quadrant');
  key('ArrowRight');
  await flush();
  const fly = screen.getByRole('menu', { name: 'Quadrant' });
  expect(focused()).toBe('q1');
  expect(mi('Q1 Urgent + Important').getAttribute('aria-checked')).toBe('true');
  key('End');
  expect(focused()).toBe('clear');
  key('ArrowLeft');
  await flush();
  expect(fly.isConnected).toBe(false);
  expect(focused()).toBe('quadrant');
  expect(mi(/^Quadrant/).getAttribute('aria-expanded')).toBe('false');
  key('Enter');
  await flush();
  expect(focused()).toBe('q1');
  key('Escape');
  await flush();
  expect(screen.queryByRole('menu', { name: 'Quadrant' })).toBeNull();
  expect(focused()).toBe('quadrant');
  expect(queryMenu()).not.toBeNull();
});

it('Quadrant writes the lane, and Clear sends clear; the board is read again after each', async () => {
  render(<TasksPlace />);
  await flush();
  const c = await openByKey('Alpha task');
  key('ArrowDown');
  key('ArrowDown');
  key('ArrowRight');
  await flush();
  key('ArrowDown');
  const before = reads;
  key('Enter');
  await flush(20);
  expect(commands('wall2_task_move')).toEqual([{ id: 'a', lane: 'q2' }]);
  expect(reads).toBeGreaterThan(before);
  expect(queryMenu()).toBeNull();
  // The row is drawn again in its new lane; focus goes to it there.
  expect(c.isConnected).toBe(false);
  expect(document.activeElement).toBe(card('Alpha task'));
  expect(card('Alpha task').closest('.tb-lane')?.getAttribute('data-lane')).toBe('q2');
  // Clear, by the pointer: hovering Quadrant opens its flyout.
  await rclick('Bravo task');
  fireEvent.pointerEnter(mi(/^Quadrant/));
  await flush();
  fireEvent.click(mi('Clear'));
  await flush(20);
  expect(commands('wall2_task_move')).toEqual([
    { id: 'a', lane: 'q2' },
    { id: 'b', lane: 'clear' },
  ]);
});

it('picking the current quadrant or estimate only closes the menu', async () => {
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.click(mi(/^Quadrant/));
  await flush();
  fireEvent.click(mi('Q1 Urgent + Important'));
  await flush(20);
  expect(queryMenu()).toBeNull();
  expect(sent).toEqual([]);
});

it('Estimate, Move to list and Complete each call their command with the task id', async () => {
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.click(mi(/^Estimate/));
  await flush();
  expect(screen.getByRole('menu', { name: 'Estimate' })).toBeTruthy();
  expect(mi('30m').getAttribute('aria-checked')).toBe('true');
  fireEvent.click(mi('45m'));
  await flush(20);
  expect(commands('wall2_task_estimate')).toEqual([{ id: 'a', estimate: '45' }]);

  // Bravo has no estimate: Clear is its marked one, so it only closes; 15m writes.
  await rclick('Bravo task');
  fireEvent.click(mi(/^Estimate/));
  await flush();
  expect(mi('Clear').getAttribute('aria-checked')).toBe('true');
  fireEvent.click(mi('15m'));
  await flush(20);
  await rclick('Alpha task');
  fireEvent.click(mi(/^Estimate/));
  await flush();
  fireEvent.click(mi('Clear'));
  await flush(20);
  expect(commands('wall2_task_estimate')).toEqual([
    { id: 'a', estimate: '45' },
    { id: 'b', estimate: '15' },
    { id: 'a', estimate: 'clear' },
  ]);

  await rclick('Alpha task');
  fireEvent.click(mi(/^Move to list/));
  await flush();
  // Only the other lists.
  expect(items(screen.getByRole('menu', { name: 'Move to list' })).map(label)).toEqual(['Home']);
  const before = reads;
  fireEvent.click(mi('Home'));
  await flush(20);
  expect(commands('wall2_task_list')).toEqual([{ id: 'a', list: 'Home' }]);
  expect(reads).toBeGreaterThan(before);

  await rclick('Alpha task');
  fireEvent.click(mi('Complete'));
  await flush(20);
  // Complete is the check circle: the same five second undo, then the write.
  expect(document.querySelector('.tb-row[data-task=a]')?.classList.contains('pending')).toBe(true);
  expect(commands('wall2_task_done')).toEqual([]);
  await flush(5100);
  expect(commands('wall2_task_done')).toEqual([{ id: 'a' }]);
});

it('Move to list is not offered when the lists read names no other list', async () => {
  lists = ['AE Work'];
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  expect(items(menu()).map(label)).not.toContain('Move to list');
});

it('Open opens the board editor; focus goes back to the row when it closes', async () => {
  render(<TasksPlace />);
  await flush();
  const c = await openByKey('Alpha task');
  key('Enter');
  await flush();
  expect(queryMenu()).toBeNull();
  const d = screen.getByRole('dialog', { name: 'Edit task' });
  expect(within(d).getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Alpha task');
  fireEvent.click(within(d).getByRole('button', { name: 'Cancel' }));
  await flush(20);
  expect(document.activeElement).toBe(c);
});

it('Copy title puts the title on the clipboard and says so; a refused clipboard says that', async () => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.click(mi('Copy title'));
  await flush();
  expect(writeText).toHaveBeenCalledWith('Alpha task');
  expect(document.querySelector('.tb-mnote.ok')?.textContent).toBe('Title copied');
  await flush(4100);
  expect(document.querySelector('.tb-mnote')).toBeNull();
  writeText.mockImplementationOnce(() => Promise.reject(new Error('denied')));
  await rclick('Alpha task');
  fireEvent.click(mi('Copy title'));
  await flush();
  expect(document.querySelector('.tb-mnote.err')?.textContent).toBe('Could not reach the clipboard');
});

it('a failed write says why in the control row until tapped', async () => {
  fail = 'wall2_task_move';
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.click(mi(/^Quadrant/));
  await flush();
  fireEvent.click(mi('Q4 Neither'));
  await flush(20);
  expect(screen.getByRole('alert').textContent).toBe('Could not move the task: The service answered 500');
  fireEvent.click(screen.getByRole('button', { name: /Could not move the task.*Clear$/ }));
  await flush();
  expect(screen.queryByRole('alert')).toBeNull();
  fail = 'wall2_task_list';
  await rclick('Alpha task');
  fireEvent.click(mi(/^Move to list/));
  await flush();
  fireEvent.click(mi('Home'));
  await flush(20);
  expect(screen.getByRole('alert').textContent).toBe('Could not set the list: The service answered 500');
});

it('a task with a write running cannot send a second one: its write items say Saving and picking them sends nothing', async () => {
  hold = 'wall2_task_list';
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.click(mi(/^Move to list/));
  await flush();
  const home = mi('Home');
  fireEvent.click(home);
  // A double click: the second lands on the closed menu's item and sends nothing.
  fireEvent.click(home);
  await flush(20);
  expect(commands('wall2_task_list')).toHaveLength(1);
  await rclick('Alpha task');
  for (const name of [/^Complete/, /^Quadrant/, /^Estimate/, /^Move to list/]) {
    const b = mi(name);
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.textContent).toContain('Saving');
  }
  fireEvent.click(mi(/^Complete/));
  fireEvent.click(mi(/^Quadrant/));
  await flush();
  expect(screen.queryByRole('menu', { name: 'Quadrant' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Undo: Alpha task' })).toBeNull();
  // Open and Copy title write nothing, so they stay; another task is not held.
  expect(mi(/^Open/).getAttribute('aria-disabled')).toBeNull();
  key('Escape');
  await flush(20);
  await rclick('Bravo task');
  expect(mi(/^Quadrant/).getAttribute('aria-disabled')).toBeNull();
});

const note = () => document.querySelector('.tb-mnote')?.textContent ?? null;
const row = (id: string) => document.querySelector<HTMLElement>(`.tb-row[data-task=${id}]`);

it('Turn into note asks first: the question, the item and Back; Escape goes back to it; the second pick writes and the row leaves', async () => {
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.click(mi('Turn into note'));
  await flush();
  expect(sent).toEqual([]);
  expect(menu().textContent).toContain('Moves to Notes in AE Tasks. Turning it back is done there.');
  expect(items(menu()).map(label)).toEqual(['Turn into note', 'Back']);
  expect(focused()).toBe('note-go');
  expect(document.activeElement!.getAttribute('aria-describedby')).toBe('tm-step-ask');
  key('Escape');
  await flush();
  expect(queryMenu()).not.toBeNull();
  expect(items(menu()).length).toBe(9);
  expect(focused()).toBe('note');
  key('Enter');
  await flush();
  expect(focused()).toBe('note-go');
  key('Enter');
  await flush();
  expect(commands('wall2_task_kind')).toEqual([{ id: 'a' }]);
  expect(queryMenu()).toBeNull();
  await flush(20);
  expect(row('a')).toBeNull();
  expect(note()).toBe('Turned into a note');
});

it('Delete asks first; Back and Left go back; the second pick deletes and the row leaves after the read', async () => {
  render(<TasksPlace />);
  await flush();
  await openByKey('Alpha task');
  key('End');
  expect(focused()).toBe('delete');
  key('Enter');
  await flush();
  expect(menu().textContent).toContain("Goes to AE Tasks' Trash for 30 days");
  key('ArrowLeft');
  await flush();
  expect(focused()).toBe('delete');
  fireEvent.click(mi('Delete'));
  await flush();
  fireEvent.click(mi('Back'));
  await flush();
  expect(focused()).toBe('delete');
  expect(sent).toEqual([]);
  fireEvent.click(mi('Delete'));
  await flush();
  const before = reads;
  fireEvent.click(mi('Delete'));
  await flush(20);
  expect(commands('wall2_task_delete')).toEqual([{ id: 'a' }]);
  expect(reads).toBeGreaterThan(before);
  expect(row('a')).toBeNull();
  expect(note()).toBe('Deleted');
});

it('a delete or note write that landed before says Already; a refusal stays in the control row with its reason', async () => {
  mocks.set('wall2_task_delete', () => ({ already: true }));
  mocks.set('wall2_task_kind', () => {
    throw new Error('On the DevOps board: change it in AE Tasks');
  });
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.click(mi('Delete'));
  await flush();
  fireEvent.click(mi('Delete'));
  await flush(20);
  expect(note()).toBe('Already deleted');
  await rclick('Bravo task');
  fireEvent.click(mi('Turn into note'));
  await flush();
  fireEvent.click(mi('Turn into note'));
  await flush(20);
  expect(note()).toBe('Could not turn the task into a note: On the DevOps board: change it in AE Tasks');
  expect(row('b')).not.toBeNull();
});

it('after a delete the row keeps its saving cue and lock until the read lands, then leaves', async () => {
  render(<TasksPlace />);
  await flush();
  let land: () => void = () => {};
  mocks.set('wall2_tasks_board', () => new Promise((r) => (land = () => r(board))));
  await rclick('Alpha task');
  fireEvent.click(mi('Delete'));
  await flush();
  fireEvent.click(mi('Delete'));
  await flush(20);
  expect(commands('wall2_task_delete')).toEqual([{ id: 'a' }]);
  expect(row('a')!.getAttribute('aria-busy')).toBe('true');
  await rclick('Alpha task');
  expect(mi(/^Delete/).getAttribute('aria-disabled')).toBe('true');
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await act(async () => land());
  await flush(20);
  expect(row('a')).toBeNull();
  expect(commands('wall2_task_delete')).toEqual([{ id: 'a' }]);
});

it('a step whose item leaves the menu (the row became mirrored) is dropped, and one Escape closes the menu', async () => {
  render(<TasksPlace />);
  await flush();
  const c = card('Alpha task');
  await rclick('Alpha task');
  fireEvent.click(mi('Delete'));
  await flush();
  expect(focused()).toBe('delete-go');
  board = board.map((t) => (t.id === 'a' ? { ...t, devops: true } : t));
  await flush(REFRESH_MS);
  expect(queryMenu()).not.toBeNull();
  expect(items(menu()).map(label)).toEqual(['Open', 'Complete', 'Quadrant', 'Snooze', 'Estimate', 'Move to list', 'Copy title']);
  expect(document.activeElement).toBe(menu());
  key('Escape');
  await flush(20);
  expect(queryMenu()).toBeNull();
  expect(document.activeElement).toBe(c);
});

it('a row mirrored on the DevOps board offers no Turn into note or Delete', async () => {
  board = [item('a', 'Alpha task', 'q1', { devops: true })];
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  expect(items(menu()).map(label)).toEqual(['Open', 'Complete', 'Quadrant', 'Snooze', 'Estimate', 'Move to list', 'Copy title']);
});

it('while a menu write runs the row shows a saving cue without the menu open, and Delete cannot ask', async () => {
  hold = 'wall2_task_list';
  render(<TasksPlace />);
  await flush();
  expect(row('a')!.getAttribute('aria-busy')).toBeNull();
  await rclick('Alpha task');
  fireEvent.click(mi('Move to list'));
  await flush();
  fireEvent.click(mi('Home'));
  await flush();
  expect(queryMenu()).toBeNull();
  expect(row('a')!.getAttribute('aria-busy')).toBe('true');
  expect(row('a')!.classList.contains('saving')).toBe(true);
  expect(row('b')!.getAttribute('aria-busy')).toBeNull();
  await rclick('Alpha task');
  const del = mi(/^Delete/);
  expect(del.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(del);
  await flush();
  expect(items(menu()).length).toBe(9);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await act(async () => release());
  await flush(20);
  expect(row('a')!.getAttribute('aria-busy')).toBeNull();
  expect(row('a')!.classList.contains('saving')).toBe(false);
  expect(commands('wall2_task_delete')).toEqual([]);
});

it('a row waiting out its undo opens no menu, and the wheel closes an open one', async () => {
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.wheel(document.body);
  await flush();
  expect(queryMenu()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mark done: Bravo task' }));
  await flush();
  const row = document.querySelector<HTMLElement>('.tb-row[data-task=b]')!;
  fireEvent.contextMenu(row.querySelector('.tb-check')!);
  await flush();
  expect(queryMenu()).toBeNull();
});

it('a pointercancel or a pointerleave before 500 ms cancels the long press', async () => {
  render(<TasksPlace />);
  await flush();
  const c = card('Alpha task');
  fireEvent.pointerDown(c, { button: 0, clientX: 100, clientY: 20 });
  await flush(300);
  fireEvent.pointerCancel(c);
  await flush(400);
  expect(queryMenu()).toBeNull();
  fireEvent.pointerDown(c, { button: 0, clientX: 100, clientY: 20 });
  await flush(300);
  fireEvent.pointerLeave(c);
  await flush(400);
  expect(queryMenu()).toBeNull();
});

it('a held ContextMenu key, or the contextmenu it sends late, neither opens the menu again nor moves it or its focus', async () => {
  render(<TasksPlace />);
  await flush();
  // Opened at a point: a keyboard open for the same task would move it under the row.
  await rclick('Alpha task');
  const c = card('Alpha task');
  const m = menu();
  key('ArrowDown');
  key('ArrowDown');
  expect(focused()).toBe('complete');
  // The key's repeats and a contextmenu with no point, inside the 400 ms guard and long after it.
  fireEvent.keyDown(c, { key: 'ContextMenu', repeat: true });
  fireEvent.contextMenu(c, { clientX: 0, clientY: 0 });
  await flush(800);
  fireEvent.keyDown(c, { key: 'F10', shiftKey: true });
  await flush(800);
  fireEvent.contextMenu(c, { clientX: 0, clientY: 0 });
  await flush();
  expect(menu()).toBe(m);
  expect(screen.getAllByRole('menu', { name: /^Actions for / })).toHaveLength(1);
  expect(focused()).toBe('complete');
  // Another task's card opens its own menu from the keyboard.
  await openByKey('Bravo task');
  expect(menu().getAttribute('aria-label')).toBe('Actions for Bravo task');
});

it('a press away that closes the menu does not also open the card under it; the next tap does', async () => {
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  const b = card('Bravo task');
  fireEvent.pointerDown(b, { button: 0, clientX: 100, clientY: 20 });
  await flush();
  expect(queryMenu()).toBeNull();
  fireEvent.pointerUp(b);
  fireEvent.click(b);
  await flush();
  expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
  // The swallow was used up: the next tap opens the editor.
  fireEvent.pointerDown(b, { button: 0, clientX: 100, clientY: 20 });
  fireEvent.pointerUp(b);
  fireEvent.click(b);
  await flush();
  expect(screen.getByRole('dialog', { name: 'Edit task' })).toBeTruthy();
});

it('a press away whose click never comes swallows nothing after 500 ms', async () => {
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.pointerDown(document.body);
  await flush(600);
  expect(queryMenu()).toBeNull();
  fireEvent.click(card('Bravo task'));
  await flush();
  expect(screen.getByRole('dialog', { name: 'Edit task' })).toBeTruthy();
});

it('Complete from the menu keeps the row at its height for the undo window, as the check circle does', async () => {
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.click(mi('Complete'));
  await flush();
  const row = document.querySelector<HTMLElement>('.tb-row[data-task=a]')!;
  expect(row.classList.contains('pending')).toBe(true);
  expect(row.style.minHeight).toBe('67px');
  expect(row.style.maxHeight).toBe('67px');
});

it('while a menu write for the task runs, the editor Save reads Saving and sends nothing; once it lands, Save writes', async () => {
  hold = 'wall2_task_list';
  render(<TasksPlace />);
  await flush();
  await rclick('Alpha task');
  fireEvent.click(mi(/^Move to list/));
  await flush();
  fireEvent.click(mi('Home'));
  await flush(20);
  expect(commands('wall2_task_list')).toEqual([{ id: 'a', list: 'Home' }]);
  // The tap path opens the editor (Open in the menu would too); its Save waits for the menu's write.
  fireEvent.click(card('Alpha task'));
  await flush();
  const d = screen.getByRole('dialog', { name: 'Edit task' });
  fireEvent.change(within(d).getByRole('textbox', { name: 'Title' }), { target: { value: 'Alpha task renamed' } });
  const save = within(d).getByRole('button', { name: /^Sav/ });
  expect(save.textContent).toContain('Saving');
  expect(save).toHaveProperty('disabled', true);
  fireEvent.click(save);
  await flush(20);
  expect(commands('wall2_task_title')).toEqual([]);
  hold = null;
  release();
  await flush(20);
  const ready = within(d).getByRole('button', { name: /^Save/ });
  expect(ready.textContent).toContain('Save');
  expect(ready).toHaveProperty('disabled', false);
  fireEvent.click(ready);
  await flush(20);
  expect(commands('wall2_task_title')).toEqual([{ id: 'a', title: 'Alpha task renamed' }]);
});

it('with many lists the Move to list flyout is capped above the floor, and the key walk keeps the focused list in view', async () => {
  lists = ['AE Work', ...Array.from({ length: 23 }, (_, i) => `Project ${String(i + 1).padStart(2, '0')}`)];
  const seen = vi.fn();
  Element.prototype.scrollIntoView = seen;
  render(<TasksPlace />);
  await flush();
  await openByKey('Alpha task');
  for (let i = 0; i < 5; i++) key('ArrowDown');
  expect(focused()).toBe('list');
  key('ArrowRight');
  await flush();
  const fly = screen.getByRole('menu', { name: 'Move to list' });
  expect(items(fly)).toHaveLength(23);
  const cap = parseFloat(fly.style.maxHeight);
  expect(cap).toBeGreaterThan(0);
  expect(cap).toBeLessThanOrEqual(572);
  key('End');
  expect(label(document.activeElement as HTMLElement)).toBe('Project 23');
  expect(seen).toHaveBeenLastCalledWith({ block: 'nearest' });
  expect(seen.mock.contexts.at(-1)).toBe(document.activeElement);
  // @ts-expect-error jsdom has no scrollIntoView of its own
  delete Element.prototype.scrollIntoView;
});

// Snooze: a fixed clock (Wednesday 10 March 2027, 10:00) so every row is offered; `snoozeAnswers` are the answers in turn.
let snoozeAnswers: unknown[] = [];
const snoozeAt = () => {
  vi.setSystemTime(new Date(2027, 2, 10, 10, 0));
  board = [item('a', 'Alpha task', 'q1'), item('b', 'Bravo task', 'q3', { list: 'Home', est: null })];
  snoozeAnswers = [];
  mocks.set('wall2_task_snooze', (a) => {
    sent.push(['wall2_task_snooze', a]);
    if (hold === 'wall2_task_snooze') return new Promise((r) => (release = () => r({ needsConfirm: false, repeatCleared: false })));
    if (fail === 'wall2_task_snooze') throw new Error('That time has passed');
    return snoozeAnswers.shift() ?? { needsConfirm: false, repeatCleared: false };
  });
};
const openSnooze = async (title = 'Alpha task') => {
  await rclick(title);
  fireEvent.click(mi(/^Snooze/));
  await flush();
  return screen.getByRole('menu', { name: 'Snooze' });
};

it('Snooze opens the slot rows, a rule, Pick a date and Clear due; a slot sends its name, closes the menu and reads the board again', async () => {
  snoozeAt();
  render(<TasksPlace />);
  await flush();
  const fly = await openSnooze();
  expect(items(fly).map((b) => [label(b), b.querySelector('.tm-hint')?.textContent ?? ''])).toEqual([
    ['Later today', '1 PM'],
    ['Tonight', '6 PM'],
    ['Tomorrow morning', '9 AM'],
    ['Tomorrow afternoon', '1 PM'],
    ['This weekend', 'Sat 9 AM'],
    ['Next Monday', '9 AM'],
    ['Next Tuesday', '9 AM'],
    ['Pick a date', ''],
    ['Clear due', ''],
  ]);
  expect(fly.querySelectorAll('.tm-ic')).toHaveLength(9);
  const before = reads;
  fireEvent.click(mi('Tomorrow morning'));
  await flush(20);
  expect(commands('wall2_task_snooze')).toEqual([{ id: 'a', slot: 'tomorrow_am' }]);
  expect(queryMenu()).toBeNull();
  expect(reads).toBeGreaterThan(before);
  expect(document.querySelector('.tb-mnote.ok')?.textContent).toBe('Snoozed');
});

it('a refused snooze says why in the control row', async () => {
  snoozeAt();
  fail = 'wall2_task_snooze';
  render(<TasksPlace />);
  await flush();
  await openSnooze();
  fireEvent.click(mi('Later today'));
  await flush(20);
  expect(screen.getByRole('alert').textContent).toBe('Could not snooze the task: That time has passed');
});

it('Clear due on a repeating task asks first with the menu open: Stop repeating clears both, Keep it writes nothing', async () => {
  snoozeAt();
  snoozeAnswers = [{ needsConfirm: true, repeatCleared: false, updatedAt: 'v1' }];
  render(<TasksPlace />);
  await flush();
  await openSnooze();
  fireEvent.click(mi('Clear due'));
  await flush(20);
  expect(commands('wall2_task_snooze')).toEqual([{ id: 'a', slot: 'clear' }]);
  const fly = screen.getByRole('menu', { name: 'Snooze' });
  expect(fly.querySelector('.tm-ask')?.textContent).toBe('Clear due and stop repeating?');
  expect(items(fly).map(label).slice(-2)).toEqual(['Stop repeating', 'Keep it']);
  expect(focused()).toBe('s-stop');
  // Keep it: the question goes, Clear due is back and focused, and nothing is sent.
  fireEvent.click(mi('Keep it'));
  await flush();
  expect(screen.getByRole('menu', { name: 'Snooze' }).querySelector('.tm-ask')).toBeNull();
  expect(focused()).toBe('s-clear');
  expect(commands('wall2_task_snooze')).toHaveLength(1);
  // Again, and Stop repeating.
  snoozeAnswers = [{ needsConfirm: true, repeatCleared: false, updatedAt: 'v1' }];
  fireEvent.click(mi('Clear due'));
  await flush(20);
  snoozeAnswers = [{ needsConfirm: false, repeatCleared: true }];
  fireEvent.click(mi('Stop repeating'));
  await flush(20);
  expect(commands('wall2_task_snooze').slice(-1)).toEqual([{ id: 'a', slot: 'clear', stopRepeatAt: 'v1' }]);
  expect(queryMenu()).toBeNull();
  expect(document.querySelector('.tb-mnote.ok')?.textContent).toBe('Repeat cleared: a repeating task needs a due date');
});

it('Stop repeating sends back the version asked about; a task changed since is refused and nothing is cleared', async () => {
  snoozeAt();
  snoozeAnswers = [{ needsConfirm: true, repeatCleared: false, updatedAt: 'v1' }];
  render(<TasksPlace />);
  await flush();
  await openSnooze();
  fireEvent.click(mi('Clear due'));
  await flush(20);
  mocks.set('wall2_task_snooze', (a) => {
    sent.push(['wall2_task_snooze', a]);
    throw new Error('The task changed; open it again');
  });
  fireEvent.click(mi('Stop repeating'));
  await flush(20);
  expect(commands('wall2_task_snooze')).toEqual([{ id: 'a', slot: 'clear' }, { id: 'a', slot: 'clear', stopRepeatAt: 'v1' }]);
  expect(screen.getByRole('alert').textContent).toBe('Could not clear the due date: The task changed; open it again');
  expect(document.querySelector('.tb-mnote.ok')).toBeNull();
});

it('Clear due on a task that does not repeat clears at once and says so', async () => {
  snoozeAt();
  render(<TasksPlace />);
  await flush();
  await openSnooze();
  fireEvent.click(mi('Clear due'));
  await flush(20);
  expect(commands('wall2_task_snooze')).toEqual([{ id: 'a', slot: 'clear' }]);
  expect(queryMenu()).toBeNull();
  expect(document.querySelector('.tb-mnote.ok')?.textContent).toBe('Due cleared');
});

it('Pick a date opens the date panel in the flyout place: Escape goes back, Snooze sends the day and time', async () => {
  snoozeAt();
  render(<TasksPlace />);
  await flush();
  await openSnooze();
  fireEvent.click(mi(/^Pick a date/));
  await flush();
  const panel = screen.getByRole('form', { name: 'Pick a date' });
  const date = within(panel).getByLabelText('Date') as HTMLInputElement;
  expect(document.activeElement).toBe(date);
  expect(date.value).toBe('2027-03-11');
  expect(date.min).toBe('2027-03-10');
  expect(date.max).toBe('2029-03-10');
  fireEvent.keyDown(date, { key: 'Escape' });
  await flush();
  expect(screen.queryByRole('form', { name: 'Pick a date' })).toBeNull();
  expect(queryMenu()).not.toBeNull();
  expect(focused()).toBe('s-pick');
  // By the keys: Right on Pick a date opens it again.
  key('ArrowRight');
  await flush();
  const again = screen.getByRole('form', { name: 'Pick a date' });
  fireEvent.change(within(again).getByLabelText('Date'), { target: { value: '2027-04-02' } });
  fireEvent.change(within(again).getByLabelText('Time'), { target: { value: '08:30' } });
  expect(again.querySelector('.tm-date-tip')?.textContent).toBe('Due and alarm at this time');
  fireEvent.click(within(again).getByRole('button', { name: 'Snooze' }));
  await flush(20);
  expect(commands('wall2_task_snooze')).toEqual([{ id: 'a', slot: 'date:2027-04-02T08:30' }]);
  expect(queryMenu()).toBeNull();
});

it('the date panel sends a date alone as all day, and will not send a day outside today to two years ahead', async () => {
  snoozeAt();
  render(<TasksPlace />);
  await flush();
  await openSnooze();
  fireEvent.click(mi(/^Pick a date/));
  await flush();
  const panel = screen.getByRole('form', { name: 'Pick a date' });
  const go = within(panel).getByRole('button', { name: 'Snooze' }) as HTMLButtonElement;
  fireEvent.change(within(panel).getByLabelText('Date'), { target: { value: '2029-03-11' } });
  expect(go.disabled).toBe(true);
  fireEvent.change(within(panel).getByLabelText('Date'), { target: { value: '2027-03-09' } });
  expect(go.disabled).toBe(true);
  fireEvent.change(within(panel).getByLabelText('Date'), { target: { value: '2027-03-12' } });
  expect(panel.querySelector('.tm-date-tip')?.textContent).toBe('All day, no alarm');
  fireEvent.click(go);
  await flush(20);
  expect(commands('wall2_task_snooze')).toEqual([{ id: 'a', slot: 'date:2027-03-12' }]);
});

it('while a snooze runs, Snooze says Saving and opens nothing', async () => {
  snoozeAt();
  hold = 'wall2_task_snooze';
  render(<TasksPlace />);
  await flush();
  await openSnooze();
  fireEvent.click(mi('Next Monday'));
  await flush();
  await rclick('Alpha task');
  const s = mi(/^Snooze/);
  expect(s.getAttribute('aria-disabled')).toBe('true');
  expect(s.textContent).toContain('Saving');
  fireEvent.click(s);
  await flush();
  expect(screen.queryByRole('menu', { name: 'Snooze' })).toBeNull();
  release();
  await flush(20);
});
