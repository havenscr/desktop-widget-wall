import { checkTitle } from '../tasks/board/addTask';
import type { TaskTag } from '../tasks/model';

/**
 * The task editor's draft and the closed sets every proposed task is checked against before it shows (a suggestion
 * from a call, a task Ask proposed). Pure: no reads, no writes.
 */

export type Quadrant = 'q1' | 'q2' | 'q3' | 'q4';
export type Estimate = '15' | '30' | '45' | '60plus';

export interface TaskDraft {
  title: string;
  /** Local day "YYYY-MM-DD", or null for no due date. */
  due: string | null;
  /** Local time "HH:MM", or null (no time, or All day). */
  time: string | null;
  allDay: boolean;
  quadrant: Quadrant;
  estimate: Estimate | null;
  /** A list name exactly as the wall's lists read gave it, or null to leave the task app's default. */
  list: string | null;
  /** Stored tag keys, from the wall's known tags only. */
  tags: string[];
}

/** The four quadrants in AE Tasks order (two by two: Q1 and Q3 on top, Q2 and Q4 under them), with their words. */
export const QUADRANTS: readonly { id: Quadrant; code: string; label: string }[] = [
  { id: 'q1', code: 'Q1', label: 'Urgent + Important' },
  { id: 'q3', code: 'Q3', label: 'Important' },
  { id: 'q2', code: 'Q2', label: 'Urgent' },
  { id: 'q4', code: 'Q4', label: 'Neither' },
];

export const ESTIMATE_PICKS: readonly { id: Estimate; label: string }[] = [
  { id: '15', label: '15m' },
  { id: '30', label: '30m' },
  { id: '45', label: '45m' },
  { id: '60plus', label: '60m+' },
];

export const TIME_PICKS: readonly { id: string; label: string }[] = [
  { id: '09:00', label: '9:00 AM' },
  { id: '13:00', label: '1:00 PM' },
  { id: '18:00', label: '6:00 PM' },
];

/** A suggestion with no quadrant, estimate or list takes these (the editor changes them). */
export const DEFAULT_QUADRANT: Quadrant = 'q3';
export const DEFAULT_ESTIMATE: Estimate = '30';
/** The list a suggestion lands in when it names none, used only when the lists read has it. */
export const DEFAULT_LIST = 'AE Work';
/** The most tags a proposed task may carry. */
export const MAX_PROPOSED_TAGS = 5;
/** The longest title a proposal may have (the contract's limit; the editor itself allows the board's 200). */
export const PROPOSAL_TITLE_MAX = 120;

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isQuadrant(v: unknown): v is Quadrant {
  return v === 'q1' || v === 'q2' || v === 'q3' || v === 'q4';
}

export function isEstimate(v: unknown): v is Estimate {
  return v === '15' || v === '30' || v === '45' || v === '60plus';
}

/** "YYYY-MM-DD" of a local date. */
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The local date a "YYYY-MM-DD" names, or null when it is not a real calendar date. */
export function parseYmd(s: unknown): Date | null {
  if (typeof s !== 'string') return null;
  const m = YMD.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return ymd(d) === s ? d : null;
}

