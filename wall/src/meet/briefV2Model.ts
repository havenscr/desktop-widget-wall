import type { BriefItem, BriefOut, BuildProgress, OpenItem, OpenItemStatus, StandStep } from '../bridge/meetBrief';
import { shortDate } from './briefModel';
import { clockText } from './model';
import type { CallType, Sharpen } from './sharpen';

/**
 * The Meet v2 brief card, as plain data: header, why line, the left and right columns in the order the call type asks for,
 * and the thread rows with the user's pins and hides applied. Everything here is shaped from the helper's answer plus
 * sharpen (wall only); nothing goes back to the helper.
 */

/** A brief answer that carries any Meet v2 field draws the v2 card; an older answer keeps the sections card. */
export function isV2(out: BriefOut | null): out is BriefOut {
  return !!out && out.state === 'ready' && (!!out.digest || !!out.header || !!out.series);
}

export type ChipTone = 'am' | 'cy' | 'mi' | 'vi';
const CHIP: Record<OpenItemStatus, [ChipTone, string]> = {
  ask: ['am', 'Ask them'],
  review: ['cy', 'Review'],
  confirm: ['mi', 'Confirm'],
  owed: ['am', 'Owed'],
  done: ['mi', 'Done'],
};

export interface SettleRow {
  n: number;
  title: string;
  detail: string | null;
  chip: { tone: ChipTone; label: string } | null;
}

export interface ThreadRow {
  /** The item id (opens its detail when the thread cannot be read). */
  id: string;
  /** The stable thread id for the reader, or null for a chat or an older helper. */
  thread: string | null;
  title: string;
  /** `16 messages`, `1`, or empty. */
  count: string;
  sub: string;
  pinned: boolean;
  icon: 'mail' | 'chat';
  /** The item failed the sender check: the row carries the Sender not checked tag. */
  unverified: boolean;
}

export interface FileRow {
  id: string | null;
  name: string;
  sub: string;
}

export type SectionKey = 'settle' | 'since' | 'stands' | 'threads' | 'files' | 'people';

export interface CardModel {
  icon: 'person' | 'series';
  who: string;
  sub: string[];
  why: { text: string; source: string | null } | null;
  /** Open items the user owes (owner you, status owed): the amber box. */
  owed: string[];
  settleTitle: string;
  settleWhen: string | null;
  settle: SettleRow[];
  since: { when: string; bullets: string[] } | null;
  stands: StandStep[];
  threads: ThreadRow[];
  /** Threads the user hid, for the `N hidden` line. */
  hiddenCount: number;
  files: FileRow[];
  left: SectionKey[];
  right: SectionKey[];
  recurring: boolean;
  /** No digest and no threads: the quiet line shows. */
  quiet: string | null;
}

const WHY_SOURCE: Record<string, string> = { calendly: 'their booking note', invite: 'the invite', mail: 'from mail' };
const GENERIC_NAME = /^(contact|lead|customer|unknown|someone)$/i;

/** The name and the line after it: `role, company`, with the deal when one is open. Never a generic CRM label. */
export function headerOf(out: BriefOut | null): { who: string | null; sub: string[] } {
  if (!out) return { who: null, sub: [] };
  const h = out.header;
  const deal = out.deals[0]?.name ?? null;
  if (h && !GENERIC_NAME.test(h.name)) {
    const roleCo = h.role && h.company ? `${h.role}, ${h.company}` : (h.role ?? h.company);
    return { who: h.name, sub: [roleCo, deal].filter((x): x is string => !!x) };
  }
  const person = out.people.find((p) => !GENERIC_NAME.test(p.name));
  const company = out.company?.name ?? null;
  if (person) return { who: person.name, sub: [company, deal].filter((x): x is string => !!x) };
  if (company) return { who: company, sub: deal ? [deal] : [] };
  return { who: null, sub: [] };
}

