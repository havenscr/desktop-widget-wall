import { dueDays, type TaskItem } from "../model";
import { resolveDue } from "./dueTask";
import { laneOf, LANES, type LaneId } from "./model";

/** A task untouched this many days (or more) is stale, overdue or not. */
export const STALE_DAYS = 21;
/** Friday, as `Date.getDay()` counts it. */
const FRIDAY = 5;
const DAY_MS = 86_400_000;

/** The calendar days from the local day of `from` to the local day of `now`. */
function daysBetween(from: Date, now: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((b - a) / DAY_MS);
}

/** Whole local days since the task last changed, or null when the board read sent no usable date. */
export function untouchedDays(
  task: Pick<TaskItem, "updated_at">,
  now: Date,
): number | null {
  if (!task.updated_at) return null;
  const d = new Date(task.updated_at);
  return Number.isNaN(d.getTime()) ? null : Math.max(0, daysBetween(d, now));
}

/** Stale: due before today, or not updated in `STALE_DAYS` days. A task with neither date is not stale. */
export function isStale(task: TaskItem, now: Date): boolean {
  const due = dueDays(task, now);
  if (due !== null && due < 0) return true;
  const idle = untouchedDays(task, now);
  return idle !== null && idle >= STALE_DAYS;
}

/** True on a Friday, in the local time of `now`. */
export function isSweepDay(now: Date): boolean {
  return now.getDay() === FRIDAY;
}

/** The sweep week: the local Monday that starts the week holding `now`, as YYYY-MM-DD. A Keep holds until the next one. */
export function sweepWeek(now: Date): string {
  const back = (now.getDay() + 6) % 7;
  const m = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${String(m.getFullYear()).padStart(4, "0")}-${p(m.getMonth() + 1)}-${p(m.getDate())}`;
}

/** The stale tasks not kept this week, most overdue first, then the longest untouched; the order is fixed when a sweep starts. */
export function sweepQueue(
  tasks: readonly TaskItem[],
  kept: ReadonlySet<string>,
  now: Date,
): TaskItem[] {
  return tasks
    .filter((t) => !kept.has(t.id) && isStale(t, now))
    .map((t, i) => ({
      t,
      i,
      d: dueDays(t, now),
      u: untouchedDays(t, now) ?? 0,
    }))
    .sort((a, b) => {
      const ao = a.d !== null && a.d < 0;
      const bo = b.d !== null && b.d < 0;
      if (ao !== bo) return ao ? -1 : 1;
      if (ao && bo && a.d !== b.d) return a.d! - b.d!;
      return b.u - a.u || a.i - b.i;
    })
    .map((x) => x.t);
}

/** The pass's order after Skip for now: tasks skipped once go after the rest, in the order they were skipped; the rest keep theirs. */
export function laterOrder<T extends { id: string }>(open: readonly T[], later: readonly string[]): T[] {
  const at = (id: string) => later.indexOf(id);
  return open
    .map((t, i) => ({ t, i, l: at(t.id) }))
    .sort((a, b) => a.l - b.l || a.i - b.i)
    .map((x) => x.t);
}

/** Whether the Friday chip shows, and its count: only on a sweep day, only when something is stale and not kept this week. */
export function sweepChip(
  tasks: readonly TaskItem[],
  kept: ReadonlySet<string>,
  now: Date,
): number | null {
  if (!isSweepDay(now)) return null;
  const n = sweepQueue(tasks, kept, now).length;
  return n > 0 ? n : null;
}

const KEY = "wall2.tasks.sweep";

/** The task ids kept in the sweep week of `now`; ids kept in an earlier week are not read. */
export function readKept(
  now: Date,
  storage: Pick<Storage, "getItem"> = localStorage,
): Set<string> {
  try {
    const v = JSON.parse(storage.getItem(KEY) ?? "null") as {
      week?: unknown;
      ids?: unknown;
    } | null;
    if (v && v.week === sweepWeek(now) && Array.isArray(v.ids))
      return new Set(v.ids.filter((x): x is string => typeof x === "string"));
  } catch {
    /* storage can be blocked or hold anything */
  }
  return new Set();
}

/** Remembers `id` as kept in this week's sweep; the stored list is this week's only. */
export function keepTask(
  id: string,
  now: Date,
  storage: Pick<Storage, "getItem" | "setItem"> = localStorage,
): void {
  const ids = readKept(now, storage);
  ids.add(id);
  try {
    storage.setItem(
      KEY,
      JSON.stringify({ week: sweepWeek(now), ids: [...ids] }),
    );
  } catch {
    /* storage can be blocked; the task is then asked about again */
  }
}

/** Dev builds only: `?sweep=on` forces Friday, `?sweepn=N` keeps the first N stale tasks. Null outside a dev build or without the knob. */
export function sweepKnob(
  search: string = typeof window !== "undefined" ? window.location.search : "",
): { cap: number | null } | null {
  if (!import.meta.env.DEV) return null;
  const q = new URLSearchParams(search);
  if (q.get("sweep") !== "on") return null;
  const n = Number(q.get("sweepn"));
  return { cap: Number.isInteger(n) && n > 0 ? n : null };
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The card's due fact: "Overdue 9 days, due Nov 2" in amber, or null when the task is not overdue. */
export function overdueFact(task: TaskItem, now: Date): string | null {
  const days = dueDays(task, now);
  if (days === null || days >= 0 || !task.due_at) return null;
  const d = new Date(
    task.due_is_all_day ? `${task.due_at.slice(0, 10)}T00:00:00` : task.due_at,
  );
  return `Overdue ${plural(-days, "day", "days")}, due ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** "Not touched in 5 weeks" (whole weeks from three up), "Not touched in 12 days" under that; null for a task changed in the last 3 weeks. */
export function untouchedFact(task: TaskItem, now: Date): string | null {
  const days = untouchedDays(task, now);
  if (days === null || days < STALE_DAYS) return null;
  return `Not touched in ${plural(Math.floor(days / 7), "week", "weeks")}`;
}

/** The Next week key's line: "Due Mon, Nov 16". */
export function nextWeekLine(now: Date): string {
  const r = resolveDue("next_week", now);
  if ("error" in r || r.day === null) return "Due next Monday";
  return `Due ${WEEKDAYS[r.day.getDay()]}, ${MONTHS[r.day.getMonth()]} ${r.day.getDate()}`;
}

/** The lane's title for a task, as the lane chip on the card reads. */
export function laneTitle(task: Pick<TaskItem, "quadrant">): {
  id: LaneId;
  title: string;
} {
  const id = laneOf(task.quadrant);
  return { id, title: LANES.find((l) => l.id === id)!.title };
}

/** The header line: "9 tasks overdue or not touched in 3 weeks". */
export function sweepHeadline(n: number): string {
  return `${plural(n, "task", "tasks")} overdue or not touched in 3 weeks`;
}
