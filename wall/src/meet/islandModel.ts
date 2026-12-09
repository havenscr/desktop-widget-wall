import type { BriefItem, BriefOut, SourceState } from '../bridge/meetBrief';
import { shortDate } from './briefModel';
import { invitedCount } from './heroModel';
import { clockText, type Meeting, type MeetingDetails, type Person, type Reply } from './model';
import { daysAhead } from './todayModel';

/** The small reply mark on a person's initials: yes (mint tick), no (red cross), or not yet (grey). */
export type Mark = 'y' | 'n' | 'q';

export function markOf(r: Reply): Mark {
  if (r === 'yes' || r === 'organizer') return 'y';
  if (r === 'no') return 'n';
  return 'q';
}

/** A section a failed source belongs to. */
export type SectionId = 'last' | 'threads' | 'files';

/** One row of Open threads or Files: title, who and kind, date. */
export interface MiniRow {
  id: string;
  icon: 'mail' | 'chat' | 'file' | 'folder';
  title: string;
  sub: string;
  when: string;
  openKey: string | null;
}

export interface ActionLine {
  text: string;
  done: boolean;
}

/** The newest call note (Krisp), or a CRM note when there is none. */
export interface LastTime {
  id: string;
  bullets: string[];
  actions: ActionLine[];
  /** `Oct 21 · Krisp`, or `· CRM` for the fallback. */
  when: string;
  openKey: string | null;
}

export interface Sections {
  /** The invite's own words. */
  agenda: string | null;
  last: LastTime | null;
  threads: MiniRow[];
  files: MiniRow[];
  /** Named people from the invite, and how many more were invited. */
  people: Person[];
  peopleMore: number;
  /** True when a brief item or brief person matches someone invited, so the section says Coming and not New to you. */
  known: boolean;
  /** The amber line per section for a source the brief could not read. */
  failed: Partial<Record<SectionId, string>>;
}

/** How the card lays its sections out. */
export type Layout = 'two' | 'one' | 'people' | 'none';

export const FAILED_SOURCE: Record<string, { section: SectionId; line: string }> = {
  mail: { section: 'threads', line: 'Mail could not be read, so threads may be missing' },
  chats: { section: 'threads', line: 'Teams could not be read, so chats may be missing' },
  notes: { section: 'last', line: 'Notes could not be read, so last time may be missing' },
  crm: { section: 'last', line: 'The CRM could not be read, so its notes may be missing' },
  files: { section: 'files', line: 'Files could not be read, so some may be missing' },
};

/** The quiet lines the card draws when parts are missing. */
export const NO_AGENDA = 'No agenda in the invite.';
export const NO_AGENDA_NEXT = 'No agenda in its invite';
export const NO_HISTORY = 'No mail, chats, notes or CRM record yet.';
export const NOTHING_ON_FILE = 'Nothing on file for this one.';

/** How many people each place draws; the rest are a count. */
export const PEOPLE_MAX = { people: 21, one: 6, two: 4, upnext: 6 } as const;

const at = (i: BriefItem) => {
  const t = i.when ? Date.parse(i.when) : NaN;
  return Number.isNaN(t) ? -Infinity : t;
};
const newest = (items: BriefItem[]) => items.map((item, n) => ({ item, n })).sort((a, b) => at(b.item) - at(a.item) || a.n - b.n).map((x) => x.item);

/** A note's preview as up to four bullets: its own lines when it has them, else its sentences. */
export function splitBullets(text: string | null, max = 4): string[] {
  if (!text) return [];
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, '').trim()).filter(Boolean);
  const parts = lines.length > 1 ? lines : (lines[0] ?? '').split(/(?<=[.!?])\s+(?=\S)/).map((s) => s.trim()).filter(Boolean);
  return parts.slice(0, max);
}

/** An action is done when it starts with `[x]` or `Done:`, or ends with `(sent ...)` or `(done ...)`. */
export function actionLine(a: string): ActionLine {
  const head = /^\s*(?:\[x\]|done:)\s*/i;
  if (head.test(a)) return { text: a.replace(head, ''), done: true };
  return { text: a.trim(), done: /\((?:sent|done)\b[^)]*\)\s*$/i.test(a) };
}

function miniOf(i: BriefItem, now: number): MiniRow {
  const icon = i.kind === 'folder' ? 'folder' : i.source === 'mail' ? 'mail' : i.source === 'chat' ? 'chat' : 'file';
  const kind = i.source === 'mail' ? 'Email' : i.source === 'chat' ? 'Teams' : null;
  const sub = [i.who, kind].filter((s): s is string => !!s).join(' · ');
  return { id: i.id, icon, title: i.title, sub, when: shortDate(i.when, now), openKey: i.openKey };
}

