import { invoke } from '../../bridge/tauri';

/** A due choice: the only values the command takes. `date:YYYY-MM-DD` is a calendar day from today to `DUE_MAX_DAYS` ahead. */
export type DueChoice = 'today' | 'tomorrow' | 'next_week' | 'clear' | `date:${string}`;

/** The farthest day a picked date may be, in days from today (Rust refuses the same). */
export const DUE_MAX_DAYS = 731;

const pad = (n: number) => String(n).padStart(2, '0');

/** A local date as `YYYY-MM-DD`. */
export function dayKey(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** `YYYY-MM-DD` as a local date at midnight, or null when it is not a real calendar date. */
export function parseDay(raw: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}

/** Local midnight of the day that holds `now`, plus `days` calendar days. */
export function dayFrom(now: Date, days: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
}

/** The first and last day a date may be picked, from `now`. */
export function dueRange(now: Date): { min: Date; max: Date } {
  return { min: dayFrom(now, 0), max: dayFrom(now, DUE_MAX_DAYS) };
}

/** The day a choice names (null for "clear"), or the plain reason it cannot be used. */
export function resolveDue(choice: string, now: Date): { day: Date | null } | { error: string } {
  if (choice === 'clear') return { day: null };
  if (choice === 'today') return { day: dayFrom(now, 0) };
  if (choice === 'tomorrow') return { day: dayFrom(now, 1) };
  // The coming Monday; seven days on when today is Monday.
  if (choice === 'next_week') return { day: dayFrom(now, 7 - ((now.getDay() + 6) % 7)) };
  if (!choice.startsWith('date:')) return { error: 'Invalid due' };
  const day = parseDay(choice.slice(5));
  if (!day) return { error: 'Invalid due' };
  const { min, max } = dueRange(now);
  if (day < min) return { error: 'That date has passed' };
  if (day > max) return { error: 'That date is too far ahead' };
  return { day };
}

/** The due fields a choice sets, as the board holds them: an all-day date, or none. Null when the choice is not valid. */
export function dueFields(choice: string, now: Date): { due_at: string | null; due_is_all_day: boolean } | null {
  const r = resolveDue(choice, now);
  if ('error' in r) return null;
  return r.day === null ? { due_at: null, due_is_all_day: false } : { due_at: `${dayKey(r.day)}T00:00:00Z`, due_is_all_day: true };
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Friday 12 Dec". */
export function dayWords(d: Date): string {
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** What a screen reader hears when a due date is picked: "Due tomorrow", "Due Friday 12 Dec (not in this view)", "Due date cleared". */
export function dueAnnouncement(choice: string, now: Date, leavesView: boolean): string {
  const r = resolveDue(choice, now);
  if ('error' in r) return '';
  const base = r.day === null ? 'Due date cleared' : choice === 'today' ? 'Due today' : choice === 'tomorrow' ? 'Due tomorrow' : `Due ${dayWords(r.day)}`;
  return leavesView ? `${base} (not in this view)` : base;
}

/** The reason shown when the task app did not answer; the change may still have landed. */
export const NO_ANSWER_DUE = 'No answer from the task app; check the board before setting it again';

/** The words for an error that came back from the command (a string from Rust, or an Error from the dev bridge). */
function reasonOf(e: unknown): string {
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  const plain = text.trim();
  if (plain === '') return 'Could not set the due date';
  return plain === 'Could not reach the service' ? NO_ANSWER_DUE : plain;
}

/**
 * Sets or clears a task's due date through `wall2_task_due`. Checks the id and the choice first, so a bad value never
 * reaches the command. A clear also clears the reminder, and on a repeating task writes nothing until it is sent again with
 * `stopRepeatAt`, the `updatedAt` its `needsConfirm` answer gave (refused when the task changed since). Resolves when the task app
 * accepted it; rejects with an Error whose message is the plain reason.
 */
export async function setTaskDue(id: string, choice: string, now: Date = new Date(), stopRepeatAt?: string): Promise<SnoozeResult> {
  if (typeof id !== 'string' || id.trim() === '') throw new Error('Unknown task');
  const r = resolveDue(typeof choice === 'string' ? choice : '', now);
  if ('error' in r) throw new Error(r.error);
  try {
    return snoozeResult(await invoke('wall2_task_due', stopRepeatAt === undefined ? { id, due: choice } : { id, due: choice, stopRepeatAt }));
  } catch (e) {
    throw new Error(reasonOf(e));
  }
}

/** Why a due clear with no repeat question in reach wrote nothing: the task repeats. */
export const DUE_REPEAT_ASK_ELSEWHERE = 'This task repeats; clear its due from Snooze to choose';

/**
 * The answer of a snooze or a due change: `needsConfirm` when a due clear would stop a repeat and nothing was written (ask, then send
 * it again with `stopRepeatAt` set to `updatedAt`, the version asked about); `repeatCleared` when a confirmed clear took the repeat
 * with it.
 */
export interface SnoozeResult {
  needsConfirm: boolean;
  repeatCleared: boolean;
  updatedAt: string | null;
}

/** Reads a snooze or due answer; anything else counts as a plain write. A question without its version cannot be confirmed. */
export function snoozeResult(raw: unknown): SnoozeResult {
  const o = (raw ?? {}) as Partial<Record<keyof SnoozeResult, unknown>>;
  const updatedAt = typeof o.updatedAt === 'string' && o.updatedAt !== '' ? o.updatedAt : null;
  return { needsConfirm: o.needsConfirm === true, repeatCleared: o.repeatCleared === true, updatedAt };
}
