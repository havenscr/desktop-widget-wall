import type { BriefFollowups, FollowupSuggestion } from '../bridge/meetBrief';
import type { Meeting } from './model';
/**
 * Follow-ups after calls: the wall's own queue of task suggestions, copied from a brief's `followups` the first time the
 * wall sees them (the helper keeps them only 60 minutes after a call), and the handled set, both in localStorage and keyed
 * by suggestion id. A suggestion is pending until it is added or dropped, and it is hidden while an open or recently done
 * task has the same title. Pure functions plus a small load and save; no reads of the task app here.
 */

export type KrispState = BriefFollowups['krisp'];

/** One suggestion as the brief sends it ("followups.suggestions[]"). */
export type Suggestion = FollowupSuggestion;

/** The brief's `followups` block. */
export type Followups = BriefFollowups;

/**
 * The key the queue files a meeting's suggestions under: one per occurrence (account, start, end), the per-occurrence form
 * of `sharpenKey`. Never the meeting's action key, which the native side renews on every read.
 */
export function occurrenceKey(m: Pick<Meeting, 'accountId' | 'start' | 'end'>): string {
  return `o:${m.accountId}|${m.start}|${m.end}`;
}

/** The meeting a suggestion came from, as the wall knows it. */
export interface FollowupMeeting {
  /** `occurrenceKey` of the meeting. */
  key: string;
  title: string;
  /** RFC 3339. */
  start: string;
  end: string;
}

export interface QueueItem extends Suggestion {
  meetingKey: string;
  meetingTitle: string;
  meetingStart: string;
  meetingEnd: string;
  /** Epoch ms the wall first saw it. */
  seenAt: number;
}

export type HandledHow = 'added' | 'dropped';

export interface FollowupsState {
  queue: QueueItem[];
  handled: Record<string, { how: HandledHow; at: number }>;
}

export const FOLLOWUPS_KEY = 'wall2.meet.followups';
export const RECENT_KEY = 'wall2.meet.recentTasks';
export const ID_RE = /^[A-Za-z0-9:_-]{1,64}$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;
/** A queued suggestion is kept a week; a handled mark 30 days (longer than any suggestion lives). */
export const QUEUE_DAYS = 7;
export const HANDLED_DAYS = 30;
export const MAX_QUEUE = 60;
/** A task the wall added or ticked done counts as recently done for 14 days. */
export const RECENT_DAYS = 14;
const MAX_RECENT = 200;
const UNSAFE = /[\p{Cc}­؜​-‏‪-‮⁠-⁤⁦-⁯﻿]/u;

function clip(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (t === '' || UNSAFE.test(t)) return null;
  return [...t].slice(0, max).join('');
}

/** One suggestion checked field by field, or null when its id or title is unusable. */
export function cleanSuggestion(raw: unknown): Suggestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !ID_RE.test(r.id)) return null;
  const title = clip(r.title, 120);
  if (!title) return null;
  return {
    id: r.id,
    title,
    dueWords: clip(r.dueWords, 40),
    due: typeof r.due === 'string' && YMD.test(r.due) ? r.due : null,
    mine: r.mine === true,
    source: r.source === 'brief' ? 'brief' : 'krisp',
    quote: clip(r.quote, 200),
  };
}

/** A brief's `followups` checked, or null when it has none. At most 5 summary lines and 12 suggestions. */
export function cleanFollowups(raw: unknown): Followups | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const krisp: KrispState = r.krisp === 'ready' || r.krisp === 'none' || r.krisp === 'late' ? r.krisp : 'waiting';
  const summary = (Array.isArray(r.summary) ? r.summary : [])
    .map((s) => clip(s, 200))
    .filter((s): s is string => s !== null)
    .slice(0, 5);
  const seen = new Set<string>();
  const suggestions: Suggestion[] = [];
  for (const s of Array.isArray(r.suggestions) ? r.suggestions : []) {
    const c = cleanSuggestion(s);
    if (c && !seen.has(c.id)) {
      seen.add(c.id);
      suggestions.push(c);
    }
    if (suggestions.length === 12) break;
  }
  return { krisp, summary, suggestions };
}

/** The empty state. */
export function emptyState(): FollowupsState {
  return { queue: [], handled: {} };
}

/** Copies the suggestions the wall has not seen into the queue (first sight wins; a handled id never comes back). */
export function ingest(state: FollowupsState, meeting: FollowupMeeting, f: Followups | null, now: number): FollowupsState {
  if (!f || f.suggestions.length === 0) return state;
  const known = new Set(state.queue.map((q) => q.id));
  const fresh = f.suggestions
    .filter((s) => !known.has(s.id) && !Object.hasOwn(state.handled, s.id))
    .map((s) => ({ ...s, meetingKey: meeting.key, meetingTitle: meeting.title, meetingStart: meeting.start, meetingEnd: meeting.end, seenAt: now }));
  if (fresh.length === 0) return state;
  return prune({ ...state, queue: [...state.queue, ...fresh] }, now);
}

