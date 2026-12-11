import { invoke } from '../../bridge/tauri';
import type { TaskItem } from '../model';
import { dayFrom, dayKey, parseDay, snoozeResult, type SnoozeResult } from './dueTask';

/**
 * A snooze, by name: the only values `wall2_task_snooze` takes. Rust builds the write from the name and a fresh read of the task,
 * and checks the same show rules again, so a row that has gone stale (the menu stayed open past 11) is refused there.
 */
export type SnoozeSlot = 'later' | 'tonight' | 'tomorrow_am' | 'tomorrow_pm' | 'weekend' | 'next_mon' | 'next_tue' | 'clear' | `date:${string}`;

/** A row of the Snooze flyout: its label names the slot, its hint resolves it (AE Tasks' rule). */
export interface SnoozeRow {
  slot: Exclude<SnoozeSlot, 'clear' | `date:${string}`>;
  label: string;
  hint: string;
}

/** The two hours "later today" can land on, and how far ahead one must be to be offered: two hours, compared with `>=`. */
const LATER_HOURS = [13, 18] as const;
const LATER_GAP_MS = 2 * 60 * 60 * 1000;

const at = (day: Date, hour: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, 0, 0, 0);

/** "1 PM", "9 AM": the hour alone, as the mockup's hints. */
const hourLabel = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? 'AM' : 'PM'}`;

/** The hours "later today" still means: each two hours or more after `now`. */
export function laterHours(now: Date): number[] {
  return LATER_HOURS.filter((h) => at(now, h).getTime() >= now.getTime() + LATER_GAP_MS);
}

/** The Monday that starts next week: the coming Monday, or a week on from it when that is tomorrow (on a Sunday). */
export function nextWeekMonday(now: Date): Date {
  const ahead = (8 - now.getDay()) % 7 || 7;
  return dayFrom(now, ahead === 1 ? 8 : ahead);
}

/** The local day of a task's due ("YYYY-MM-DD"), or null when it has none or it cannot be read. */
export function dueDayOf(task: Pick<TaskItem, 'due_at' | 'due_is_all_day'>): string | null {
  const raw = task.due_at;
  if (!raw) return null;
  if (task.due_is_all_day || raw.length === 10) return parseDay(raw.slice(0, 10)) ? raw.slice(0, 10) : null;
  const t = new Date(raw);
  return Number.isNaN(t.getTime()) ? null : dayKey(t);
}

/** What each row resolves to, for the shared cases: a local "HH:MM" for the two reminder rows, a local date for the rest. */
export type SnoozeResolved = Partial<Record<'later' | 'tonight' | 'tomorrow' | 'weekend' | 'next_mon' | 'next_tue', string>>;

/**
 * The slot rows the Snooze flyout offers, in order, for a task due on `dueDay` (local "YYYY-MM-DD", or null) at `now`:
 * - Later today and Tonight only when the task has no due or is due today or earlier, and only for an hour two hours or more ahead
 *   (before 11 both, 11 to 4 Later today at 6 PM only, after 4 neither);
 * - Tomorrow morning and Tomorrow afternoon always;
 * - This weekend Monday to Thursday only (on Friday it is tomorrow; on the weekend it is today or gone);
 * - Next Monday (a week on when it is tomorrow) and Next Tuesday, the day after it.
 * `resolved` gets what each row lands on.
 */
export function snoozeRows(dueDay: string | null, now: Date, resolved?: SnoozeResolved): SnoozeRow[] {
  const rows: SnoozeRow[] = [];
  const today = dayKey(now);
  const hours = dueDay === null || dueDay <= today ? laterHours(now) : [];
  const hm = (h: number) => `${String(h).padStart(2, '0')}:00`;
  if (hours[0] !== undefined) {
    rows.push({ slot: 'later', label: 'Later today', hint: hourLabel(hours[0]) });
    if (resolved) resolved.later = hm(hours[0]);
  }
  if (hours[1] !== undefined) {
    rows.push({ slot: 'tonight', label: 'Tonight', hint: hourLabel(hours[1]) });
    if (resolved) resolved.tonight = hm(hours[1]);
  }
  rows.push({ slot: 'tomorrow_am', label: 'Tomorrow morning', hint: '9 AM' }, { slot: 'tomorrow_pm', label: 'Tomorrow afternoon', hint: '1 PM' });
  if (resolved) resolved.tomorrow = dayKey(dayFrom(now, 1));
  const dow = now.getDay();
  if (dow >= 1 && dow <= 4) {
    rows.push({ slot: 'weekend', label: 'This weekend', hint: 'Sat 9 AM' });
    if (resolved) resolved.weekend = dayKey(dayFrom(now, 6 - dow));
  }
  const monday = nextWeekMonday(now);
  rows.push({ slot: 'next_mon', label: 'Next Monday', hint: '9 AM' }, { slot: 'next_tue', label: 'Next Tuesday', hint: '9 AM' });
  if (resolved) {
    resolved.next_mon = dayKey(monday);
    resolved.next_tue = dayKey(dayFrom(monday, 1));
  }
  return rows;
}

/** A picked day ("YYYY-MM-DD") and optional time ("HH:MM") as the slot that writes them, or null when either is malformed. */
export function dateSlot(day: string, time: string): SnoozeSlot | null {
  if (!parseDay(day)) return null;
  if (time === '') return `date:${day}`;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? `date:${day}T${time}` : null;
}

/** The note after a due clear that took a repeat with it (AE Tasks' words). */
export const REPEAT_CLEARED = 'Repeat cleared: a repeating task needs a due date';
/** The confirm step before a due clear on a repeating task. */
export const STOP_REPEAT_ASK = 'Clear due and stop repeating?';

/** Snoozes a task through `wall2_task_snooze`. Rejects with the native side's plain reason. */
export async function snoozeTask(id: string, slot: SnoozeSlot, stopRepeat = false): Promise<SnoozeResult> {
  try {
    return snoozeResult(await invoke('wall2_task_snooze', { id, slot, stopRepeat }));
  } catch (e) {
    const text = (typeof e === 'string' ? e : e instanceof Error ? e.message : '').trim();
    throw new Error(text === '' ? 'Could not snooze the task' : text);
  }
}
