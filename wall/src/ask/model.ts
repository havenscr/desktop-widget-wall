import type { AskSource, AskSourceKind } from '../bridge/ask';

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
