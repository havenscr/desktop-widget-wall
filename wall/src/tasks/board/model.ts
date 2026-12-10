import { dueDays, dueMs, type TaskItem } from '../model';

export type LaneId = 'q1' | 'q2' | 'q3' | 'q4';
export type BoardView = 'today' | 'week' | 'all';

/** The four quadrant lanes, in board order. The task store sends `q1` to `q4` (CONTRACT: urgent and important flags). */
export const LANES: readonly { id: LaneId; title: string }[] = [
  { id: 'q1', title: 'Urgent + Important' },
  { id: 'q2', title: 'Urgent' },
  { id: 'q3', title: 'Important' },
  { id: 'q4', title: 'Neither' },
];

export const VIEWS: readonly { id: BoardView; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'all', label: 'All' },
];

/**
 * The one table from a stored quadrant value to a lane. A task the owner has not rated (null) or a
 * value this table does not know lands in Neither, the lane the task app itself uses for "no flags".
 */
const LANE_OF: Readonly<Record<string, LaneId>> = { q1: 'q1', q2: 'q2', q3: 'q3', q4: 'q4' };

/** The lane a stored quadrant names, or null for a task not rated yet (or a value this table does not know). */
export function ratedLane(quadrant: string | null | undefined): LaneId | null {
  return quadrant && Object.hasOwn(LANE_OF, quadrant) ? LANE_OF[quadrant]! : null;
}

export function laneOf(quadrant: string | null | undefined): LaneId {
  return (quadrant && Object.hasOwn(LANE_OF, quadrant) ? LANE_OF[quadrant] : undefined) ?? 'q4';
}

/** Minutes an estimate counts for (`60plus` counts as 60). */
export function estMinutes(est: TaskItem['est']): number {
  return est === '60plus' ? 60 : est === '15' || est === '30' || est === '45' ? Number(est) : 0;
}

/** "45m", "2h", "12h 15m"; "0m" for nothing. */
export function minutesText(total: number): string {
  if (total <= 0) return '0m';
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** Today: overdue and due today. Week: overdue through six days ahead. All: every open task. */
export function inView(task: TaskItem, view: BoardView, now: Date): boolean {
  if (view === 'all') return true;
  const days = dueDays(task, now);
  if (days === null) return false;
  return view === 'today' ? days <= 0 : days <= 6;
}

/** A task matches a find text when every word is in its title or one of its tag names (case ignored). */
export function matchesFind(task: TaskItem, text: string): boolean {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = `${task.title} ${(task.tags ?? []).map((t) => t.label).join(' ')}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** True when a task just added with this title and due shows under the view and Find (a due today or tomorrow, all day). */
export function willShow(title: string, due: 'today' | 'tomorrow' | null, view: BoardView, find: string): boolean {
  const inV = view === 'all' || due === 'today' || (due === 'tomorrow' && view === 'week');
  return inV && matchesFind({ title: title.trim(), tags: [] } as unknown as TaskItem, find);
}

/** Soonest due first (overdue first); no due date last; equal dues keep the server order. */
export function sortByDue(tasks: readonly TaskItem[], now: Date): TaskItem[] {
  return tasks
    .map((t, i) => ({ t, i, d: dueMs(t, now) }))
    .sort((a, b) => (a.d === null ? (b.d === null ? 0 : 1) : b.d === null ? -1 : a.d - b.d) || a.i - b.i)
    .map((x) => x.t);
}

export interface Lane {
  id: LaneId;
  title: string;
  tasks: TaskItem[];
  minutes: number;
}

export interface Board {
  lanes: Lane[];
  shown: number;
  minutes: number;
}

/** A task is in a list when its list name matches (case and outer spaces ignored); null (All lists) keeps every task. */
export function inList(task: TaskItem, list: string | null): boolean {
  if (list === null) return true;
  return (task.list ?? '').trim().toLowerCase() === list.trim().toLowerCase();
}

/**
 * The List menu's entries: every list the lists read names (its order), then any list a task carries that the read did not
 * name, each with its count of tasks under the view and Find (the board before the list filter). `all` counts them all.
 */
export function listCounts(tasks: readonly TaskItem[], names: readonly string[], view: BoardView, find: string, now: Date): { all: number; lists: { name: string; count: number }[] } {
  const kept = tasks.filter((t) => inView(t, view, now) && matchesFind(t, find));
  const out: { name: string; count: number }[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const k = name.trim().toLowerCase();
    if (k === '' || seen.has(k)) return;
    seen.add(k);
    out.push({ name: name.trim(), count: 0 });
  };
  names.forEach(add);
  for (const t of tasks) if (t.list) add(t.list);
  for (const t of kept) {
    const e = t.list ? out.find((x) => x.name.toLowerCase() === t.list!.trim().toLowerCase()) : undefined;
    if (e) e.count += 1;
  }
  return { all: kept.length, lists: out };
}

/** The board for a view, a find text and a list (null for all): every lane (empty ones too), each sorted by due. */
export function buildBoard(tasks: readonly TaskItem[], view: BoardView, find: string, now: Date, list: string | null = null): Board {
  const kept = tasks.filter((t) => inView(t, view, now) && matchesFind(t, find) && inList(t, list));
  const lanes = LANES.map(({ id, title }): Lane => {
    const own = sortByDue(
      kept.filter((t) => laneOf(t.quadrant) === id),
      now,
    );
    return { id, title, tasks: own, minutes: own.reduce((sum, t) => sum + estMinutes(t.est), 0) };
  });
  return { lanes, shown: kept.length, minutes: lanes.reduce((sum, l) => sum + l.minutes, 0) };
}

/** "24 shown, 12h 15m"; "6 shown in AE Work, 3h" while the board is narrowed to one list. */
export function summaryText(board: Pick<Board, 'shown' | 'minutes'>, list: string | null = null): string {
  return `${board.shown} shown${list === null ? '' : ` in ${list}`}, ${minutesText(board.minutes)}`;
}

/** The two count cards at the top of the Tasks tab's left column: open tasks due before today, and due today (not overdue). */
export function dueCounts(tasks: readonly TaskItem[], now: Date): { overdue: number; today: number } {
  let overdue = 0;
  let today = 0;
  for (const t of tasks) {
    const days = dueDays(t, now);
    if (days === null) continue;
    if (days < 0) overdue += 1;
    else if (days === 0) today += 1;
  }
  return { overdue, today };
}

/** The facts line in the time bar card: open tasks due tomorrow (the full list), and tasks on today's board with no estimate (the set the bar's minutes come from). */
export function factCounts(tasks: readonly TaskItem[], now: Date): { tomorrow: number; noEstimate: number } {
  let tomorrow = 0;
  let noEstimate = 0;
  for (const t of tasks) {
    if (dueDays(t, now) === 1) tomorrow += 1;
    if (inView(t, 'today', now) && estMinutes(t.est) === 0) noEstimate += 1;
  }
  return { tomorrow, noEstimate };
}