function lastOf(items: BriefItem[], now: number): LastTime | null {
  const krisp = items.find((i) => i.source === 'note');
  const crm = krisp ? null : items.find((i) => i.source === 'crm' && i.kind === 'note');
  const n = krisp ?? crm;
  if (!n) return null;
  const date = shortDate(n.when, now);
  const from = krisp ? 'Krisp' : 'CRM';
  const bullets = splitBullets(n.preview);
  return { id: n.id, bullets: bullets.length > 0 ? bullets : [n.title], actions: n.actions.slice(0, 3).map(actionLine), when: date ? `${date} · ${from}` : from, openKey: n.openKey };
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * What each section holds. Brief items are left out while On Air is live and while the brief is not ready; the invite and
 * the people still show.
 */
export function sectionsOf(out: BriefOut | null, details: MeetingDetails | null | undefined, now: number, onAir: boolean, compact = false): Sections {
  const ready = !onAir && out !== null && out.state === 'ready';
  const items = ready ? newest(out.items) : [];
  const threads = items.filter((i) => i.source === 'mail' || i.source === 'chat');
  const files = items.filter((i) => i.source === 'file');
  const people = details?.people ?? [];
  const names = new Set([...(ready ? out.people.map((p) => norm(p.name)) : []), ...items.map((i) => (i.who ? norm(i.who) : ''))].filter(Boolean));
  const failed: Partial<Record<SectionId, string>> = {};
  if (ready) {
    for (const [src, f] of Object.entries(FAILED_SOURCE)) {
      if ((out.sources as unknown as Record<string, SourceState>)[src] === 'failed' && !failed[f.section]) failed[f.section] = f.line;
    }
  }
  // Compact (the Up next card, which shares its height with the meeting's title): one thread and one file.
  const fileCap = compact || threads.length > 1 ? 1 : 2;
  const threadCap = compact ? 1 : files.length > 0 || people.length > 0 ? 2 : 3;
  return {
    agenda: details?.invite ?? null,
    last: lastOf(items, now),
    threads: threads.slice(0, threadCap).map((i) => miniOf(i, now)),
    files: files.slice(0, fileCap).map((i) => miniOf(i, now)),
    people,
    peopleMore: details?.peopleMore ?? 0,
    known: people.some((p) => names.has(norm(p.name))),
    failed,
  };
}

/**
 * Two columns when the left (agenda, last time) and the right (threads, files) both have something; one column
 * otherwise. With only people, the people fill the card; with nothing at all, `none`.
 */
export function layoutOf(s: Sections): Layout {
  const left = !!s.agenda || !!s.last || !!s.failed.last;
  const right = s.threads.length > 0 || s.files.length > 0 || !!s.failed.threads || !!s.failed.files;
  if (left && right) return 'two';
  if (left || right) return 'one';
  return s.people.length > 0 ? 'people' : 'none';
}

/** "11 yes, 2 no, 5 no reply": only the counts that are not zero. */
export function replyTally(people: readonly Person[]): string {
  const yes = people.filter((p) => markOf(p.reply) === 'y').length;
  const no = people.filter((p) => p.reply === 'no').length;
  const maybe = people.filter((p) => p.reply === 'maybe').length;
  const none = people.filter((p) => p.reply === 'none').length;
  return [yes && `${yes} yes`, no && `${no} no`, maybe && `${maybe} maybe`, none && `${none} no reply`].filter(Boolean).join(', ');
}

/** "18 invited, 11 yes", "4 invited", or "Just you". */
export function invitedLine(d: MeetingDetails | null | undefined): string {
  const n = invitedCount(d);
  if (n === 0) return 'Just you';
  const yes = (d?.people ?? []).filter((p) => markOf(p.reply) === 'y').length;
  return yes > 0 ? `${n} invited, ${yes} yes` : `${n} invited`;
}

/** True when a meeting has invite words or anyone else invited. */
export function hasDetails(d: MeetingDetails | null | undefined): boolean {
  return !!d?.invite || invitedCount(d) > 0;
}

/** The meeting Up next names: the first that starts after now, today or tomorrow, with anything on file. A started meeting is never next. */
export function pickUpNext(after: readonly Meeting[], now: number): Meeting | undefined {
  return after.find((m) => Date.parse(m.start) > now && daysAhead(Date.parse(m.start), now) <= 1 && hasDetails(m.details));
}

/** "1:30 PM, in 90 min" today, "Tomorrow, 9 AM" tomorrow. */
export function upNextWhen(startMs: number, now: number): string {
  if (daysAhead(startMs, now) >= 1) return `Tomorrow, ${clockText(startMs)}`;
  if (startMs <= now) return `${clockText(startMs)}, started`;
  const mins = Math.max(1, Math.ceil((startMs - now) / 60_000));
  return `${clockText(startMs)}, in ${mins} min`;
}

/** A short agenda is set larger when it has the card to itself: 30 px up to 150 characters, 25 px up to 300, else 22 px. */
export function inviteSize(text: string): 'l' | 'm' | 's' {
  return text.length <= 150 ? 'l' : text.length <= 300 ? 'm' : 's';
}
