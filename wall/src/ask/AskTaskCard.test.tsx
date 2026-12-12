import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { boardReadDone, resetLocksForTests } from '../meet/addFlow';
import { useTaskEdit } from '../meet/taskEditStore';
import type { TaskItem } from '../tasks/model';
import { ASK_TASK_HEAD, AskTaskCard, askTaskDraft, askTaskId, AskTaskSlot } from './AskTaskCard';
import { ASK_TASKS_MAX, askTasksField } from './askTasks';
import { taskOf } from './model';
import { useAskStore } from './store';
import { useFollowups } from '../meet/followupsStore';

const NOW = new Date(2026, 11, 9, 10, 57);
const KNOWN = { lists: ['AE Work'], tags: [{ label: 'Northwind', key: 'northwind' }] };
const RAW = { title: 'Send the revised quote', due: '2026-12-11', time: '13:00', list: 'AE Work', quadrant: 'q1', estimate: '30', tags: ['northwind'] };

const PROPOSED = taskOf(RAW)!;

afterEach(() => {
  mocks.clear();
  resetLocksForTests();
  vi.useRealTimers();
});

/** The slot reads the real clock; pin it to NOW so the draft's due date (Dec 11) is never in the past. Timers stay real. */
const pinClock = () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
};

it('a proposal shows only when every field is in the closed sets', () => {
  // The answer's task passes `taskOf` first (closed quadrant, estimate, title, tag rules), then the wall's own sets.
  const draft = (raw: unknown) => askTaskDraft(taskOf(raw), KNOWN, NOW);
  expect(draft(RAW)).toMatchObject({ title: 'Send the revised quote', quadrant: 'q1', list: 'AE Work' });
  expect(draft({ ...RAW, quadrant: 'q9' })).toBeNull();
  expect(draft({ ...RAW, list: 'Elsewhere' })).toBeNull();
  expect(draft({ ...RAW, tags: ['made-up'] })).toBeNull();
  expect(draft({ ...RAW, title: 'two\nlines' })).toBeNull();
  expect(draft('add a task')).toBeNull();
  expect(askTaskId('a1 <b>')).toBe('ask:a1b');
});

it('the card shows the task, and Add writes it once', async () => {
  const sent: string[] = [];
  mocks.set('wall2_task_add', () => (sent.push('add'), 'new-1'));
  for (const c of ['wall2_task_estimate', 'wall2_task_tags', 'wall2_task_list']) mocks.set(c, () => (sent.push(c), c === 'wall2_task_tags' ? [] : undefined));
  const onAdded = vi.fn();
  const draft = askTaskDraft(PROPOSED, KNOWN, NOW)!;
  render(<AskTaskCard answerId="a1" draft={draft} known={KNOWN} linked="Today's call · the work thread" now={NOW} onChange={() => undefined} onNotNow={() => undefined} onAdded={onAdded} />);
  expect(screen.getByText(ASK_TASK_HEAD)).toBeTruthy();
  expect(screen.getByText('AE Work · Q1 · 30m')).toBeTruthy();
  expect(screen.getByText('Fri Dec 11, 1:00 PM')).toBeTruthy();
  expect(sent).toEqual([]);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Add task/ }));
  });
  expect(sent).toEqual(['add', 'wall2_task_estimate', 'wall2_task_tags', 'wall2_task_list']);
  expect(onAdded).toHaveBeenCalledWith({ id: 'new-1', missed: [] });
  expect(screen.getByRole('button', { name: /Added/ })).toHaveProperty('disabled', true);
  expect(screen.getByRole('status').textContent).toBe('Added to the task app');
});

it('Change opens the editor with the draft; Not now writes nothing', () => {
  const sent: string[] = [];
  mocks.set('wall2_task_add', () => sent.push('add'));
  const onChange = vi.fn();
  const onNotNow = vi.fn();
  const draft = askTaskDraft(PROPOSED, KNOWN, NOW)!;
  render(<AskTaskCard answerId="a2" draft={draft} known={KNOWN} now={NOW} onChange={onChange} onNotNow={onNotNow} />);
  fireEvent.click(screen.getByRole('button', { name: /Change/ }));
  expect(onChange).toHaveBeenCalledWith(draft);
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(onNotNow).toHaveBeenCalled();
  expect(sent).toEqual([]);
});

it('a failed add says so plainly', async () => {
  mocks.set('wall2_task_add', () => {
    throw new Error('raw');
  });
  render(<AskTaskCard answerId="a3" draft={askTaskDraft(PROPOSED, KNOWN, NOW)!} known={KNOWN} now={NOW} onChange={() => undefined} onNotNow={() => undefined} />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Add task/ }));
  });
  expect(screen.getByRole('status').textContent).toBe('Could not add the task');
});

