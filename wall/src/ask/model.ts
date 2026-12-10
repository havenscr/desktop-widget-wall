import type { AskProposedTask, AskSource, AskSourceKind, AskStructured } from '../bridge/ask';
import { checkTitle } from '../tasks/board/addTask';

/** Ask anything: its words and small rules in one place. */

export const PLACEHOLDER = 'Ask anything';
export const UNVERIFIED = 'Unverified';
/** The kind line's word for an outside source whose domain did not pass the check. */
export const EXTERNAL = 'External';
/** At most this many earlier pairs go with a question (Rust caps the same). */
export const MAX_TURNS = 6;
/** At most this many source rows show under the newest answer. */
export const MAX_ROWS = 3;
/** The thread keeps at most this many questions in memory. */
export const MAX_THREAD = 20;

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

const QUADRANTS = ['q1', 'q2', 'q3', 'q4'] as const;
const ESTIMATES = ['15', '30', '45', '60plus'] as const;
/** The task app's tag rules, as `wall2_task_tags` checks them: at most 8 tags of at most 40 characters, no bad characters. */
const MAX_TAGS = 8;
const MAX_TAG_CHARS = 40;
const optStr = (v: unknown): v is string | null | undefined => v === null || v === undefined || typeof v === 'string';

/**
 * A proposed task, checked against the closed sets the task commands accept: the title through the add check, quadrant q1..q4,
 * estimate 15/30/45/60plus, tags through the tag rules. Anything that fails drops the whole task (null), never a half-fixed one.
 */
export function taskOf(v: unknown): AskProposedTask | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const title = checkTitle(typeof o.title === 'string' ? o.title : '');
  if (!('title' in title)) return null;
  const quadrant = o.quadrant ?? null;
  if (quadrant !== null && !(QUADRANTS as readonly unknown[]).includes(quadrant)) return null;
  const estimate = o.estimate ?? null;
  if (estimate !== null && !(ESTIMATES as readonly unknown[]).includes(estimate)) return null;
  const raw = o.tags ?? [];
  if (!Array.isArray(raw) || raw.length > MAX_TAGS) return null;
  const tags: string[] = [];
  for (const t of raw) {
    if (typeof t !== 'string') return null;
    const ok = checkTitle(t);
    if (!('title' in ok) || [...ok.title].length > MAX_TAG_CHARS) return null;
    if (!tags.some((x) => x.toLowerCase() === ok.title.toLowerCase())) tags.push(ok.title);
  }
  if (!optStr(o.due) || !optStr(o.time) || !optStr(o.list)) return null;
  return { title: title.title, due: o.due ?? null, time: o.time ?? null, list: o.list ?? null, quadrant: quadrant as AskProposedTask['quadrant'], estimate: estimate as AskProposedTask['estimate'], tags };
}

/**
 * The structured answer, checked again on this side (Rust already shaped it): a headline, up to four sections of up to six
 * plain-text items, and a proposed task that passed `taskOf`. Null when there is no headline or no section left: the chat
 * then shows the plain answer `a`.
 */
export function structuredOf(v: unknown): AskStructured | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const headline = str(o.headline, 200);
  if (!headline) return null;
  const sections = (Array.isArray(o.sections) ? o.sections : [])
    .map((x) => {
      const r = (x ?? {}) as Record<string, unknown>;
      const title = str(r.title, 40);
      const items = (Array.isArray(r.items) ? r.items : []).map((i) => str(i, 200)).filter((i): i is string => !!i).slice(0, 6);
      return title && items.length > 0 ? { title, items } : null;
    })
    .filter((x): x is AskStructured['sections'][number] => !!x)
    .slice(0, 4);
  if (sections.length === 0) return null;
  return { headline, sections, task: taskOf(o.task) };
}

export const searchingLine = (seconds: number): string => `Searching... ${Math.max(0, Math.floor(seconds))} s`;

const KIND_WORDS: Record<AskSourceKind, string> = { mail: 'Email', chat: 'Teams', calendar: 'Calendar', notes: 'Krisp', crm: 'HubSpot' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-12-02` as `Dec 2`; anything else is null. */
export function shortDate(ymd: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${MONTHS[month - 1]} ${day}`;
}

/** The row's kind line: the kind word, the sender's domain when it is external (the word External when there is
 * none to show), and the short date. */
export function kindLine(s: AskSource): string {
  const kind = KIND_WORDS[s.kind] ?? 'Source';
  return [kind, s.external ? s.domain || EXTERNAL : null, shortDate(s.date)].filter(Boolean).join(' · ');
}

/** The local day a time falls on, as `YYYY-M-D`; the thread belongs to one day. */
export const dayOf = (t: number): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** Milliseconds from `t` to the next local midnight. */
export function msToMidnight(t: number): number {
  const d = new Date(t);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return Math.max(1000, next - t);
}
