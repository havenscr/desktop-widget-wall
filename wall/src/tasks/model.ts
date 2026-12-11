import { invoke } from '../bridge/tauri';
import { loadSettings } from '../settings/settings';
/** One tag on a task row, as Rust shapes it: a display label, and the task app's icon and colour names when it has them. */
export interface TaskTag {
  label: string;
  /** The tag exactly as the task app stores it; writes send this, never one rebuilt from `label`. */
  key?: string;
  icon?: string | null;
  color?: string | null;
}

/** One subtask of a task, as the board read lists it (sorted by `sort_order`). */
export interface SubtaskItem {
  id: string;
  title: string;
  done: boolean;
  sort_order?: number;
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
  /** Board read only: counts and dates. Each is absent when the store did not send a usable one. */
  subtasks_total?: number;
  subtasks_done?: number;
  /** The subtasks themselves, in order; the open row lists them. */
  subtasks?: SubtaskItem[];
  has_notes?: boolean;
  /** Board read only: done and total of the checklist at the top of the notes (AE Tasks' grammar). Absent when there is none. */
  checklist?: { done: number; total: number };
  /** Board read only: true when the task is mirrored on the DevOps board (the menu hides Turn into note and Delete). */
  devops?: boolean;
  links?: number;
  files?: number;
  comment_count?: number;
  /** The list's name. */
  list?: string;
  created_at?: string;
  updated_at?: string;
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

/** A count the page will trust: a whole number of 0 or more, else 0. */
function count(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The marks a closed row can carry: subtasks (done of total), notes, links, files. Empty ones are absent. */
export interface RowMarks {
  /** The checklist at the top of the notes: done of total (0 of 0 when there is none). */
  clDone: number;
  clTotal: number;
  subDone: number;
  subTotal: number;
  notes: boolean;
  links: number;
  files: number;
}

export function rowMarks(task: TaskItem): RowMarks {
  const subTotal = count(task.subtasks_total);
  const clTotal = count(task.checklist?.total);
  return {
    clTotal,
    clDone: Math.min(count(task.checklist?.done), clTotal),
    subTotal,
    subDone: Math.min(count(task.subtasks_done), subTotal),
    notes: task.has_notes === true,
    links: count(task.links),
    files: count(task.files),
  };
}

/** The marks in words for a screen reader: "2 of 5 subtasks, notes, 3 links, 1 file". Null when none. */
export function marksWords(task: TaskItem): string | null {
  const m = rowMarks(task);
  const out: string[] = [];
  if (m.clTotal > 0) out.push(`${m.clDone} of ${m.clTotal} checklist items`);
  if (m.subTotal > 0) out.push(`${m.subDone} of ${m.subTotal} subtasks`);
  if (m.notes) out.push('notes');
  if (m.links > 0) out.push(plural(m.links, 'link', 'links'));
  if (m.files > 0) out.push(plural(m.files, 'file', 'files'));
  return out.length ? out.join(', ') : null;
}

/** The open row's detail lines, one per fact, in order. Nothing for a fact the task does not have. */
export function detailFacts(task: TaskItem): string[] {
  const m = rowMarks(task);
  const out: string[] = [];
  if (m.subTotal > 0) out.push(`${m.subDone} of ${m.subTotal} subtasks done`);
  if (m.notes) out.push('Has notes');
  if (m.links > 0) out.push(plural(m.links, 'link', 'links'));
  if (m.files > 0) out.push(plural(m.files, 'file', 'files'));
  const c = count(task.comment_count);
  if (c > 0) out.push(plural(c, 'comment', 'comments'));
  return out;
}

function stampDate(s: string | undefined): Date | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "Nov 3", or "Nov 3, 2025" when the date is not in this year. */
function shortDate(d: Date, now: Date): string {
  const md = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? md : `${md}, ${d.getFullYear()}`;
}

/**
 * "Added Nov 3, updated 2 days ago": local calendar days, not 24 hour spans. Under two weeks the update
 * reads as today, yesterday or N days ago; older, as a date. Null when the task has no usable date.
 */
export function agesText(task: Pick<TaskItem, 'created_at' | 'updated_at'>, now: Date): string | null {
  const made = stampDate(task.created_at);
  const upd = stampDate(task.updated_at);
  const parts: string[] = [];
  if (made) parts.push(`Added ${shortDate(made, now)}`);
  if (upd) {
    const days = Math.max(0, Math.round((startOfDay(now) - startOfDay(upd)) / DAY_MS));
    const when = days === 0 ? 'today' : days === 1 ? 'yesterday' : days < 14 ? `${days} days ago` : `on ${shortDate(upd, now)}`;
    if (!made || days > 0 || startOfDay(made) !== startOfDay(upd)) parts.push(`${parts.length ? 'updated' : 'Updated'} ${when}`);
  }
  return parts.length ? parts.join(', ') : null;
}

export type RowMark = 'done' | 'failed' | undefined;

/** Rows to show: the server list minus rows that have faded out. */
export function visibleRows(tasks: TaskItem[], hidden: ReadonlySet<string>): TaskItem[] {
  return tasks.filter((t) => !hidden.has(t.id));
}

/**
 * Opens the owner's task app for a task (the app has no address for one task): Rust checks that the id came from the
 * last good task read, then starts the installed AE Tasks app in Edge when the Tools setting holds its id, else the tasks
 * address in an Edge app window, else the default browser. A refusal changes nothing on the wall.
 */
export function openTask(id: string): void {
  const appId = loadSettings().tasksEdgeAppId;
  invoke('wall2_open_task', appId === '' ? { id } : { id, appId }).catch(() => undefined);
}