export function isHhmm(s: unknown): s is string {
  return typeof s === 'string' && HHMM.test(s);
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

/** The first day after today with this weekday (0 Sunday to 6 Saturday): never today itself. */
function nextWeekday(now: Date, day: number): Date {
  const ahead = (day - now.getDay() + 7) % 7 || 7;
  return addDays(now, ahead);
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The due quick picks: Today, Tomorrow, the next Friday and the next Monday ("Fri 11", "Mon 14"). */
export function duePicks(now: Date): { id: string; label: string }[] {
  const fri = nextWeekday(now, 5);
  const mon = nextWeekday(now, 1);
  return [
    { id: ymd(now), label: 'Today' },
    { id: ymd(addDays(now, 1)), label: 'Tomorrow' },
    { id: ymd(fri), label: `Fri ${fri.getDate()}` },
    { id: ymd(mon), label: `Mon ${mon.getDate()}` },
  ];
}

/** A due as a row shows it: "Today", "Tomorrow", "Fri Dec 11", "No date"; "Overdue · Dec 4" for a day gone. */
export function dueLabel(due: string | null, now: Date): string {
  const d = parseYmd(due);
  if (!d) return 'No date';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days < 0) return `Overdue · ${MON[d.getMonth()]} ${d.getDate()}`;
  return `${WD[d.getDay()]} ${MON[d.getMonth()]} ${d.getDate()}`;
}

/** "9:00 AM" for "09:00". */
export function timeLabel(hhmm: string | null): string {
  if (!isHhmm(hhmm)) return 'No time';
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function quadrantCode(q: Quadrant): string {
  return q.toUpperCase();
}

export function estimateLabel(e: Estimate | null): string | null {
  return ESTIMATE_PICKS.find((p) => p.id === e)?.label ?? null;
}

/** The known list a name matches (case and outer spaces ignored), in the lists read's own spelling. */
export function knownList(name: unknown, lists: readonly string[]): string | null {
  if (typeof name !== 'string') return null;
  const want = name.trim().toLowerCase();
  return lists.find((l) => l.trim().toLowerCase() === want) ?? null;
}

/** The known tag a name matches by stored key or label (case and outer spaces ignored). */
export function knownTag(name: unknown, tags: readonly TaskTag[]): TaskTag | null {
  if (typeof name !== 'string') return null;
  const want = name.trim().toLowerCase();
  if (want === '') return null;
  return tags.find((t) => (t.key ?? t.label).trim().toLowerCase() === want || t.label.trim().toLowerCase() === want) ?? null;
}

export interface KnownSets {
  lists: readonly string[];
  tags: readonly TaskTag[];
}

/** What a proposal may carry: an Ask task ("s.task" in the contract) or a follow-up suggestion. */
export interface ProposedTask {
  title: unknown;
  due?: unknown;
  time?: unknown;
  list?: unknown;
  quadrant?: unknown;
  estimate?: unknown;
  tags?: unknown;
}

/**
 * The draft a proposed task becomes, or null when any field it carries falls outside the closed sets: the new-title check
 * (and the contract's 120), a real date from today on, an "HH:MM" time with a date, q1 to q4, 15/30/45/60plus, a list the
 * wall's lists read gave, and at most five tags the wall's tag list knows. A field left out takes the default.
 */
export function proposalDraft(p: ProposedTask | null | undefined, known: KnownSets, now: Date): TaskDraft | null {
  if (!p || typeof p !== 'object') return null;
  if (typeof p.title !== 'string') return null;
  const checked = checkTitle(p.title);
  if ('error' in checked || [...checked.title].length > PROPOSAL_TITLE_MAX) return null;
  let due: string | null = null;
  if (p.due != null) {
    const d = parseYmd(p.due);
    if (!d || ymd(d) < ymd(now)) return null;
    due = ymd(d);
  }
  let time: string | null = null;
  if (p.time != null) {
    if (!isHhmm(p.time) || due === null) return null;
    time = p.time;
  }
  if (p.quadrant != null && !isQuadrant(p.quadrant)) return null;
  if (p.estimate != null && !isEstimate(p.estimate)) return null;
  let list: string | null = knownList(DEFAULT_LIST, known.lists);
  if (p.list != null) {
    list = knownList(p.list, known.lists);
    if (list === null) return null;
  }
  const tags: string[] = [];
  if (p.tags != null) {
    if (!Array.isArray(p.tags) || p.tags.length > MAX_PROPOSED_TAGS) return null;
    for (const raw of p.tags) {
      const tag = knownTag(raw, known.tags);
      if (!tag) return null;
      const key = tag.key ?? tag.label;
      if (!tags.some((k) => k.toLowerCase() === key.toLowerCase())) tags.push(key);
    }
  }
  return {
    title: checked.title,
    due,
    time,
    allDay: due !== null && time === null,
    quadrant: isQuadrant(p.quadrant) ? p.quadrant : DEFAULT_QUADRANT,
    estimate: isEstimate(p.estimate) ? p.estimate : DEFAULT_ESTIMATE,
    list,
    tags,
  };
}

/** The reason a draft cannot be saved, or null. The editor shows it beside Save. */
export function draftProblem(d: TaskDraft, known: KnownSets, now: Date): string | null {
  const checked = checkTitle(d.title);
  if ('error' in checked) return checked.error;
  if (d.due !== null) {
    const day = parseYmd(d.due);
    if (!day) return 'Pick a real date';
    if (d.due < ymd(now)) return 'That date has passed';
  }
  if (d.time !== null && (!isHhmm(d.time) || d.due === null)) return 'A time needs a date';
  if (!isQuadrant(d.quadrant)) return 'Pick a quadrant';
  if (d.estimate !== null && !isEstimate(d.estimate)) return 'Pick an estimate';
  if (d.list !== null && knownList(d.list, known.lists) === null) return 'Pick a list';
  if (d.tags.length > MAX_PROPOSED_TAGS) return `${MAX_PROPOSED_TAGS} tags at most`;
  if (d.tags.some((t) => knownTag(t, known.tags) === null)) return 'Pick tags from the list';
  return null;
}

/** "AE Work · Q1 · 30m": the list, quadrant and estimate line of a card. */
/** A draft's due as words (Today, Tomorrow or the date, with its time when it has one), or null for no due date. */
export function dueWords(d: Pick<TaskDraft, 'due' | 'time' | 'allDay'>, now: Date): string | null {
  if (!d.due) return null;
  return `${dueLabel(d.due, now)}${d.time && !d.allDay ? `, ${timeLabel(d.time)}` : ''}`;
}

export function draftFacts(d: Pick<TaskDraft, 'list' | 'quadrant' | 'estimate'>): string {
  return [d.list, quadrantCode(d.quadrant), estimateLabel(d.estimate)].filter(Boolean).join(' · ');
}
