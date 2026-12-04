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
