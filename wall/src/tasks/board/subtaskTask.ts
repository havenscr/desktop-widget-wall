import { invoke } from '../../bridge/tauri';
import type { SubtaskItem, TaskItem } from '../model';

/** The reason shown when the task app did not answer; the tick may still have landed. */
export const NO_ANSWER_SUBTASK = 'No answer from the task app; check the board before ticking again';

function reasonOf(e: unknown): string {
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  const plain = text.trim();
  if (plain === '') return 'Could not save the tick';
  return plain === 'Could not reach the service' ? NO_ANSWER_SUBTASK : plain;
}

/** What a screen reader hears when a subtask is ticked or cleared: "Subtask done", "Subtask not done". */
export function subtaskAnnouncement(done: boolean): string {
  return done ? 'Subtask done' : 'Subtask not done';
}

/** The task with one subtask's done set; the count follows. A task without that subtask is returned as it was. */
export function withSubtaskDone(task: TaskItem, subId: string, done: boolean): TaskItem {
  const list = task.subtasks;
  if (!list || !list.some((s) => s.id === subId)) return task;
  const next: SubtaskItem[] = list.map((s) => (s.id === subId ? { ...s, done } : s));
  return { ...task, subtasks: next, subtasks_done: next.filter((s) => s.done).length };
}

/**
 * Ticks or clears one subtask through `wall2_subtask_done` and resolves with the `done` the task app kept. Checks both ids
 * first, so a bad value never reaches the command. Rejects with an Error whose message is the plain reason.
 */
export async function setSubtaskDone(taskId: string, subId: string, done: boolean): Promise<boolean> {
  if (typeof taskId !== 'string' || taskId.trim() === '') throw new Error('Unknown task');
  if (typeof subId !== 'string' || subId.trim() === '') throw new Error('Unknown subtask');
  try {
    const kept = await invoke<boolean>('wall2_subtask_done', { taskId, subId, done });
    return typeof kept === 'boolean' ? kept : done;
  } catch (e) {
    throw new Error(reasonOf(e));
  }
}
