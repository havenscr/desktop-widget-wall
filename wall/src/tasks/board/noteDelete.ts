import { invoke } from '../../bridge/tauri';

/** The confirm step before Turn into note (AE Tasks moves it to Notes; turning it back is done there). */
export const NOTE_ASK = 'Moves to Notes in AE Tasks. Turning it back is done there.';
/** The confirm step before Delete: the wall has no Trash of its own. */
export const DELETE_ASK = "Goes to AE Tasks' Trash for 30 days";

/** What a kind change or a delete answered: `already` when a retry found it done (the write before it landed after all). */
export interface DoneOnce {
  already: boolean;
}

const doneOnce = (raw: unknown): DoneOnce => ({ already: typeof raw === 'object' && raw !== null && (raw as { already?: unknown }).already === true });

const reason = (e: unknown, fallback: string) => {
  const text = (typeof e === 'string' ? e : e instanceof Error ? e.message : '').trim();
  return new Error(text === '' ? fallback : text);
};

/** Turns a task into a note through `wall2_task_kind`. Rejects with the native side's plain reason. */
export async function turnIntoNote(id: string): Promise<DoneOnce> {
  try {
    return doneOnce(await invoke('wall2_task_kind', { id }));
  } catch (e) {
    throw reason(e, 'Could not turn the task into a note');
  }
}

/** Deletes a task through `wall2_task_delete` (to AE Tasks' Trash). Rejects with the native side's plain reason. */
export async function deleteTask(id: string): Promise<DoneOnce> {
  try {
    return doneOnce(await invoke('wall2_task_delete', { id }));
  } catch (e) {
    throw reason(e, 'Could not delete the task');
  }
}
