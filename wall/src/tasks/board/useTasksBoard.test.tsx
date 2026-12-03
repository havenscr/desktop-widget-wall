import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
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
