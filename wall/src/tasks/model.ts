import { invoke } from '../bridge/tauri';
/** One tag on a task row, as Rust shapes it: a display label, and the task app's icon and colour names when it has them. */
export interface TaskTag {
  label: string;
  icon?: string | null;
  color?: string | null;
}

export interface TaskItem {
  id: string;
  title: string;
  due_at: string | null;
  due_is_all_day: boolean;
  quadrant: string | null;
  /** Effort estimate in minutes: '15', '30', '45' or '60plus'. */
  est?: '15' | '30' | '45' | '60plus' | null;
  /** Up to three tags (never the one the read filtered by). Absent on reads that predate tags. */
  tags?: TaskTag[];
}

/** The error text the native side sends when `feeds.json` has no address for the service. */
export const NOT_CONFIGURED = 'not-configured';

export const REFRESH_MS = 120_000;
export const FADE_MS = 2000;
/** Holding a task row this long starts focus on it. */
export const LONG_PRESS_MS = 500;
/** A finger that moves further than this from where it went down cancels the hold. */
export const HOLD_SLOP_PX = 12;

/** The estimate chip: "15 m", "45 m", "60+ m", or null when there is no estimate. */
export function estText(est: TaskItem['est']): string | null {
  if (est === '15' || est === '30' || est === '45') return `${est} m`;
  if (est === '60plus') return '60+ m';
  return null;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** 3 PM, or 3:30 PM. */
function clockText(d: Date): string {
  const h = d.getHours();
  const m = d.getMinutes();
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** An all-day date is a calendar date: read its year, month and day as local, ignoring any time part. */
function allDayDate(raw: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** The task's due moment as a local date, and how many calendar days it is from `now` (negative: past), or null. */
function dueWhen(task: Pick<TaskItem, 'due_at' | 'due_is_all_day'>, now: Date): { when: Date; days: number; dateOnly: boolean } | null {
  if (!task.due_at) return null;
  // A bare date (no time) is a calendar date, read as local, never shifted by time zone.
  const bare = /^\d{4}-\d{2}-\d{2}$/.test(task.due_at);
  const dateOnly = task.due_is_all_day || bare;
  const when = dateOnly ? allDayDate(task.due_at) : new Date(task.due_at);
  if (!when || Number.isNaN(when.getTime())) return null;
  return { when, days: Math.round((startOfDay(when) - startOfDay(now)) / DAY_MS), dateOnly };
}

/** Whole calendar days from `now` to the task's due date (negative: past), or null when it has none. */
export function dueDays(task: Pick<TaskItem, 'due_at' | 'due_is_all_day'>, now: Date): number | null {
  return dueWhen(task, now)?.days ?? null;
}

/** The due moment in milliseconds (a date-only task is its local midnight), or null. For sorting. */
export function dueMs(task: Pick<TaskItem, 'due_at' | 'due_is_all_day'>, now: Date): number | null {
  return dueWhen(task, now)?.when.getTime() ?? null;
}

/** True for a task due today at a clock time that is still ahead of `now` (an all-day task never is). */
export function dueLaterToday(task: Pick<TaskItem, 'due_at' | 'due_is_all_day'>, now: Date): boolean {
  const due = dueWhen(task, now);
  return !!due && !due.dateOnly && due.days === 0 && due.when.getTime() > now.getTime();
}

/**
 * The small due line under a task title: "today 3 PM", "today", "tomorrow",
 * "Fri" (within the next six days), "Nov 20" (later), "overdue", or null.
 */
export function dueLine(task: Pick<TaskItem, 'due_at' | 'due_is_all_day'>, now: Date): string | null {
  const due = dueWhen(task, now);
  if (!due) return null;
  const { when, days, dateOnly } = due;
  if (days < 0) return 'overdue';
  if (days === 0) return dateOnly ? 'today' : `today ${clockText(when)}`;
  if (days === 1) return 'tomorrow';
  if (days <= 6) return DAYS[when.getDay()] ?? null;
  return `${MONTHS[when.getMonth()]} ${when.getDate()}`;
}

/**
 * How late an overdue task is, in plain words: "Due yesterday", "Due Monday, 2 days ago" (up to
 * six days back), "Due 12 days ago". Null for a task that is not overdue.
 */
export function overdueText(task: Pick<TaskItem, 'due_at' | 'due_is_all_day'>, now: Date): string | null {
  const due = dueWhen(task, now);
  if (!due || due.days >= 0) return null;
  const late = -due.days;
  if (late === 1) return 'Due yesterday';
  if (late <= 6) return `Due ${FULL_DAYS[due.when.getDay()]}, ${late} days ago`;
  return `Due ${late} days ago`;
}

/** The estimate chip's hover text: the estimate, and the due line unless the task is overdue (the mark beside it says how late). */
export function estTipText(due: string | null): string {
  return due && due !== 'overdue' ? `Estimate. Due ${due}` : 'Estimate';
}

/** Small text for a list that could not be refreshed; null while it is recent. */
export function updatedText(lastOk: number | null, now: number): string | null {
  if (lastOk === null) return null;
  const mins = Math.max(1, Math.floor((now - lastOk) / 60_000));
  if (mins < 60) return `updated ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  return hrs === 1 ? 'updated 1 hour ago' : `updated ${hrs} hours ago`;
}

export type RowMark = 'done' | 'failed' | undefined;

/** Rows to show: the server list minus rows that have faded out. */
export function visibleRows(tasks: TaskItem[], hidden: ReadonlySet<string>): TaskItem[] {
  return tasks.filter((t) => !hidden.has(t.id));
}

/**
 * Opens a task in the owner's task app: Rust checks that the id came from the last good
 * task read and opens the app with the system's default handler. A refusal changes
 * nothing on the wall.
 */
export function openTask(id: string): void {
  invoke('wall2_open_task', { id }).catch(() => undefined);
}
