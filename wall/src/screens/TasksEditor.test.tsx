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
const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const TAGS = [
  { label: 'Work', key: 'work', icon: null, color: 'blue' },
  { label: 'Home', key: 'home', icon: null, color: 'teal' },
];
const item = (id: string, title: string, quadrant: string, extra: Record<string, unknown> = {}) => ({
  id,
  title,
  due_at: `${day(0)}`,
  due_is_all_day: true,
  quadrant,
  est: '30',
  tags: [TAGS[0]],
  list: 'AE Work',
  subtasks_total: 5,
  subtasks_done: 2,
  ...extra,
});
let board: (ReturnType<typeof item> & { subtasks?: { id: string; title: string; done: boolean }[] })[] = [];
let sent: [string, unknown][] = [];
let reads = 0;
let fail: string | null = null;

const dialog = () => screen.getByRole('dialog', { name: 'Edit task' });
const openEditor = async (title: string) => {
  const card = screen.getByRole('button', { name: `Edit ${title}` });
  card.focus();
  fireEvent.click(card);
  await flush();
  return card;
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  board = [item('a', 'Alpha task', 'q1'), item('b', 'Bravo task', 'q3', { list: 'Home', subtasks_total: 0, subtasks_done: 0 })];
  sent = [];
  reads = 0;
  fail = null;
  mocks.set('wall2_tasks_board', () => (reads += 1, board));
  mocks.set('wall2_tasks_lists', () => ['AE Work', 'Home']);
  mocks.set('wall2_task_tag_list', () => TAGS);
  for (const cmd of ['wall2_task_title', 'wall2_task_time', 'wall2_task_move', 'wall2_task_due', 'wall2_task_estimate', 'wall2_task_list', 'wall2_task_tags']) {
    mocks.set(cmd, (a) => {
      sent.push([cmd, a]);
      if (fail === cmd) throw new Error('The service answered 500');
      return cmd === 'wall2_task_tags' ? [] : undefined;
    });
  }
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('the editor opens over the board with the task fields and Open in AE Tasks; a task with no subtask list shows no checklist', async () => {
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  const d = dialog();
  expect(d.getAttribute('aria-modal')).toBe('true');
  expect(d.closest('.tb-ed-veil')).not.toBeNull();
  expect(within(d).getByRole('heading', { name: 'Edit task' })).toBeTruthy();
  expect(within(d).getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Alpha task');
  expect(within(d).getByRole('radio', { name: /Q1/ }).getAttribute('aria-checked')).toBe('true');
  expect(within(d).getByRole('radio', { name: '30m' }).getAttribute('aria-checked')).toBe('true');
  expect(within(d).getByRole('combobox', { name: 'List' })).toHaveProperty('value', 'AE Work');
  expect(within(d).getByText('Work')).toBeTruthy();
  expect(within(d).queryByRole('region', { name: 'Checklist' })).toBeNull();
  expect(d.querySelector('.tb-ed-foot')?.textContent).not.toContain('Checklist');
  expect(within(d).getByRole('button', { name: 'Open in AE Tasks' })).toBeTruthy();
  // The Meet foot note is not shown here.
  expect(within(d).queryByText(/open it in AE Tasks after adding/)).toBeNull();
  // Focus starts in the title.
  expect(document.activeElement).toBe(within(d).getByRole('textbox', { name: 'Title' }));
});

it('Save with nothing changed writes nothing and closes', async () => {
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent).toEqual([]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('Save writes only the fields that changed, one command each, then reads the board again and closes', async () => {
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  const d = dialog();
  fireEvent.change(within(d).getByRole('textbox', { name: 'Title' }), { target: { value: '  Alpha task, renamed ' } });
  fireEvent.click(within(d).getByRole('radio', { name: /Q2/ }));
  fireEvent.click(within(d).getByRole('radio', { name: '45m' }));
  fireEvent.change(within(d).getByRole('combobox', { name: 'List' }), { target: { value: 'Home' } });
  fireEvent.click(within(d).getByRole('button', { name: '1:00 PM' }));
  const before = reads;
  fireEvent.click(within(d).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent).toEqual([
    ['wall2_task_title', { id: 'a', title: 'Alpha task, renamed' }],
    ['wall2_task_move', { id: 'a', lane: 'q2' }],
    ['wall2_task_time', { id: 'a', due: day(0), time: '13:00' }],
    ['wall2_task_estimate', { id: 'a', estimate: '45' }],
    ['wall2_task_list', { id: 'a', list: 'Home' }],
  ]);
  expect(reads).toBeGreaterThan(before);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('a new day with no time is the due write; All day after a time goes back to all day through the time write; removing a tag writes the tags', async () => {
  board = [item('a', 'Alpha task', 'q1', { due_at: new Date(new Date().setHours(23, 30, 0, 0)).toISOString(), due_is_all_day: false })];
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  await openEditor('Alpha task');
  fireEvent.click(within(dialog()).getByRole('checkbox', { name: 'All day' }));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove Work' }));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent).toEqual([
    ['wall2_task_time', { id: 'a', due: day(0), time: null }],
    ['wall2_task_tags', { id: 'a', tags: [] }],
  ]);
  sent = [];
  board = [item('a', 'Alpha task', 'q1')];
  await flush(130_000);
  await openEditor('Alpha task');
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Tomorrow' }));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent).toEqual([['wall2_task_due', { id: 'a', due: `date:${day(1)}` }]]);
});

it('a failed write keeps the editor open with the reason, and the board is read again', async () => {
  fail = 'wall2_task_estimate';
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.click(within(dialog()).getByRole('radio', { name: '15m' }));
  const before = reads;
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(screen.getByRole('dialog', { name: 'Edit task' })).toBeTruthy();
  expect(within(dialog()).getByRole('alert').textContent).toBe('Could not save: The service answered 500');
  expect(reads).toBeGreaterThan(before);
});

it('an overdue date left as it was does not block Save', async () => {
  board = [item('a', 'Alpha task', 'q1', { due_at: day(-3) })];
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.click(within(dialog()).getByRole('radio', { name: /Q4/ }));
  const save = within(dialog()).getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  await flush();
  expect(sent).toEqual([['wall2_task_move', { id: 'a', lane: 'q4' }]]);
});

it('after Save, focus goes to the saved card once the board is read again, in the lane it moved to', async () => {
  board = [item('z', 'Zulu task', 'q1'), item('a', 'Alpha task', 'q1'), item('b', 'Bravo task', 'q3', { subtasks_total: 0, subtasks_done: 0 })];
  mocks.set('wall2_task_move', (a) => {
    const { id, lane } = a as { id: string; lane: string };
    sent.push(['wall2_task_move', a]);
    board = board.map((t) => (t.id === id ? { ...t, quadrant: lane } : t));
  });
  render(<TasksPlace />);
  await flush();
  const old = await openEditor('Alpha task');
  expect(old.closest('[data-lane]')?.getAttribute('data-lane')).toBe('q1');
  fireEvent.click(within(dialog()).getByRole('radio', { name: /Q4/ }));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush(20);
  await flush(20);
  expect(screen.queryByRole('dialog')).toBeNull();
  const card = screen.getByRole('button', { name: 'Edit Alpha task' });
  expect(card.closest('[data-lane]')?.getAttribute('data-lane')).toBe('q4');
  expect(document.activeElement).toBe(card);
});

it('after Save, a task no longer on the board leaves focus on the lane it was in', async () => {
  board = [item('z', 'Zulu task', 'q1'), item('a', 'Alpha task', 'q1')];
  mocks.set('wall2_task_title', (a) => {
    sent.push(['wall2_task_title', a]);
    board = board.filter((t) => t.id !== 'a');
  });
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.change(within(dialog()).getByRole('textbox', { name: 'Title' }), { target: { value: 'Alpha gone' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush(20);
  await flush(20);
  expect(screen.queryByRole('button', { name: /Edit Alpha/ })).toBeNull();
  const lane = document.querySelector('.tb-lane[data-lane="q1"]');
  expect(lane).not.toBeNull();
  expect(document.activeElement).toBe(lane);
});

it('Cancel and Escape close without saving, and focus goes back to the card', async () => {
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.change(within(dialog()).getByRole('textbox', { name: 'Title' }), { target: { value: 'Changed' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
  await flush(20);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Alpha task' }));
  await openEditor('Bravo task');
  fireEvent.keyDown(within(dialog()).getByRole('radio', { name: /Q1/ }), { key: 'Escape' });
  await flush(20);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Bravo task' }));
  expect(sent).toEqual([]);
});

it('Tab stays inside the editor while it is open', async () => {
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  const d = dialog();
  const save = within(d).getByRole('button', { name: 'Save' });
  const close = within(d).getByRole('button', { name: 'Close without saving' });
  save.focus();
  fireEvent.keyDown(save, { key: 'Tab' });
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(save);
});

it('after a partial save the next Save compares against what was stored: typing the old title back writes it', async () => {
  fail = 'wall2_task_estimate';
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  const title = () => within(dialog()).getByRole('textbox', { name: 'Title' });
  fireEvent.change(title(), { target: { value: 'Bravo name' } });
  fireEvent.click(within(dialog()).getByRole('radio', { name: '15m' }));
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent).toEqual([
    ['wall2_task_title', { id: 'a', title: 'Bravo name' }],
    ['wall2_task_estimate', { id: 'a', estimate: '15' }],
  ]);
  expect(within(dialog()).getByRole('alert').textContent).toContain('Could not save');
  // The title went through; the estimate did not. Back to the old title: it is a change now, and the estimate is tried again.
  sent = [];
  fail = null;
  fireEvent.change(title(), { target: { value: 'Alpha task' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent).toEqual([
    ['wall2_task_title', { id: 'a', title: 'Alpha task' }],
    ['wall2_task_estimate', { id: 'a', estimate: '15' }],
  ]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('the time of an overdue task can be set or cleared on the day it already has', async () => {
  board = [item('a', 'Alpha task', 'q1', { due_at: day(-3) })];
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.click(within(dialog()).getByRole('button', { name: '9:00 AM' }));
  const save = within(dialog()).getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  await flush();
  expect(sent).toEqual([['wall2_task_time', { id: 'a', due: day(-3), time: '09:00' }]]);
  // A new day that has passed is still refused.
  sent = [];
  await openEditor('Alpha task');
  fireEvent.change(within(dialog()).getByLabelText('Due'), { target: { value: day(-4) } });
  expect((within(dialog()).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  expect(within(dialog()).getByRole('status').textContent).toBe('That date has passed');
});

it('Default list is offered only to a task with no list; a task in a list says how to move it back', async () => {
  board = [item('a', 'Alpha task', 'q1'), item('n', 'No list task', 'q1', { list: null })];
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  const pick = within(dialog()).getByRole('combobox', { name: 'List' }) as HTMLSelectElement;
  expect(Array.from(pick.options).map((o) => o.text)).toEqual(['AE Work', 'Home']);
  expect(pick.getAttribute('aria-describedby')).not.toBeNull();
  expect(document.getElementById(pick.getAttribute('aria-describedby')!)?.textContent).toBe('To put it back in the default list, use AE Tasks');
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
  await flush(20);
  await openEditor('No list task');
  const none = within(dialog()).getByRole('combobox', { name: 'List' }) as HTMLSelectElement;
  expect(Array.from(none.options).map((o) => o.text)).toEqual(['Default list', 'AE Work', 'Home']);
  expect(none.value).toBe('');
  expect(none.getAttribute('aria-describedby')).toBeNull();
});

it('tapping the chosen estimate again clears it, and Save writes the clear', async () => {
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  const est = within(dialog()).getByRole('radio', { name: '30m' });
  expect(est.getAttribute('title')).toBe('Tap again to clear');
  expect(within(dialog()).getByRole('radio', { name: '15m' }).getAttribute('title')).toBeNull();
  fireEvent.click(est);
  expect(est.getAttribute('aria-checked')).toBe('false');
  expect(within(dialog()).getAllByRole('radio', { checked: true }).map((r) => r.textContent)).not.toContain('30m');
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent).toEqual([['wall2_task_estimate', { id: 'a', estimate: 'clear' }]]);
});

it('the board behind the editor is inert, and a press on the veil outside the card is Cancel', async () => {
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  const place = document.querySelector('.tasks-place') as HTMLElement;
  expect(place.hasAttribute('inert')).toBe(true);
  expect(place.contains(dialog())).toBe(false);
  fireEvent.change(within(dialog()).getByRole('textbox', { name: 'Title' }), { target: { value: 'Changed' } });
  // A press inside the card, or a drag that starts in it and ends on the veil, does not close it.
  fireEvent.pointerDown(dialog());
  fireEvent.pointerUp(dialog());
  fireEvent.click(dialog());
  const veil = dialog().closest('.tb-ed-veil') as HTMLElement;
  const title = within(dialog()).getByRole('textbox', { name: 'Title' });
  fireEvent.pointerDown(title);
  fireEvent.pointerUp(veil);
  fireEvent.click(veil);
  expect(screen.getByRole('dialog')).toBeTruthy();
  // A drag that starts on the veil and is let go inside the card: the browser fires the click on the veil (the common ancestor). It stays open.
  fireEvent.pointerDown(veil);
  fireEvent.pointerUp(title);
  fireEvent.click(veil);
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(within(dialog()).getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Changed');
  // Pressed and let go on the veil: Cancel.
  fireEvent.pointerDown(veil);
  fireEvent.pointerUp(veil);
  fireEvent.click(veil);
  await flush(20);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(sent).toEqual([]);
  expect(place.hasAttribute('inert')).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Alpha task' }));
});

const SUBS = [
  { id: 's1', title: 'Gather the figures', done: false },
  { id: 's2', title: 'Email the draft', done: true },
];
/** Ticks go to `wall2_subtask_done`; each waits until `release()` and then lands on the mock board (or fails while `fail` names it). */
function subtaskMock() {
  const waiting: (() => void)[] = [];
  mocks.set('wall2_subtask_done', (a) => {
    const { taskId, subId, done } = a as { taskId: string; subId: string; done: boolean };
    sent.push(['wall2_subtask_done', a]);
    return new Promise((ok, no) =>
      waiting.push(() => {
        if (fail === 'wall2_subtask_done') return no(new Error('The service answered 500'));
        board = board.map((t) => {
          if (t.id !== taskId) return t;
          const subtasks = (t.subtasks ?? []).map((x) => (x.id === subId ? { ...x, done } : x));
          return { ...t, subtasks, subtasks_done: subtasks.filter((x) => x.done).length };
        });
        ok(done);
      }),
    );
  });
  return async () => {
    waiting.splice(0).forEach((go) => go());
    await flush();
  };
}

it('the checklist sits in the editor: each tick writes at once, busy while it is written, outside Save, and Cancel keeps it', async () => {
  board = [item('a', 'Alpha task', 'q1', { subtasks: SUBS, subtasks_total: 2, subtasks_done: 1 }), item('b', 'Bravo task', 'q3', { subtasks_total: 0, subtasks_done: 0 })];
  const release = subtaskMock();
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  const list = within(dialog()).getByRole('region', { name: 'Checklist' });
  expect(within(list).getByText('Checklist 1 of 2')).toBeTruthy();
  expect(within(list).getByText('Each tick saves now; Cancel does not undo it')).toBeTruthy();
  const gather = within(list).getByRole('checkbox', { name: 'Gather the figures' });
  const email = within(list).getByRole('checkbox', { name: 'Email the draft' });
  expect(gather.getAttribute('aria-checked')).toBe('false');
  expect(email.getAttribute('aria-checked')).toBe('true');
  expect(email.classList.contains('on')).toBe(true);
  // A title typed first is kept through the tick (the tick does not reset the form).
  fireEvent.change(within(dialog()).getByRole('textbox', { name: 'Title' }), { target: { value: 'Alpha renamed' } });
  const before = reads;
  fireEvent.click(gather);
  await flush();
  expect(sent).toEqual([['wall2_subtask_done', { taskId: 'a', subId: 's1', done: true }]]);
  expect(gather.getAttribute('aria-checked')).toBe('true');
  expect(gather.getAttribute('aria-disabled')).toBe('true');
  // A second tap while it is written sends nothing.
  fireEvent.click(gather);
  expect(sent).toHaveLength(1);
  await release();
  expect(reads).toBeGreaterThan(before);
  const after = within(dialog()).getByRole('checkbox', { name: 'Gather the figures' });
  expect(after.getAttribute('aria-checked')).toBe('true');
  expect(after.getAttribute('aria-disabled')).toBeNull();
  expect(within(dialog()).getByText('Checklist 2 of 2')).toBeTruthy();
  expect(within(dialog()).getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Alpha renamed');
  // Cancel writes nothing more and does not undo the tick.
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
  await flush(20);
  expect(sent).toEqual([['wall2_subtask_done', { taskId: 'a', subId: 's1', done: true }]]);
  expect(board[0]!.subtasks![0]!.done).toBe(true);
  // A task with no subtasks has no checklist section.
  await openEditor('Bravo task');
  expect(within(dialog()).queryByRole('region', { name: 'Checklist' })).toBeNull();
});

it('a tick that fails flips back and says why in the editor; the reason goes when the editor closes', async () => {
  board = [item('a', 'Alpha task', 'q1', { subtasks: SUBS, subtasks_total: 2, subtasks_done: 1 })];
  const release = subtaskMock();
  fail = 'wall2_subtask_done';
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.click(within(dialog()).getByRole('checkbox', { name: 'Email the draft' }));
  await flush();
  await release();
  expect(within(dialog()).getByRole('checkbox', { name: 'Email the draft' }).getAttribute('aria-checked')).toBe('true');
  expect(within(dialog()).getByRole('alert').textContent).toBe('Could not save the tick: The service answered 500');
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
  await flush(20);
  await openEditor('Alpha task');
  expect(within(dialog()).queryByRole('alert')).toBeNull();
});

it('placeMenu opens below the button, above it when the foot would pass the floor, and never leaves the stage', () => {
  expect(placeMenu({ left: 100, top: 200, bottom: 240 }, 190, 500)).toEqual({ left: 100, top: 246 });
  expect(placeMenu({ left: 100, top: 400, bottom: 440 }, 190, 500)).toEqual({ left: 100, top: 204 });
  expect(placeMenu({ left: 2500, top: 200, bottom: 240 }, 190, 500).left).toBe(2560 - 280 - 8);
  expect(placeMenu({ left: -50, top: 200, bottom: 240 }, 190, 500).left).toBe(8);
  const p = placeMenu({ left: 100, top: 100, bottom: 140 }, 190, 250);
  expect(p.top + 190).toBeLessThanOrEqual(250);
  expect(p.top).toBeGreaterThanOrEqual(8);
});

it('clearing the due of a repeating task stops Save at a question in the foot: Stop repeating clears both and says so', async () => {
  let asks = true;
  mocks.set('wall2_task_due', (a) => {
    sent.push(['wall2_task_due', a]);
    const stop = (a as { stopRepeatAt?: string }).stopRepeatAt === 'v7';
    if (asks && !stop) return { needsConfirm: true, repeatCleared: false, updatedAt: 'v7' };
    return { needsConfirm: false, repeatCleared: asks };
  });
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.change(within(dialog()).getByRole('textbox', { name: 'Title' }), { target: { value: 'Alpha task, renamed' } });
  fireEvent.change(within(dialog()).getByLabelText('Due'), { target: { value: '' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent).toEqual([
    ['wall2_task_title', { id: 'a', title: 'Alpha task, renamed' }],
    ['wall2_task_due', { id: 'a', due: 'clear' }],
  ]);
  const q = within(dialog()).getByRole('alertdialog', { name: 'Clear due and stop repeating?' });
  expect(document.activeElement).toBe(within(q).getByRole('button', { name: 'Stop repeating' }));
  expect(within(dialog()).queryByRole('button', { name: 'Open in AE Tasks' })).toBeNull();
  // Busy until it is answered: Escape does not close it.
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  await flush();
  expect(screen.getByRole('dialog', { name: 'Edit task' })).toBeTruthy();
  fireEvent.click(within(q).getByRole('button', { name: 'Stop repeating' }));
  await flush();
  // The title already landed, so only the due is sent again.
  expect(sent.slice(2)).toEqual([['wall2_task_due', { id: 'a', due: 'clear', stopRepeatAt: 'v7' }]]);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.querySelector('.tb-mnote.ok')?.textContent).toBe('Repeat cleared: a repeating task needs a due date');
});

it('Stop repeating saves the form as it is now: a title typed while the question showed goes with the cleared due', async () => {
  mocks.set('wall2_task_due', (a) => {
    sent.push(['wall2_task_due', a]);
    if ((a as { stopRepeatAt?: string }).stopRepeatAt === 'v7') return { needsConfirm: false, repeatCleared: true };
    return { needsConfirm: true, repeatCleared: false, updatedAt: 'v7' };
  });
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.change(within(dialog()).getByLabelText('Due'), { target: { value: '' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent).toEqual([['wall2_task_due', { id: 'a', due: 'clear' }]]);
  // Typed while the question shows: Stop repeating must save it, not the draft from before the question.
  fireEvent.change(within(dialog()).getByLabelText('Title'), { target: { value: 'Alpha renamed ' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Stop repeating' }));
  await flush();
  expect(sent.slice(1)).toEqual([
    ['wall2_task_title', { id: 'a', title: 'Alpha renamed' }],
    ['wall2_task_due', { id: 'a', due: 'clear', stopRepeatAt: 'v7' }],
  ]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('Stop repeating after the task changed is refused with the reason, and nothing is cleared', async () => {
  mocks.set('wall2_task_due', (a) => {
    sent.push(['wall2_task_due', a]);
    if ((a as { stopRepeatAt?: string }).stopRepeatAt === undefined) return { needsConfirm: true, repeatCleared: false, updatedAt: 'v7' };
    throw new Error('The task changed; open it again');
  });
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.change(within(dialog()).getByLabelText('Due'), { target: { value: '' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Stop repeating' }));
  await flush();
  expect(sent).toEqual([
    ['wall2_task_due', { id: 'a', due: 'clear' }],
    ['wall2_task_due', { id: 'a', due: 'clear', stopRepeatAt: 'v7' }],
  ]);
  expect(within(dialog()).getByRole('alert').textContent).toContain('The task changed; open it again');
  expect(document.querySelector('.tb-mnote.ok')).toBeNull();
});

it('Keep it at the repeat question writes nothing more and leaves the editor open to change', async () => {
  mocks.set('wall2_task_due', (a) => {
    sent.push(['wall2_task_due', a]);
    return { needsConfirm: true, repeatCleared: false };
  });
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  fireEvent.change(within(dialog()).getByLabelText('Due'), { target: { value: '' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  const before = reads;
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Keep it' }));
  await flush();
  expect(sent).toEqual([['wall2_task_due', { id: 'a', due: 'clear' }]]);
  expect(within(dialog()).queryByRole('alertdialog')).toBeNull();
  expect(within(dialog()).getByRole('button', { name: 'Open in AE Tasks' })).toBeTruthy();
  expect((within(dialog()).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
  expect(reads).toBeGreaterThan(before);
});

it('Keep it puts the saved due back in the current form, keeps an edit typed while the question showed, and focuses Due', async () => {
  mocks.set('wall2_task_due', (a) => {
    sent.push(['wall2_task_due', a]);
    return { needsConfirm: true, repeatCleared: false };
  });
  render(<TasksPlace />);
  await flush();
  await openEditor('Alpha task');
  const saved = (within(dialog()).getByLabelText('Due') as HTMLInputElement).value;
  expect(saved).not.toBe('');
  fireEvent.change(within(dialog()).getByLabelText('Due'), { target: { value: '' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  // Typed while the question shows: Keep it must not drop it.
  fireEvent.change(within(dialog()).getByLabelText('Title'), { target: { value: 'Alpha renamed' } });
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Keep it' }));
  await flush();
  const due = within(dialog()).getByLabelText('Due') as HTMLInputElement;
  expect(due.value).toBe(saved);
  expect(document.activeElement).toBe(due);
  expect((within(dialog()).getByLabelText('Title') as HTMLInputElement).value).toBe('Alpha renamed');
  expect(sent).toEqual([['wall2_task_due', { id: 'a', due: 'clear' }]]);
  // A Save now sends the title alone; the due is as the task app holds it.
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' }));
  await flush();
  expect(sent.slice(1)).toEqual([['wall2_task_title', { id: 'a', title: 'Alpha renamed' }]]);
  expect(screen.queryByRole('dialog')).toBeNull();
});
