import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetReports, retryFor } from '../../tools/reports';
import { useTasksBoard } from './useTasksBoard';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const row = (id: string) => ({ id, title: id, due_at: null, due_is_all_day: false, quadrant: 'q1' });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  resetReports();
});

it('reads every task from the board command', async () => {
  mocks.set('wall2_tasks_board', () => [row('a'), row('b')]);
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  expect(result.current.status).toBe('ready');
  expect(result.current.tasks.map((t) => t.id)).toEqual(['a', 'b']);
});

it('says not set up, and keeps the last good list when a read fails', async () => {
  mocks.set('wall2_tasks_board', () => Promise.reject(new Error('not-configured')));
  const off = renderHook(() => useTasksBoard());
  await flush();
  expect(off.result.current.status).toBe('unconfigured');
  let fail = false;
  mocks.set('wall2_tasks_board', () => (fail ? Promise.reject(new Error('x')) : [row('a')]));
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  fail = true;
  await flush(2 * 60_000);
  expect(result.current.status).toBe('error');
  expect(result.current.tasks.map((t) => t.id)).toEqual(['a']);
});

it('a tick fades the row, saves with wall2_task_done and a later read settles it', async () => {
  let open = [row('a'), row('b')];
  const done: unknown[] = [];
  mocks.set('wall2_tasks_board', () => open);
  mocks.set('wall2_task_done', (a) => {
    done.push(a);
    open = open.filter((t) => t.id !== (a as { id: string }).id);
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.complete('a'));
  expect(result.current.marks.a).toBe('done');
  await flush(2500);
  expect(done).toEqual([{ id: 'a' }]);
  expect(result.current.tasks.map((t) => t.id)).toEqual(['b']);
  expect(result.current.marks.a).toBeUndefined();
});

it('a failed save brings the row back marked failed', async () => {
  mocks.set('wall2_tasks_board', () => [row('a')]);
  mocks.set('wall2_task_done', () => Promise.reject(new Error('nope')));
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.complete('a'));
  await flush(3000);
  expect(result.current.marks.a).toBe('failed');
  expect(result.current.hidden.has('a')).toBe(false);
});

it('a save that settles before the fade keeps the task visible when the next read has it open', async () => {
  const open = [row('a'), row('b')];
  mocks.set('wall2_tasks_board', () => open);
  mocks.set('wall2_task_done', () => undefined);
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.complete('a'));
  await flush(100);
  expect(result.current.tasks.map((t) => t.id)).toEqual(['a', 'b']);
  expect(result.current.marks.a).toBeUndefined();
  await flush(3000);
  expect(result.current.hidden.has('a')).toBe(false);
  expect(result.current.tasks.map((t) => t.id)).toContain('a');
  await flush(2 * 60_000);
  expect(result.current.hidden.has('a')).toBe(false);
});

it('a failed read after a save keeps the hidden and done marks until a read succeeds', async () => {
  let open = [row('a'), row('b')];
  let fail = false;
  mocks.set('wall2_tasks_board', () => (fail ? Promise.reject(new Error('x')) : open));
  mocks.set('wall2_task_done', () => {
    fail = true;
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.complete('a'));
  await flush(2500);
  expect(result.current.status).toBe('error');
  expect(result.current.hidden.has('a')).toBe(true);
  expect(result.current.marks.a).toBe('done');
  expect(result.current.tasks.map((t) => t.id)).toEqual(['a', 'b']);
  fail = false;
  open = [row('b')];
  await flush(2 * 60_000);
  expect(result.current.status).toBe('ready');
  expect(result.current.marks.a).toBeUndefined();
  expect(result.current.hidden.has('a')).toBe(false);
  expect(result.current.tasks.map((t) => t.id)).toEqual(['b']);
});

it('a retry that fails stays in error and keeps the list; a retry that works recovers', async () => {
  let mode: 'ok' | 'fail' = 'ok';
  mocks.set('wall2_tasks_board', () => (mode === 'fail' ? Promise.reject(new Error('x')) : [row('a')]));
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  mode = 'fail';
  await act(async () => {
    await retryFor('tasks')?.();
  });
  expect(result.current.status).toBe('error');
  await act(async () => {
    await retryFor('tasks')?.();
  });
  expect(result.current.status).toBe('error');
  expect(result.current.tasks.map((t) => t.id)).toEqual(['a']);
  mode = 'ok';
  await act(async () => {
    await retryFor('tasks')?.();
  });
  expect(result.current.status).toBe('ready');
});
