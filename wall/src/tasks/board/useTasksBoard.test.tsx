import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetReports, retryFor } from '../../tools/reports';
import { DUE_REPEAT_ASK_ELSEWHERE, dueFields } from './dueTask';
import { useTasksBoard } from './useTasksBoard';
import { normTitle, RECENT_KEY, recentTitles } from '../../meet/followupsModel';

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

// Moves: the lane a move was sent to stands in for the stored one until a read begun after the write settles it.
const at = (lane: string, id = 'a') => ({ ...row(id), quadrant: lane });
const laneOf = (r: { current: ReturnType<typeof useTasksBoard> }, id = 'a') => r.current.tasks.find((t) => t.id === id)?.quadrant;
let stored = 'q1';
const gate = () => {
  let open: () => void = () => {};
  const p = new Promise<void>((r) => (open = r));
  return { p, open };
};

it('a periodic read that still shows the old lane, mid-write and returning right after success, keeps the row in the new lane', async () => {
  stored = 'q1';
  const g = gate();
  const slowRead = gate();
  let slow = 0;
  mocks.set('wall2_tasks_board', async () => {
    const lane = stored;
    if (slow === 1) {
      slow = 2;
      await slowRead.p;
    } else if (slow === 2) await new Promise<void>(() => {}); // the read the success queued stays out, so only the slow one is judged
    return [at(lane)];
  });
  mocks.set('wall2_task_move', async () => {
    await g.p;
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => void result.current.move('a', 'q2'));
  expect(laneOf(result)).toBe('q2');
  // A periodic read lands while the write runs and still shows the old lane.
  await flush(2 * 60_000);
  expect(laneOf(result)).toBe('q2');
  // Another periodic read is begun mid-write and returns only after the write settled.
  slow = 1;
  await flush(2 * 60_000);
  g.open();
  await flush();
  slowRead.open();
  await flush();
  expect(laneOf(result)).toBe('q2');
});

it('a read begun before a second move of the same task does not drop the second move lane', async () => {
  stored = 'q1';
  const readGate = gate();
  let slow = false;
  const g2 = gate();
  let moves = 0;
  mocks.set('wall2_tasks_board', async () => {
    const lane = stored;
    if (slow) await readGate.p;
    return [at(lane)];
  });
  mocks.set('wall2_task_move', async () => {
    moves += 1;
    if (moves === 2) await g2.p;
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  slow = true;
  act(() => void result.current.move('a', 'q2')); // move A succeeds and starts read R, which hangs
  await flush();
  expect(laneOf(result)).toBe('q2');
  act(() => void result.current.move('a', 'q3')); // move B starts while R is out
  expect(laneOf(result)).toBe('q3');
  readGate.open(); // R returns, showing the stored lane
  await flush();
  expect(laneOf(result)).toBe('q3');
  expect(result.current.moving.has('a')).toBe(true);
  g2.open();
  await flush();
});

it('a move that fails after an unread good move goes back to that move lane, not the stale stored one', async () => {
  stored = 'q1';
  mocks.set('wall2_tasks_board', async () => [at(stored)]);
  let moves = 0;
  const hold = gate();
  mocks.set('wall2_task_move', async () => {
    moves += 1;
    if (moves === 2) throw new Error('nope');
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  mocks.set('wall2_tasks_board', () => hold.p.then(() => [at(stored)]));
  act(() => void result.current.move('a', 'q2')); // good; its read hangs
  await flush();
  expect(laneOf(result)).toBe('q2');
  act(() => void result.current.move('a', 'q3')); // fails
  await flush();
  expect(laneOf(result)).toBe('q2');
  expect(result.current.moveErrors.a).toBe('nope');
  hold.open();
  await flush();
});

it('a move error clears when a later good read shows the task in the lane the move aimed for, and when a new move starts', async () => {
  stored = 'q1';
  mocks.set('wall2_tasks_board', () => [at(stored)]);
  let fail = true;
  mocks.set('wall2_task_move', async () => {
    if (fail) throw new Error('timed out');
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => void result.current.move('a', 'q2'));
  await flush();
  expect(result.current.moveErrors.a).toBe('timed out');
  // A read that still shows the old lane keeps the error.
  await flush(2 * 60_000);
  expect(result.current.moveErrors.a).toBe('timed out');
  // The write had landed after all.
  stored = 'q2';
  await flush(2 * 60_000);
  expect(result.current.moveErrors.a).toBeUndefined();
  // A new move clears an error at once.
  stored = 'q1';
  act(() => void result.current.move('a', 'q3'));
  await flush();
  expect(result.current.moveErrors.a).toBe('timed out');
  fail = false;
  act(() => void result.current.move('a', 'q4'));
  expect(result.current.moveErrors.a).toBeUndefined();
  await flush();
});

it('a double move() of the same task sends one write', async () => {
  stored = 'q1';
  mocks.set('wall2_tasks_board', () => [at(stored)]);
  const sent: unknown[] = [];
  mocks.set('wall2_task_move', (a) => {
    sent.push(a);
    return new Promise<void>(() => {});
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => {
    result.current.move('a', 'q2');
    result.current.move('a', 'q3');
  });
  await flush();
  expect(sent).toHaveLength(1);
  expect(laneOf(result)).toBe('q2');
});

// Due changes: the same settlement rules as a move, per task.
it('a second due pick of the same task while one runs is ignored, and the read settles the shown date', async () => {
  let stored: string | null = null;
  mocks.set('wall2_tasks_board', () => [{ ...row('a'), due_at: stored, due_is_all_day: stored !== null }]);
  let writes = 0;
  let release: () => void = () => {};
  mocks.set('wall2_task_due', () => {
    writes += 1;
    return new Promise<void>((r) => (release = () => ((stored = '2026-03-09'), r())));
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.setDue('a', 'tomorrow', 'Due tomorrow'));
  act(() => result.current.setDue('a', 'today', 'Due today'));
  expect(writes).toBe(1);
  expect(result.current.dueBusy.has('a')).toBe(true);
  expect(result.current.tasks[0]!.due_at).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00Z$/);
  release();
  await flush();
  expect(result.current.dueBusy.has('a')).toBe(false);
  expect(result.current.tasks[0]!.due_at).toBe('2026-03-09');
});

it('a read begun before a second due pick of the same task does not drop the second pick date', async () => {
  // A Wednesday: on a Sunday "tomorrow" and "next week" are the same Monday, and the two picks could not differ.
  vi.setSystemTime(new Date('2026-12-09T18:00:00Z'));
  let stored: string | null = null;
  const readGate = gate();
  let slow = false;
  const g2 = gate();
  let writes = 0;
  mocks.set('wall2_tasks_board', async () => {
    const d = stored;
    if (slow) await readGate.p;
    return [{ ...row('a'), due_at: d, due_is_all_day: d !== null }];
  });
  mocks.set('wall2_task_due', async () => {
    writes += 1;
    if (writes === 2) await g2.p;
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  slow = true;
  act(() => result.current.setDue('a', 'tomorrow', 'Due tomorrow')); // pick A succeeds and starts read R, which hangs
  await flush();
  const first = result.current.tasks[0]!.due_at;
  act(() => result.current.setDue('a', 'next_week', 'Due next week')); // pick B starts while R is out
  const second = result.current.tasks[0]!.due_at;
  expect(second).not.toBe(first);
  readGate.open(); // R returns, showing the stored (empty) date
  await flush();
  expect(result.current.tasks[0]!.due_at).toBe(second);
  expect(result.current.dueBusy.has('a')).toBe(true);
  g2.open();
  await flush();
});

it('a due pick that fails after an unread good pick goes back to that pick date, not the stale stored one', async () => {
  let stored: string | null = null;
  mocks.set('wall2_tasks_board', async () => [{ ...row('a'), due_at: stored, due_is_all_day: stored !== null }]);
  let writes = 0;
  const hold = gate();
  mocks.set('wall2_task_due', async () => {
    writes += 1;
    if (writes === 2) throw new Error('nope');
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  mocks.set('wall2_tasks_board', () => hold.p.then(() => [{ ...row('a'), due_at: stored, due_is_all_day: stored !== null }]));
  act(() => result.current.setDue('a', 'tomorrow', 'Due tomorrow')); // good; its read hangs
  await flush();
  const good = result.current.tasks[0]!.due_at;
  expect(good).not.toBeNull();
  act(() => result.current.setDue('a', 'next_week', 'Due next week')); // fails
  await flush();
  expect(result.current.tasks[0]!.due_at).toBe(good);
  expect(result.current.dueErrors.a).toBe('nope');
  hold.open();
  await flush();
});

it('a due clear the task app answers with a repeat question writes nothing and says why, never success', async () => {
  const due = { due_at: '2027-03-12T00:00:00Z', due_is_all_day: true };
  mocks.set('wall2_tasks_board', () => [{ ...row('a'), ...due }]);
  mocks.set('wall2_task_due', async () => ({ needsConfirm: true, repeatCleared: false, updatedAt: 'v1' }));
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.setDue('a', 'clear', 'Due cleared'));
  await flush();
  expect(result.current.tasks[0]!.due_at).toBe(due.due_at);
  expect(result.current.dueErrors.a).toBe(DUE_REPEAT_ASK_ELSEWHERE);
  expect(result.current.dueNote).toContain(`Could not set the due date: ${DUE_REPEAT_ASK_ELSEWHERE}`);
  expect(result.current.dueBusy.has('a')).toBe(false);
});

it('a due error clears on a later read showing the aimed date with the all-day flag, and not on the same date as a timed due', async () => {
  let stored: { due_at: string | null; due_is_all_day: boolean } = { due_at: null, due_is_all_day: false };
  mocks.set('wall2_tasks_board', () => [{ ...row('a'), ...stored }]);
  mocks.set('wall2_task_due', async () => {
    throw new Error('timed out');
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.setDue('a', 'tomorrow', 'Due tomorrow'));
  await flush();
  const aimed = dueFields('tomorrow', new Date())!.due_at!.slice(0, 10);
  expect(result.current.dueErrors.a).toBe('timed out');
  await flush(2 * 60_000);
  expect(result.current.dueErrors.a).toBe('timed out');
  // The same day, but timed: not the all-day date the pick aimed for.
  stored = { due_at: `${aimed}T09:00:00Z`, due_is_all_day: false };
  await flush(2 * 60_000);
  expect(result.current.dueErrors.a).toBe('timed out');
  // The write landed after all.
  stored = { due_at: `${aimed}T00:00:00Z`, due_is_all_day: true };
  await flush(2 * 60_000);
  expect(result.current.dueErrors.a).toBeUndefined();
});

it('a second estimate pick of the same task while one runs is ignored, and the read settles the shown estimate', async () => {
  let stored: string | null = null;
  mocks.set('wall2_tasks_board', () => [{ ...row('a'), est: stored }]);
  let writes = 0;
  let release: () => void = () => {};
  mocks.set('wall2_task_estimate', () => {
    writes += 1;
    return new Promise<void>((r) => (release = () => ((stored = '30'), r())));
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => void result.current.setEstimate('a', '30', 'Estimate 30 minutes'));
  act(() => void result.current.setEstimate('a', '45', 'Estimate 45 minutes'));
  expect(writes).toBe(1);
  expect(result.current.estBusy.has('a')).toBe(true);
  expect(result.current.tasks[0]!.est).toBe('30');
  release();
  await flush();
  expect(result.current.estBusy.has('a')).toBe(false);
  expect(result.current.tasks[0]!.est).toBe('30');
});

it('a read begun before a second estimate pick of the same task does not drop the second pick', async () => {
  const readGate = gate();
  let slow = false;
  const g2 = gate();
  let writes = 0;
  mocks.set('wall2_tasks_board', async () => {
    if (slow) await readGate.p;
    return [{ ...row('a'), est: null }];
  });
  mocks.set('wall2_task_estimate', async () => {
    writes += 1;
    if (writes === 2) await g2.p;
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  slow = true;
  act(() => void result.current.setEstimate('a', '15', 'n')); // succeeds and starts read R, which hangs
  await flush();
  act(() => void result.current.setEstimate('a', '45', 'n')); // starts while R is out
  expect(result.current.tasks[0]!.est).toBe('45');
  readGate.open(); // R returns, showing no estimate
  await flush();
  expect(result.current.tasks[0]!.est).toBe('45');
  expect(result.current.estBusy.has('a')).toBe(true);
  g2.open();
  await flush();
});

it('an estimate pick that fails after an unread good pick goes back to that pick, not the stale stored one; a failed first pick goes back to the stored one', async () => {
  mocks.set('wall2_tasks_board', async () => [{ ...row('a'), est: '15' }]);
  let writes = 0;
  const hold = gate();
  mocks.set('wall2_task_estimate', async () => {
    writes += 1;
    if (writes !== 1) throw new Error('nope');
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  mocks.set('wall2_tasks_board', () => hold.p.then(() => [{ ...row('a'), est: '15' }]));
  act(() => void result.current.setEstimate('a', '30', 'n')); // good; its read hangs
  await flush();
  expect(result.current.tasks[0]!.est).toBe('30');
  act(() => void result.current.setEstimate('a', '45', 'n')); // fails
  await flush();
  expect(result.current.tasks[0]!.est).toBe('30');
  expect(result.current.estErrors.a).toBe('nope');
  hold.open();
  await flush();
  // No unread pick: a failure restores the stored estimate.
  mocks.set('wall2_tasks_board', async () => [{ ...row('b'), est: '15' }]);
  await flush(2 * 60_000);
  act(() => void result.current.setEstimate('b', 'clear', 'n'));
  expect(result.current.tasks[0]!.est).toBeNull();
  await flush();
  expect(result.current.tasks[0]!.est).toBe('15');
  expect(result.current.estErrors.b).toBe('nope');
});

it('an estimate error clears on a later read showing the aimed value (null for clear), and not before', async () => {
  let stored: string | null = '15';
  mocks.set('wall2_tasks_board', () => [{ ...row('a'), est: stored }]);
  mocks.set('wall2_task_estimate', async () => {
    throw new Error('timed out');
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => void result.current.setEstimate('a', 'clear', 'n'));
  await flush();
  expect(result.current.estErrors.a).toBe('timed out');
  await flush(2 * 60_000);
  expect(result.current.estErrors.a).toBe('timed out');
  // The write landed after all.
  stored = null;
  await flush(2 * 60_000);
  expect(result.current.estErrors.a).toBeUndefined();
});

it('a bad estimate choice is ignored before anything is written', async () => {
  let writes = 0;
  mocks.set('wall2_tasks_board', () => [row('a')]);
  mocks.set('wall2_task_estimate', async () => void (writes += 1));
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => void result.current.setEstimate('a', '20' as never, 'n'));
  await flush();
  expect(writes).toBe(0);
  expect(result.current.estBusy.size).toBe(0);
});

const withSubs = (id: string, done: boolean[]) => ({
  ...row(id),
  subtasks_total: done.length,
  subtasks_done: done.filter(Boolean).length,
  subtasks: done.map((d, i) => ({ id: `${id}s${i + 1}`, title: `S${i + 1}`, done: d, sort_order: i })),
});

it('a subtask tick shows at once with the count, a second tick of it while one runs is ignored, and the read settles it', async () => {
  let stored = [false, true];
  mocks.set('wall2_tasks_board', () => [withSubs('a', stored)]);
  let writes = 0;
  let release: () => void = () => {};
  mocks.set('wall2_subtask_done', () => {
    writes += 1;
    return new Promise<boolean>((r) => (release = () => ((stored = [true, true]), r(true))));
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.setSubtask('a', 'as1', true, 'Subtask done'));
  act(() => result.current.setSubtask('a', 'as1', false, 'Subtask not done'));
  expect(writes).toBe(1);
  expect(result.current.subBusy.has('a/as1')).toBe(true);
  expect(result.current.tasks[0]!.subtasks![0]!.done).toBe(true);
  expect(result.current.tasks[0]!.subtasks_done).toBe(2);
  release();
  await flush();
  expect(result.current.subBusy.size).toBe(0);
  expect(result.current.tasks[0]!.subtasks_done).toBe(2);
});

it('a failed subtask tick flips back, says why, and the error clears on a read showing the aim or on closing the row', async () => {
  let stored = [false];
  mocks.set('wall2_tasks_board', () => [withSubs('a', stored)]);
  mocks.set('wall2_subtask_done', () => Promise.reject(new Error('The service answered 500')));
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.setSubtask('a', 'as1', true, 'Subtask done'));
  await flush();
  expect(result.current.tasks[0]!.subtasks![0]!.done).toBe(false);
  expect(result.current.tasks[0]!.subtasks_done).toBe(0);
  expect(result.current.subErrors.a).toBe('The service answered 500');
  // The write had landed after all: a later read shows the aimed state and the error goes.
  stored = [true];
  await flush(2 * 60_000);
  expect(result.current.subErrors.a).toBeUndefined();
  stored = [false];
  act(() => result.current.setSubtask('a', 'as1', true, 'Subtask done'));
  await flush();
  expect(result.current.subErrors.a).toBeDefined();
  act(() => result.current.clearSubError('a'));
  expect(result.current.subErrors.a).toBeUndefined();
});

it('two ticks on one task keep their own failures: A fails and B succeeds leaves A flagged until A lands', async () => {
  const stored = [false, false];
  mocks.set('wall2_tasks_board', () => [withSubs('a', stored)]);
  mocks.set('wall2_subtask_done', (args: unknown) => {
    const { subId, done } = args as { subId: string; done: boolean };
    if (subId === 'as1') return Promise.reject(new Error('The service answered 500'));
    stored[1] = done;
    return Promise.resolve(done);
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.setSubtask('a', 'as1', true, 'Subtask done'));
  await flush();
  expect(result.current.subErrors.a).toBe('The service answered 500');
  act(() => result.current.setSubtask('a', 'as2', true, 'Subtask done'));
  await flush(2 * 60_000);
  expect(stored[1]).toBe(true);
  expect(result.current.subErrors.a).toBe('The service answered 500');
  // A lands after all: the read shows its aim and only then does the failure go.
  stored[0] = true;
  await flush(2 * 60_000);
  expect(result.current.subErrors.a).toBeUndefined();
});

it('two ticks on one task: B fails, A succeeds, B stays flagged', async () => {
  const stored = [false, false];
  mocks.set('wall2_tasks_board', () => [withSubs('a', stored)]);
  mocks.set('wall2_subtask_done', (args: unknown) => {
    const { subId, done } = args as { subId: string; done: boolean };
    if (subId === 'as2') return Promise.reject(new Error('The service answered 500'));
    stored[0] = done;
    return Promise.resolve(done);
  });
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.setSubtask('a', 'as2', true, 'Subtask done'));
  await flush();
  act(() => result.current.setSubtask('a', 'as1', true, 'Subtask done'));
  await flush(2 * 60_000);
  expect(result.current.subErrors.a).toBe('The service answered 500');
});

it('a task completed through the wall is noted, so the Meet follow-ups never suggest it again; a failed save is not', async () => {
  localStorage.removeItem(RECENT_KEY);
  mocks.set('wall2_tasks_board', () => [
    { ...row('a'), title: 'Send the planning notes' },
    { ...row('b'), title: 'Book the venue' },
  ]);
  mocks.set('wall2_task_done', (a) => ((a as { id: string }).id === 'b' ? Promise.reject(new Error('nope')) : undefined));
  const { result } = renderHook(() => useTasksBoard());
  await flush();
  act(() => result.current.complete('a'));
  act(() => result.current.complete('b'));
  await flush(3000);
  expect(recentTitles()).toEqual([normTitle('Send the planning notes')]);
  localStorage.removeItem(RECENT_KEY);
});
