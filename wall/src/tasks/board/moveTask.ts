import { invoke } from '../../bridge/tauri';
import { LANES, type LaneId } from './model';

/** The reason shown when the task app did not answer; the move may still have landed. */
export const NO_ANSWER_MOVE = 'No answer from the task app; check the board before moving again';

/** The words for an error that came back from the command (a string from Rust, or an Error from the dev bridge). */
function reasonOf(e: unknown): string {
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  const plain = text.trim();
  if (plain === '') return 'Could not move the task';
  return plain === 'Could not reach the service' ? NO_ANSWER_MOVE : plain;
}

/** A move's target: a lane, or `clear` to leave the task unrated (both flags null; the board shows it in Neither). */
export type MoveTarget = LaneId | 'clear';

/**
 * Moves a task to a lane (or clears its quadrant) through `wall2_task_move`. Checks the id and the lane first, so a bad value never
 * reaches the command. Resolves when the task app accepted it; rejects with an Error whose message is the plain reason.
 */
export async function moveTask(id: string, lane: MoveTarget): Promise<void> {
  if (typeof id !== 'string' || id.trim() === '') throw new Error('Unknown task');
  if (lane !== 'clear' && !LANES.some((l) => l.id === lane)) throw new Error('Invalid lane');
  try {
    await invoke('wall2_task_move', { id, lane });
  } catch (e) {
    throw new Error(reasonOf(e));
  }
}