/** The ordering a call type asks for. The type the user picks leads with what that kind of call is about. */
export function orderOf(type: CallType | null, recurring: boolean): { left: SectionKey[]; right: SectionKey[] } {
  if (recurring && !type) return { left: ['since', 'settle'], right: ['threads', 'files', 'stands'] };
  switch (type) {
    case 'Kickoff':
      return { left: ['settle', 'since'], right: ['people', 'threads', 'files', 'stands'] };
    case 'Status check':
      return { left: ['stands', 'since', 'settle'], right: ['threads', 'files'] };
    case 'Sales':
      return { left: ['settle', 'since'], right: ['threads', 'stands', 'files'] };
    case 'Social':
      return { left: ['since', 'settle'], right: ['people', 'threads', 'files', 'stands'] };
    default:
      return { left: ['settle', 'since'], right: ['stands', 'threads', 'files'] };
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** `Oct 26 to Nov 30 · Dana Example`, `Nov 23 · you`. */
function threadSub(i: BriefItem, now: number): string {
  return [shortDate(i.when, now), i.who].filter(Boolean).join(' · ');
}

/** Mail and chat rows, the pinned ones first in pin order, the hidden ones left out. */
export function threadRows(out: BriefOut, sharpen: Pick<Sharpen, 'pins' | 'hidden'>, now: number): { rows: ThreadRow[]; hidden: number } {
  const all = out.items.filter((i) => i.source === 'mail' || i.source === 'chat');
  const hiddenIds = new Set(sharpen.hidden);
  const shown = all.filter((i) => !(i.thread && hiddenIds.has(i.thread)));
  const pinRank = (i: BriefItem) => (i.thread ? sharpen.pins.indexOf(i.thread) : -1);
  const ordered = [...shown.filter((i) => pinRank(i) >= 0).sort((a, b) => pinRank(a) - pinRank(b)), ...shown.filter((i) => pinRank(i) < 0)];
  return {
    hidden: all.length - shown.length,
    rows: ordered.map((i) => ({
      id: i.id,
      thread: i.thread ?? null,
      title: i.title,
      count: i.messages ? (i.messages === 1 ? '1' : `${i.messages} messages`) : '',
      sub: threadSub(i, now),
      pinned: pinRank(i) >= 0,
      icon: i.source === 'chat' ? 'chat' : 'mail',
      unverified: i.unverifiedSender,
    })),
  };
}

/** What came in since the last session: mail and chat dated after it, newest first, as short bullets. */
export function sinceOf(out: BriefOut, now: number): { when: string; bullets: string[] } | null {
  const prev = out.series?.recurring ? out.series.previousStart : null;
  if (!prev) return null;
  const from = Date.parse(prev);
  const fresh = out.items.filter((i) => (i.source === 'mail' || i.source === 'chat') && i.when && Date.parse(i.when) > from);
  if (fresh.length === 0) return null;
  const msgs = fresh.reduce((n, i) => n + (i.messages ?? 1), 0);
  return { when: `${shortDate(prev, now)} to today · ${plural(msgs, 'message')}`, bullets: fresh.slice(0, 3).map((i) => i.preview ?? i.title) };
}

function settleRows(items: OpenItem[]): SettleRow[] {
  return items.map((o, k) => {
    const base = o.status ? CHIP[o.status] : null;
    const label = o.statusLabel ?? base?.[1] ?? null;
    return { n: k + 1, title: o.title, detail: o.detail, chip: label ? { tone: base?.[0] ?? 'vi', label } : null };
  });
}

export function cardOf(out: BriefOut, opts: { now: number; title: string; invited: number; sharpen: Sharpen }): CardModel {
  const { now, sharpen } = opts;
  const recurring = !!out.series?.recurring;
  const head = headerOf(out);
  const d = out.digest ?? null;
  const owedItems = d ? d.openItems.filter((o) => o.owner === 'you' && o.status === 'owed') : [];
  const open = d ? d.openItems.filter((o) => !owedItems.includes(o)) : [];
  const { rows, hidden } = threadRows(out, sharpen, now);
  const digestFiles: FileRow[] = d ? d.files.map((f) => ({ id: null, name: f.name, sub: shortDate(f.when, now) })) : [];
  const itemFiles: FileRow[] = out.items.filter((i) => i.source === 'file').map((i) => ({ id: i.id, name: i.title, sub: threadSub(i, now) }));
  const hasDigest = !!d && (!!d.why || d.openItems.length > 0 || d.stands.length > 0);
  const order = orderOf(sharpen.type, recurring);
  const who = recurring ? opts.title : (head.who ?? opts.title);
  const company = out.header?.company ?? out.company?.name ?? null;
  const withWho = head.who ? (company && company !== head.who ? `${company}: ${head.who}` : head.who) : null;
  const sub = recurring ? ['recurring', withWho, opts.invited > 0 ? `${opts.invited} invited` : null].filter((x): x is string => !!x) : head.sub;
  const since = recurring && sharpen.since ? sinceOf(out, now) : null;
  return {
    icon: recurring ? 'series' : 'person',
    who,
    sub,
    why: d?.why ? { text: d.why, source: d.whySource ? WHY_SOURCE[d.whySource] : null } : null,
    owed: owedItems.map((o) => (o.detail ? `${o.title}: ${o.detail}` : o.title)),
    settleTitle: recurring ? 'Still open' : 'Settle today',
    settleWhen: recurring && open.length > 0 ? 'carried from earlier sessions' : null,
    settle: settleRows(open),
    since,
    stands: d?.stands ?? [],
    threads: rows,
    hiddenCount: hidden,
    files: digestFiles.length > 0 ? digestFiles : itemFiles,
    left: order.left,
    right: order.right,
    recurring,
    quiet: !hasDigest && rows.length === 0 && hidden === 0 && !since && digestFiles.length === 0 && itemFiles.length === 0 ? 'No digest for this meeting yet.' : null,
  };
}

/** How many rows a column section gets, so the card never scrolls: fewer when its column is crowded. */
export function capsOf(m: CardModel): { settle: number; threads: number; files: number; stands: number } {
  const rightHas = (k: SectionKey) => m.right.includes(k) && ((k === 'stands' && m.stands.length > 0) || (k === 'files' && m.files.length > 0) || (k === 'threads' && m.threads.length > 0));
  const crowded = rightHas('stands') && rightHas('files');
  // Rows with no detail line take half the height, so a list of short questions shows more of them.
  const short = m.settle.every((r) => !r.detail);
  const busy = m.owed.length > 0 || !!m.since;
  return { settle: short ? (busy ? 5 : 7) : busy ? 3 : 4, threads: crowded ? 2 : rightHas('stands') || rightHas('files') ? 3 : 5, files: rightHas('stands') ? 1 : 2, stands: 5 };
}

/** The building line under "Getting the brief ready": counts only, never a subject or a name. */
export function progressLine(p: BuildProgress | null | undefined): string {
  if (!p) return 'Reading mail, call notes and the CRM.';
  if (p.phase === 'mail') return p.threads > 0 ? `Reading ${plural(p.threads, 'thread')} (${plural(p.messages, 'message')}).` : 'Looking for mail with these people.';
  if (p.phase === 'notes') return `Read ${plural(p.threads, 'thread')} (${plural(p.messages, 'message')}); checking call notes and the CRM.`;
  return `Read ${plural(p.threads, 'thread')} (${plural(p.messages, 'message')}); writing the summary.`;
}

/** The hero's amber flag: other accepted work meetings that overlap this one. */
export function overlapLine(overlap: BriefOut['overlap']): string | null {
  const o = overlap ?? [];
  if (o.length === 0) return null;
  const at = (x: { title: string; start: string }) => `${x.title} at ${clockText(Date.parse(x.start))}`;
  if (o.length === 1) return `Overlaps ${at(o[0])}.`;
  const names = o.map(at);
  return `Overlaps ${o.length} meetings: ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}.`;
}

/** Up next's lines about the next meeting with something on file: its why, what to settle, what it overlaps. */
export function upNextLines(out: BriefOut | null): string[] {
  if (!out || out.state !== 'ready') return [];
  const d = out.digest;
  const lines: string[] = [];
  if (d?.why) lines.push(d.why.charAt(0).toUpperCase() + d.why.slice(1).replace(/\.?$/, '.'));
  const open = d?.openItems.filter((o) => o.status !== 'done').length ?? 0;
  if (open > 0) lines.push(`${plural(open, 'open item')} to settle.`);
  const ov = overlapLine(out.overlap);
  if (ov) lines.push(ov);
  return lines.slice(0, 3);
}
