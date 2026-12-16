import { create } from 'zustand';
import { defaultLabel, validId, type WatchRef } from './links';
import type { PlaylistPlace } from './playlistNow';
import { cleanText, MAX_LABEL } from './saved';

/**
 * What the wall's own player has played, newest first: the "Recently played" panel of the Watch card. Kept in
 * localStorage for 30 days, 200 entries at most. An entry holds only what the wall already knew when the item played
 * (its label, the channel and playlist place the player reported, a picture address when a search had one); nothing is
 * ever fetched for it.
 */
export type HistoryKind = 'video' | 'live' | 'playlist';

export interface HistoryEntry {
  kind: HistoryKind;
  id: string;
  label: string;
  channel?: string;
  /** A picture address a search result already carried; the panel falls back to YouTube's own address for the id. */
  thumb?: string;
  /** Milliseconds since 1970 when it began playing. */
  playedAt: number;
  /** Whole seconds into a video (for a playlist, into its `video`) when last seen playing; absent means from the top. */
  at?: number;
  /** Length in whole seconds, when the player said (never for a live stream). */
  duration?: number;
  /** Played to within 10 seconds of the end. */
  done?: true;
  /** A playlist: which video is on (1 based) and how many there are. */
  index?: number;
  count?: number;
  /** A playlist: the id of the video that was on, and whether shuffle was. Entries from before these were kept have neither. */
  video?: string;
  shuffle?: true;
}

export const HISTORY_KEY = 'wall2-play-history';
export const HISTORY_MAX = 200;
export const HISTORY_DAYS = 30;
export const HISTORY_MS = HISTORY_DAYS * 86_400_000;
/** Within this many seconds of the end counts as watched. */
export const DONE_GUARD_S = 10;
/** Under this many seconds in, a play is started from the top, not resumed. */
export const RESUME_MIN_S = 5;
/** A history title keeps more than a list label does (a video title is often longer than 60 characters). */
export const HISTORY_LABEL = 100;
const MAX_AT = 86_400;
const MAX_COUNT = 5000;

const keyOf = (e: { kind: string; id: string }) => `${e.kind}:${e.id}`;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const wholeSeconds = (v: unknown, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? Math.floor(v) : undefined);

/** One stored entry, checked whole; null when it is not a known kind with an id of that kind's shape. */
function readEntry(v: unknown): HistoryEntry | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const kind = o.kind;
  if (kind !== 'video' && kind !== 'live' && kind !== 'playlist') return null;
  if (!validId(kind, o.id)) return null;
  const playedAt = o.playedAt;
  if (typeof playedAt !== 'number' || !Number.isFinite(playedAt) || playedAt <= 0) return null;
  const label = cleanText(o.label, HISTORY_LABEL);
  if (!label) return null;
  const out: HistoryEntry = { kind, id: o.id as string, label, playedAt };
  const channel = cleanText(o.channel, MAX_LABEL);
  if (channel) out.channel = channel;
  if (typeof o.thumb === 'string' && /^https:\/\/[^\s]{1,300}$/.test(o.thumb)) out.thumb = o.thumb;
  const at = wholeSeconds(o.at, MAX_AT);
  if (at && kind === 'video') out.at = at;
  const duration = wholeSeconds(o.duration, MAX_AT);
  if (duration && kind === 'video') out.duration = duration;
  if (o.done === true && kind === 'video') out.done = true;
  const count = wholeSeconds(o.count, MAX_COUNT);
  const index = wholeSeconds(o.index, MAX_COUNT);
  if (kind === 'playlist' && count && index && index <= count) {
    out.count = count;
    out.index = index;
  }
  if (kind === 'playlist' && validId('video', o.video)) {
    out.video = o.video as string;
    if (at) out.at = at;
    if (o.shuffle === true) out.shuffle = true;
  }
  return out;
}

/** Where a playlist is taken up again, or null to start it from the top (no video known, or its first one barely begun). */
export function placeOf(e: HistoryEntry | null | undefined): PlaylistPlace | null {
  if (!e || e.kind !== 'playlist' || !e.video) return null;
  const at = e.at ?? 0;
  if (e.index === 1 && at <= RESUME_MIN_S && !e.shuffle) return null;
  return { video: e.video, at, shuffle: !!e.shuffle };
}

/** Newest first, one entry per item, nothing older than 30 days, at most 200. */
export function tidy(items: readonly HistoryEntry[], now: number): HistoryEntry[] {
  const seen = new Set<string>();
  return [...items]
    .sort((a, b) => b.playedAt - a.playedAt)
    .filter((e) => {
      if (now - e.playedAt > HISTORY_MS || e.playedAt > now + 86_400_000) return false;
      const k = keyOf(e);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, HISTORY_MAX);
}

/** What storage held, checked entry by entry; corrupt text or a wrong shape gives an empty history. */
export function readHistory(raw: string | null | undefined, now: number = Date.now()): HistoryEntry[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return tidy(v.map(readEntry).filter((e): e is HistoryEntry => !!e), now);
  } catch {
    return [];
  }
}

function load(): HistoryEntry[] {
  try {
    return readHistory(storage()?.getItem(HISTORY_KEY));
  } catch {
    return [];
  }
}

function write(items: readonly HistoryEntry[]): void {
  try {
    storage()?.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    /* the history stays for this session */
  }
}

export const useHistory = create<{ items: HistoryEntry[] }>(() => ({ items: load() }));

function commit(items: HistoryEntry[]): void {
  write(items);
  useHistory.setState({ items });
}

export interface HistoryStart {
  ref: WatchRef;
  label: string;
  channel?: string | null;
  thumb?: string | null;
  /** A resume's start position. */
  startAt?: number | null;
  /** A playlist's resume: the place it was asked to start at. */
  place?: PlaylistPlace | null;
}