/** Drops queue items past a week (the oldest first past 60) and handled marks past 30 days. */
export function prune(state: FollowupsState, now: number): FollowupsState {
  const queue = state.queue.filter((q) => now - q.seenAt <= QUEUE_DAYS * DAY).slice(-MAX_QUEUE);
  const handled: FollowupsState['handled'] = {};
  for (const [id, h] of Object.entries(state.handled)) if (now - h.at <= HANDLED_DAYS * DAY) handled[id] = h;
  return { queue, handled };
}

/** Marks ids handled (added or dropped); they leave the queue. */
export function markHandled(state: FollowupsState, ids: readonly string[], how: HandledHow, now: number): FollowupsState {
  if (ids.length === 0) return state;
  const handled = { ...state.handled };
  for (const id of ids) handled[id] = { how, at: now };
  const gone = new Set(ids);
  return { queue: state.queue.filter((q) => !gone.has(q.id)), handled };
}

/** A title as the dedupe compares it: lower case, letters and digits only, single spaces. */
export function normTitle(t: string): string {
  return t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The queue items still waiting: not handled, and no open or recently done task has the same title. */
export function pending(state: FollowupsState, openTitles: readonly string[], recentTitles: readonly string[]): QueueItem[] {
  const taken = new Set([...openTitles, ...recentTitles].map(normTitle));
  return state.queue.filter((q) => !Object.hasOwn(state.handled, q.id) && !taken.has(normTitle(q.title)));
}

/** The pending items grouped by meeting, oldest meeting first. */
export function byMeeting(items: readonly QueueItem[]): { key: string; title: string; start: string; items: QueueItem[] }[] {
  const out: { key: string; title: string; start: string; items: QueueItem[] }[] = [];
  for (const q of items) {
    let g = out.find((x) => x.key === q.meetingKey);
    if (!g) {
      g = { key: q.meetingKey, title: q.meetingTitle, start: q.meetingStart, items: [] };
      out.push(g);
    }
    g.items.push(q);
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

/** Ticked first: yours, with a date. */
export function tickedFirst(q: Pick<Suggestion, 'mine' | 'due'>): boolean {
  return q.mine && q.due !== null;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The saved state, each entry checked again; anything unreadable is dropped. */
export function loadFollowups(store: Pick<Storage, 'getItem'> | null = storage(), now = Date.now()): FollowupsState {
  try {
    const raw = JSON.parse(store?.getItem(FOLLOWUPS_KEY) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return emptyState();
    const r = raw as Record<string, unknown>;
    const queue: QueueItem[] = [];
    for (const q of Array.isArray(r.queue) ? r.queue : []) {
      const s = cleanSuggestion(q);
      const o = q as Record<string, unknown>;
      const meetingKey = clip(o.meetingKey, 200);
      if (!s || !meetingKey || typeof o.seenAt !== 'number') continue;
      queue.push({
        ...s,
        meetingKey,
        meetingTitle: clip(o.meetingTitle, 120) ?? 'A call',
        meetingStart: typeof o.meetingStart === 'string' ? o.meetingStart : '',
        meetingEnd: typeof o.meetingEnd === 'string' ? o.meetingEnd : '',
        seenAt: o.seenAt,
      });
    }
    const handled: FollowupsState['handled'] = {};
    const h = r.handled && typeof r.handled === 'object' ? (r.handled as Record<string, unknown>) : {};
    for (const [id, v] of Object.entries(h)) {
      const e = v as Record<string, unknown> | null;
      if (ID_RE.test(id) && e && (e.how === 'added' || e.how === 'dropped') && typeof e.at === 'number') handled[id] = { how: e.how, at: e.at };
    }
    return prune({ queue, handled }, now);
  } catch {
    return emptyState();
  }
}

export function saveFollowups(state: FollowupsState, store: Pick<Storage, 'setItem'> | null = storage()): void {
  try {
    store?.setItem(FOLLOWUPS_KEY, JSON.stringify(state));
  } catch {
    /* a full or blocked store: the queue lasts until the page closes */
  }
}

/** Titles of tasks the wall added or ticked done in the last 14 days, for the dedupe. */
export function recentTitles(store: Pick<Storage, 'getItem'> | null = storage(), now = Date.now()): string[] {
  try {
    const raw = JSON.parse(store?.getItem(RECENT_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((e): e is { t: string; at: number } => !!e && typeof e.t === 'string' && typeof e.at === 'number' && now - e.at <= RECENT_DAYS * DAY).map((e) => e.t);
  } catch {
    return [];
  }
}

/** Notes a task the wall just added or ticked done (its normalised title only). */
export function noteRecentTask(title: string, store: Pick<Storage, 'getItem' | 'setItem'> | null = storage(), now = Date.now()): void {
  try {
    if (!store) return;
    const t = normTitle(title);
    if (t === '') return;
    let list: { t: string; at: number }[] = [];
    try {
      const raw = JSON.parse(store.getItem(RECENT_KEY) ?? '[]') as unknown;
      if (Array.isArray(raw)) list = raw.filter((e) => e && typeof e.t === 'string' && typeof e.at === 'number' && now - e.at <= RECENT_DAYS * DAY);
    } catch {
      /* start again */
    }
    list = [...list.filter((e) => e.t !== t), { t, at: now }].slice(-MAX_RECENT);
    store.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* blocked store */
  }
}
