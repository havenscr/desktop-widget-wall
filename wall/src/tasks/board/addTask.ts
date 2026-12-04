import { invoke } from '../../bridge/tauri';
import { LANES, type LaneId } from './model';

/** The longest title the wall sends; the command checks the same limit. */
export const TITLE_MAX = 200;

export type AddDue = 'today' | 'tomorrow' | null;

/** The characters a title may not hold: control characters and the invisible ones that reorder or hide text (Rust refuses the same set). */
const UNSAFE = /[\p{Cc}­؜​-‏‪-‮⁠-⁤⁦-⁯﻿]/u;

/**
 * The reasons an add can show: short fixed lines that fit the one line over the day chips at 16 px. Nothing from a raw message
 * (an Error's text, a string from Rust) is ever shown as it came.
 */
export const REASON_TITLE_EMPTY = 'Type a title first';
export const REASON_TITLE_LONG = `Title over ${TITLE_MAX} characters`;
export const REASON_TITLE_CHAR = 'Title has a bad character';
/** A timed-out POST may have landed: say so, so a second add is not made blind. */
export const NO_ANSWER = 'No answer: check the board';
export const REASON_OTHER = 'Could not add the task';
const KNOWN = new Set([REASON_TITLE_EMPTY, REASON_TITLE_LONG, REASON_TITLE_CHAR, NO_ANSWER, REASON_OTHER]);

/** The title as it will be sent (trimmed), or the short reason it cannot be. */
export function checkTitle(raw: string): { title: string } | { error: string } {
  const title = raw.trim();
  if (title === '') return { error: REASON_TITLE_EMPTY };
  if ([...title].length > TITLE_MAX) return { error: REASON_TITLE_LONG };
  if (UNSAFE.test(title)) return { error: REASON_TITLE_CHAR };
  return { title };
}

/** "Not added: error 500" for an answer from the service with a status; "Not added: error N" never carries any other text. */
const notAdded = (status: string) => `Not added: error ${status}`;

/** The short fixed reason for any failure of an add: a raw message (an Error's text, or a string from Rust) maps to one of these lines, never shown itself. */
export function addReason(e: unknown): string {
  const text = (typeof e === 'string' ? e : e instanceof Error ? e.message : '').trim();
  if (text === 'Could not reach the service') return NO_ANSWER;
  const status = /^The service answered (\d{3})$/.exec(text);
  if (status) return notAdded(status[1]!);
  if (/^Not added: error \d{3}$/.test(text) || KNOWN.has(text)) return text;
  return REASON_OTHER;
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
    throw new Error(addReason(e));
  }
  if (typeof id !== 'string' || id === '') throw new Error(REASON_OTHER);
  return id;
}