/** An item began playing: it goes to the top (an older entry of the same item goes), from where it was asked to start. */
export function recordStart(start: HistoryStart, now: number = Date.now()): void {
  const { ref } = start;
  if (ref.kind !== 'video' && ref.kind !== 'live' && ref.kind !== 'playlist') return;
  if (!validId(ref.kind, ref.id)) return;
  const prev = useHistory.getState().items.find((e) => e.kind === ref.kind && e.id === ref.id);
  // The player path cuts a label to the list's 60 characters: a start that is only the cut head of the known title keeps the whole one.
  const given = cleanText(start.label, HISTORY_LABEL);
  const label = prev && given && prev.label.length > given.length && prev.label.startsWith(given) && given.length <= MAX_LABEL ? prev.label : given || prev?.label || ref.id;
  const entry: HistoryEntry = { kind: ref.kind, id: ref.id, label, playedAt: now };
  const channel = cleanText(start.channel, MAX_LABEL) || prev?.channel;
  if (channel) entry.channel = channel;
  const thumb = start.thumb && /^https:\/\//.test(start.thumb) ? start.thumb : prev?.thumb;
  if (thumb) entry.thumb = thumb;
  const at = ref.kind === 'video' ? wholeSeconds(start.startAt, MAX_AT) : undefined;
  if (at) entry.at = at;
  if (prev?.duration && ref.kind === 'video') entry.duration = prev.duration;
  // A resumed playlist keeps its place from the first moment, so one that is stopped before it plays (a call) loses nothing.
  if (ref.kind === 'playlist' && start.place && validId('video', start.place.video)) {
    entry.video = start.place.video;
    const into = wholeSeconds(start.place.at, MAX_AT);
    if (into) entry.at = into;
    if (start.place.shuffle) entry.shuffle = true;
    if (prev?.index && prev.count) {
      entry.index = prev.index;
      entry.count = prev.count;
    }
  }
  commit(tidy([entry, ...useHistory.getState().items.filter((e) => !(e.kind === ref.kind && e.id === ref.id))], now));
}

export interface HistoryNote {
  title?: string | null;
  channel?: string | null;
  /** Seconds played, and the length (0 for a live stream). */
  time?: number | null;
  duration?: number | null;
  /** The playlist's place, 0 based, and its length. */
  index?: number;
  count?: number;
  /** The playlist's video now on and the seconds into it (null: just begun), and its shuffle (null: not known). */
  place?: { video: string; at: number | null } | null;
  shuffle?: boolean | null;
  ended?: boolean;
}

/** What the player reported about the item now on: its channel, its place in a playlist and, for a video, where it got to (watched at 10 s from the end). */
export function noteHistory(ref: WatchRef, note: HistoryNote): void {
  const items = useHistory.getState().items;
  const i = items.findIndex((e) => e.kind === ref.kind && e.id === ref.id);
  if (i < 0) return;
  const cur = items[i]!;
  const next: HistoryEntry = { ...cur };
  const channel = cleanText(note.channel, MAX_LABEL);
  if (channel) next.channel = channel;
  // An item that started with its kind's default name takes the player's title for it.
  const title = cleanText(note.title, HISTORY_LABEL);
  if (title && cur.kind !== 'playlist' && cur.label === defaultLabel(ref)) next.label = title;
  if (cur.kind === 'playlist' && note.count && note.count > 0) {
    const count = wholeSeconds(note.count, MAX_COUNT);
    const index = wholeSeconds((note.index ?? 0) + 1, MAX_COUNT);
    if (count && index && index <= count) {
      next.count = count;
      next.index = index;
    }
  }
  if (cur.kind === 'playlist') {
    if (note.ended) {
      // Played to its end: the next play is an ordinary one, from the top.
      delete next.video;
      delete next.at;
      delete next.shuffle;
    } else if (note.place && validId('video', note.place.video)) {
      next.video = note.place.video;
      const into = wholeSeconds(note.place.at, MAX_AT);
      if (into) next.at = into;
      else delete next.at;
      if (note.shuffle === true) next.shuffle = true;
      else if (note.shuffle === false) delete next.shuffle;
    }
  }
  if (cur.kind === 'video') {
    const duration = wholeSeconds(note.duration, MAX_AT);
    if (duration) next.duration = duration;
    const time = note.time ?? null;
    // A short video needs its first half played to count: the guard is 10 s, or half the length when that is less.
    if (note.ended || (duration && time !== null && time > 0 && duration - time < Math.min(DONE_GUARD_S, duration / 2))) {
      next.done = true;
      delete next.at;
    } else if (time !== null && Number.isFinite(time)) {
      const at = wholeSeconds(time, MAX_AT);
      if (at) next.at = at;
      else delete next.at;
      delete next.done;
    }
  }
  if (JSON.stringify(next) === JSON.stringify(cur)) return;
  const out = items.slice();
  out[i] = next;
  commit(out);
}

/** The player refused the item: it is not offered again. */
export function dropHistory(ref: WatchRef): void {
  const items = useHistory.getState().items;
  const out = items.filter((e) => !(e.kind === ref.kind && e.id === ref.id));
  if (out.length !== items.length) commit(out);
}

/** Take expired entries out (the panel does it each time it opens). */
export function pruneHistory(now: number = Date.now()): void {
  const items = useHistory.getState().items;
  const out = tidy(items, now);
  if (out.length !== items.length) commit(out);
}

/** Tests: set the history (or empty it) without writing. */
export function resetHistory(items: HistoryEntry[] = []): void {
  useHistory.setState({ items });
}