const task = (id: string, title: string, due_at: string | null, quadrant = 'q2', list?: string): TaskItem => ({ id, title, due_at, due_is_all_day: true, quadrant, list }) as TaskItem;

it('Ask sends at most 30 open tasks, soonest first, cut and cleaned', () => {
  const open = [task('t2', 'Later one', '2026-12-20T08:00:00Z', 'q4'), task('t1', 'Soon‮ one\n', '2026-12-10T08:00:00Z', 'q1', 'AE Work'), task('t3', 'x'.repeat(300), null)];
  const out = askTasksField(open, NOW);
  expect(out[0]).toEqual({ title: 'Soon one', due: '2026-12-10', list: 'AE Work', quadrant: 'q1' });
  expect(out[1]).toMatchObject({ title: 'Later one', due: '2026-12-20', list: '', quadrant: 'q4' });
  expect([...out[2].title]).toHaveLength(120);
  const many = Array.from({ length: 50 }, (_, i) => task(`m${i}`, `Task ${i}`, null));
  expect(askTasksField(many, NOW)).toHaveLength(ASK_TASKS_MAX);
});

it('a question sends the open tasks from the last board read, capped at 30', async () => {
  let sent: Record<string, unknown> | null = null;
  mocks.set('wall2_ask', (a) => ((sent = a as Record<string, unknown>), new Promise(() => {})));
  useFollowups.setState({ openTasks: Array.from({ length: 35 }, (_, i) => task(`s${i}`, `Open task ${i}`, null, 'q3', 'AE Work')) });
  useAskStore.getState().send('What is on my plate?', null);
  await act(async () => {});
  const tasks = (sent as unknown as { tasks: { title: string; list: string; quadrant: string }[] }).tasks;
  expect(tasks).toHaveLength(ASK_TASKS_MAX);
  expect(tasks[0]).toMatchObject({ list: 'AE Work', quadrant: 'q3' });
  useAskStore.getState().cancel();
  useFollowups.setState({ openTasks: [] });
});

it('the real slot keeps its Added line, with the missed fields, across a remount, and Set the rest repairs that task', async () => {
  pinClock();
  useTaskEdit.setState({ editing: null, askDrafts: {}, owedDraft: null, askResults: {} });
  mocks.set('wall2_tasks_lists', () => ['AE Work']);
  mocks.set('wall2_task_tag_list', () => [{ label: 'Northwind', key: 'northwind' }]);
  const adds: string[] = [];
  let tagsDown = true;
  mocks.set('wall2_task_add', () => (adds.push('add'), 'new-7'));
  mocks.set('wall2_task_estimate', () => undefined);
  mocks.set('wall2_task_list', () => undefined);
  mocks.set('wall2_task_tags', () => {
    if (tagsDown) throw new Error('down');
    return [];
  });
  const first = render(<AskTaskSlot answerId="a7" task={PROPOSED} />);
  await act(async () => {});
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Add task/ }));
  });
  expect(screen.getByRole('status').textContent).toMatch(/Added: Send the revised quote/);
  expect(screen.getByRole('status').textContent).toMatch(/the tags were not set/);
  first.unmount();
  // A tab switch remounts the slot: the Added line comes back, never a live Add.
  render(<AskTaskSlot answerId="a7" task={PROPOSED} />);
  await act(async () => {});
  expect(screen.queryByRole('button', { name: /Add task/ })).toBeNull();
  expect(screen.getByRole('status').textContent).toMatch(/the tags were not set/);
  await new Promise((r) => setTimeout(r, 2));
  // The pinned clock does not move by itself: step it past the add's lock before the board read lands.
  vi.setSystemTime(Date.now() + 2);
  boardReadDone(Date.now());
  tagsDown = false;
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Set the rest' }));
  });
  expect(adds).toEqual(['add']);
  expect(screen.getByRole('status').textContent).not.toMatch(/not set/);
  expect(screen.queryByRole('button', { name: 'Set the rest' })).toBeNull();
});

it('Not now on the real slot holds across a remount', async () => {
  pinClock();
  useTaskEdit.setState({ editing: null, askDrafts: {}, owedDraft: null, askResults: {} });
  mocks.set('wall2_tasks_lists', () => ['AE Work']);
  mocks.set('wall2_task_tag_list', () => [{ label: 'Northwind', key: 'northwind' }]);
  const first = render(<AskTaskSlot answerId="a8" task={PROPOSED} />);
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
  first.unmount();
  const { container } = render(<AskTaskSlot answerId="a8" task={PROPOSED} />);
  await act(async () => {});
  expect(container.textContent).toBe('');
});
