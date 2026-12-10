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
let board: ReturnType<typeof item>[] = [];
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

it('the editor opens over the board with the task fields, the checklist count and Open in AE Tasks', async () => {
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
  expect(d.querySelector('.tb-ed-foot')?.textContent).toContain('Checklist 2 of 5');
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

it('placeMenu opens below the button, above it when the foot would pass the floor, and never leaves the stage', () => {
  expect(placeMenu({ left: 100, top: 200, bottom: 240 }, 190, 500)).toEqual({ left: 100, top: 246 });
  expect(placeMenu({ left: 100, top: 400, bottom: 440 }, 190, 500)).toEqual({ left: 100, top: 204 });
  expect(placeMenu({ left: 2500, top: 200, bottom: 240 }, 190, 500).left).toBe(2560 - 280 - 8);
  expect(placeMenu({ left: -50, top: 200, bottom: 240 }, 190, 500).left).toBe(8);
  const p = placeMenu({ left: 100, top: 100, bottom: 140 }, 190, 250);
  expect(p.top + 190).toBeLessThanOrEqual(250);
  expect(p.top).toBeGreaterThanOrEqual(8);
});
