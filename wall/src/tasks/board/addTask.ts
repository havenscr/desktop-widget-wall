import { invoke } from '../../bridge/tauri';
import { LANES, type LaneId } from './model';

/** The longest title the wall sends; the command checks the same limit. */
export const TITLE_MAX = 200;

export type AddDue = 'today' | 'tomorrow' | null;

/** The characters a title may not hold: control characters and the invisible ones that reorder or hide text (Rust refuses the same set). */
const UNSAFE = /[\p{Cc}­؜​-‏‪-‮⁠-⁤⁦-⁯﻿]/u;

/** The title as it will be sent (trimmed), or the plain reason it cannot be. */
export function checkTitle(raw: string): { title: string } | { error: string } {
  const title = raw.trim();
  if (title === '') return { error: 'Type a title first' };
  if ([...title].length > TITLE_MAX) return { error: `The title is over ${TITLE_MAX} characters` };
  if (UNSAFE.test(title)) return { error: 'The title has a character that cannot be used' };
  return { title };
}

/** The reason shown when the task app did not answer. */
export const NO_ANSWER = 'No answer from the task app; check the board before adding again';

/** The words for an error that came back from the command (a string from Rust, or an Error from the dev bridge). */
function reasonOf(e: unknown): string {
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  const plain = text.trim();
  if (plain === '') return 'Could not add the task';
  // A timed-out POST may have landed: say so, so a second add is not made blind.
  return plain === 'Could not reach the service' ? NO_ANSWER : plain;
}

/**
 * Adds a task through `wall2_task_add`. Checks the title, the lane and the due choice first, so a bad
 * value never reaches the command. Resolves with the new task's id; rejects with an Error whose
 * message is the plain reason.
 */
export async function addTask(rawTitle: string, lane: LaneId, due: AddDue): Promise<string> {
  const checked = checkTitle(rawTitle);
  if ('error' in checked) throw new Error(checked.error);
  if (!LANES.some((l) => l.id === lane)) throw new Error('Invalid lane');
  if (due !== null && due !== 'today' && due !== 'tomorrow') throw new Error('Invalid due');
  let id: unknown;
  try {
    id = await invoke<string>('wall2_task_add', { title: checked.title, lane, due });
  } catch (e) {
    throw new Error(reasonOf(e));
  }
  if (typeof id !== 'string' || id === '') throw new Error('Could not add the task');
  return id;
}
