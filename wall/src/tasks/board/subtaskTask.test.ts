import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('../../bridge/tauri', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { NO_ANSWER_SUBTASK, setSubtaskDone, subtaskAnnouncement, withSubtaskDone } from './subtaskTask';

afterEach(() => invoke.mockReset());

describe('withSubtaskDone', () => {
  const task = { id: 't', title: 'T', due_at: null, due_is_all_day: false, quadrant: 'q1', subtasks_total: 2, subtasks_done: 1, subtasks: [{ id: 'a', title: 'A', done: true }, { id: 'b', title: 'B', done: false }] };
  it('sets one subtask and the count follows', () => {
    const next = withSubtaskDone(task, 'b', true);
    expect(next.subtasks!.map((s) => s.done)).toEqual([true, true]);
    expect(next.subtasks_done).toBe(2);
    expect(withSubtaskDone(task, 'a', false).subtasks_done).toBe(0);
  });
  it('leaves a task without that subtask as it was', () => {
    expect(withSubtaskDone(task, 'zz', true)).toBe(task);
  });
});

describe('withSubtaskDone with a stored count past the list', () => {
  const list = Array.from({ length: 100 }, (_, i) => ({ id: `s${i}`, title: 'S', done: false }));
  const big = { id: 't', title: 'T', due_at: null, due_is_all_day: false, quadrant: 'q1', subtasks_total: 101, subtasks_done: 1, subtasks: list };
  it('moves the stored count by one, not the listed count', () => {
    const next = withSubtaskDone(big, 's0', true);
    expect(next.subtasks_done).toBe(2);
    expect(next.subtasks_total).toBe(101);
  });
  it('counts a done subtask that was dropped from the list', () => {
    const t = { ...big, subtasks_total: 102, subtasks_done: 1 };
    expect(withSubtaskDone(t, 's1', true).subtasks_done).toBe(2);
  });
  it('untick lowers by one and clamps at zero', () => {
    const t = { ...big, subtasks: list.map((s, i) => (i === 0 ? { ...s, done: true } : s)), subtasks_done: 1 };
    expect(withSubtaskDone(t, 's0', false).subtasks_done).toBe(0);
    expect(withSubtaskDone({ ...t, subtasks_done: 0 }, 's0', false).subtasks_done).toBe(0);
  });
  it('a tick that changes nothing returns the task as it was', () => {
    expect(withSubtaskDone(big, 's0', false)).toBe(big);
  });
});

describe('setSubtaskDone', () => {
  it('sends the ids and the state and returns what was kept', async () => {
    invoke.mockResolvedValue(false);
    await expect(setSubtaskDone('t1', 's1', true)).resolves.toBe(false);
    expect(invoke).toHaveBeenCalledWith('wall2_subtask_done', { taskId: 't1', subId: 's1', done: true });
  });
  it('refuses bad ids before the command', async () => {
    await expect(setSubtaskDone(' ', 's1', true)).rejects.toThrow('Unknown task');
    await expect(setSubtaskDone('t1', '', true)).rejects.toThrow('Unknown subtask');
    expect(invoke).not.toHaveBeenCalled();
  });
  it('turns errors into plain reasons', async () => {
    invoke.mockRejectedValueOnce('The service answered 500');
    await expect(setSubtaskDone('t1', 's1', true)).rejects.toThrow('The service answered 500');
    invoke.mockRejectedValueOnce('Could not reach the service');
    await expect(setSubtaskDone('t1', 's1', true)).rejects.toThrow(NO_ANSWER_SUBTASK);
    invoke.mockRejectedValueOnce(new Error(''));
    await expect(setSubtaskDone('t1', 's1', true)).rejects.toThrow('Could not save the tick');
  });
  it('announces the change', () => {
    expect(subtaskAnnouncement(true)).toBe('Subtask done');
    expect(subtaskAnnouncement(false)).toBe('Subtask not done');
  });
});
