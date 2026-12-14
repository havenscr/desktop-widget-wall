import { create } from 'zustand';
import { PAGE_TOKEN, youtube, type YtVideo } from '../../music/youtube';
import { nextRepeat, type RepeatMode } from '../PlayModeButtons';
import { beforeVideo } from '../oneSource';
import { playerLink } from '../watch/playerLink';
import { useWatchStore, type WatchState } from '../watch/store';
import { usePins } from '../watch/pins';
import { MAX_PAGES } from './model';
import { afterPlay } from './forYouStore';
import { loadList, onLibraryReset, useYtLibrary } from './store';

/**
 * The wall's music queue: the list a YouTube library pick came from, in memory only (never kept across a
 * restart), wrapping only with repeat the whole list on. It plays through the Watch store's one player (`playMusic`): each entry is the
 * item in the one frame, so exactly one of a Watch video and the wall's music plays.
 *
 * - `entries` are the rows of the list that play outside YouTube, in order (or shuffled once); `at` is the row's
 *   place in its list. `pos` is the entry now on. `from` names the list, so a row of that list can be marked.
 * - The queue is ACTIVE only while the Watch store holds a music item whose id is the entry at `pos`. A Watch
 *   play or a pin (`source` 'watch') or a stop makes it inactive at once; the entries stay for "Play again".
 * - It grows only through the library store: when within `NEAR_END` entries of its end, or for a while after
 *   Play, Shuffle or a row click (up to `AHEAD_ROWS`), it takes the rows the store has read since and asks the
 *   store for its next page (`loadList`). It never reads with a page token of its own, and it ends where its
 *   rows end once the list has left the store.
 * - Loads are at least `LOAD_GAP_MS` apart: a request inside that time waits for the rest of it and the last
 *   request wins. A video that ends advances once. An error from the player skips the entry (100, 101 and 150
 *   also grey its row for the session); five in a row stop the queue.
 * - Shuffle and repeat (session only; a row click, Play and Shuffle start with repeat off, Shuffle with shuffle on):
 *   shuffle mixes the entries of the list now on that come after the one playing, and off puts that list back in its
 *   order with the one playing kept. Repeat the whole list wraps to the first entry at the end, once nothing is left to
 *   read; repeat this one plays the entry again at its end and never moves on.
 */

export interface QueueEntry {
  id: string;
  title: string;
  channel: string;
  seconds: number;
  thumb: string | null;
  /** The row's place in its list (0 based). */
  at: number;
  /** The queued list it belongs to (`Segment.key`); absent for the list Play, Shuffle or a row click started. */
  seg?: number;
}

/**
 * A list in the queue. The entries stay one flat array; each entry names its list by `seg` (none for the list a play
 * started, key 0). The list holding `pos` is the current one (`seg` of the state); lists before it are history and lists
 * after it are queued. `next`, `pages` and `readTo` let a queued list read its own next page once it plays and is no
 * longer open in the library.
 */
export interface Segment {
  key: number;
  from: QueueFrom;
  title: string;
  thumb: string | null;
  count: number | null;
  shuffled: boolean;
  readTo: number;
  next: string | null;
  pages: number;
}

export type QueueFrom = { list: 'songs'; playlistId: string } | { list: 'liked' } | { list: 'found'; query: string } | { list: 'played' } | { list: 'mood'; mood: string };

export type FailedWhy = 'embed' | 'removed';

interface QueueState {
  entries: QueueEntry[];
  pos: number;
  from: QueueFrom | null;
  shuffled: boolean;
  /** Entries in a row the player refused; five stop the queue. */
  errorsInRow: number;
  /** One quiet line (a skip, or the stop after five), or null. */
  note: string | null;
  /** Videos that failed this session, by id: shown greyed with the library's own words. At most `MAX_FAILED`. */
  failed: ReadonlyMap<string, FailedWhy>;
  /** How many rows of the list the queue has taken (the next to take is this one). */
  readTo: number;
  /** The queued lists (and the ones that played before), by key; key 0 is the list a play started and is never listed here. */
  segments: Segment[];
  /** The key of the list now on (0: the list a play started). */
  seg: number;
  /** Repeat: off, the whole queue, or the entry now on (session only). */
  repeat: RepeatMode;
}

const fresh = (): QueueState => ({ entries: [], pos: 0, from: null, shuffled: false, errorsInRow: 0, note: null, failed: new Map(), readTo: 0, segments: [], seg: 0, repeat: 'off' });

/** The list an entry belongs to. */
export const segOf = (e: Pick<QueueEntry, 'seg'> | undefined): number => e?.seg ?? 0;
/** At most this many lists wait in Up next. */
export const MAX_QUEUED = 10;
export const FULL_QUEUE_LINE = 'Up next is full';

export const useYtQueue = create<QueueState>(() => fresh());

/** The least time between two loads of a video. */
export const LOAD_GAP_MS = 1000;
/** Within this many entries of its end, the queue takes more rows. */
export const NEAR_END = 10;
/** Right after Play, Shuffle or a row click, the queue reads ahead up to this many rows. */
export const AHEAD_ROWS = 200;
export const MAX_FAILED = 500;
/** A line stays this long (or until the next play). */
export const NOTE_MS = 8000;
export const ERRORS_STOP = 5;
/** A video counts as played once its reported time passes this many seconds. */
export const PLAYED_S = 2;

export const FIVE_LINE = 'Stopped after five videos in a row would not play.';
export const AUTOPLAY_LINE = 'YouTube did not start the sound.';

const ID = /^[A-Za-z0-9_-]{11}$/;

/** True for an id with a video id's exact shape: the queue's own test of whether a row can be a control. */
export const validVideoId = (id: unknown): boolean => typeof id === 'string' && ID.test(id);

/** The line when the entry that would not play was the last one. */
export function lastLine(title: string, why: FailedWhy | null): string {
  const t = title || 'This video';
  if (why === 'embed') return `${t} would not play: it plays only on YouTube. That was the last one.`;
  if (why === 'removed') return `${t} would not play: it is no longer on YouTube. That was the last one.`;
  return `${t} would not play. That was the last one.`;
}

export function skipLine(title: string, why: FailedWhy | null): string {
  const t = title || 'this video';
  if (why === 'embed') return `Skipped ${t}: it plays only on YouTube.`;
  if (why === 'removed') return `Skipped ${t}: it is no longer on YouTube.`;
  return `Skipped ${t}: YouTube would not play it here.`;
}

/** Whether the queue is the player's: a music item in the frame that is the entry at `pos`. */
export function queueActive(w: Pick<WatchState, 'source' | 'playing'>, q: Pick<QueueState, 'entries' | 'pos'>): boolean {
  return w.source === 'music' && !!w.playing && q.entries[q.pos]?.id === w.playing.id;
}

export function isActive(): boolean {
  return queueActive(useWatchStore.getState(), useYtQueue.getState());
}

/** True while the queue is the wall's player (a hook). */
export function useQueueActive(): boolean {
  const entry = useYtQueue((s) => s.entries[s.pos]?.id ?? null);
  const playing = useWatchStore((s) => (s.source === 'music' ? (s.playing?.id ?? null) : null));
  return entry !== null && entry === playing;
}

export function sameList(a: QueueFrom | null, b: QueueFrom | null): boolean {
  if (!a || !b || a.list !== b.list) return false;
  if (a.list === 'songs' && b.list === 'songs') return a.playlistId === b.playlistId;
  if (a.list === 'found' && b.list === 'found') return a.query === b.query;
  if (a.list === 'mood' && b.list === 'mood') return a.mood === b.mood;
  return true;
}

/** Why a failed video is greyed: the library's own words for the row. */
export function failedWords(why: FailedWhy): string {
  return why === 'embed' ? 'Only on YouTube' : 'Removed';
}

export function toEntry(v: YtVideo, at: number): QueueEntry {
  return { id: v.id, title: v.title, channel: v.channel, seconds: v.seconds, thumb: v.thumb, at };
}

/** True for a row the queue may take: it plays outside YouTube, its id has a video id's exact shape and it has not failed. */
export function queueable(v: YtVideo, failed: ReadonlyMap<string, FailedWhy> = useYtQueue.getState().failed): boolean {
  return v.playable === 'yes' && ID.test(v.id) && !failed.has(v.id);
}

function shuffle<T>(items: T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// Section: The one note, the one load timer.

let noteTimer: ReturnType<typeof setTimeout> | undefined;

/** Show one quiet line (it goes after `NOTE_MS` or at the next play); null clears it. */
export function setNote(line: string | null): void {
  clearTimeout(noteTimer);
  noteTimer = undefined;
  useYtQueue.setState({ note: line });
  if (line) {
    noteTimer = setTimeout(() => {
      noteTimer = undefined;
      useYtQueue.setState({ note: null });
    }, NOTE_MS);
  }
}

let lastLoadAt = -Infinity;
let pending: { pos: number; keepNote: boolean } | null = null;
let loadTimer: ReturnType<typeof setTimeout> | undefined;
/** The entry (position and id) whose end or error has been acted on, so a second report of it does nothing. */
let advancedFor: string | null = null;
/**
 * The end (position and id) of the last entry read, with repeat the whole list on, while the list still reads another page:
 * the queue goes on when that page arrives, or wraps once the read ends with nothing that plays (`retryEnd`).
 */
let endWaiting: string | null = null;
let endTimer: ReturnType<typeof setTimeout> | undefined;
/** How long a deferred end waits for a page before it wraps to what is loaded (a read that never answers included). */
export const END_WAIT_MS = 15_000;

function clearEnd(): void {
  endWaiting = null;
  clearTimeout(endTimer);
  endTimer = undefined;
}
let errorFor: string | null = null;
/** Set by Play, Shuffle and a row click until the list has been read `AHEAD_ROWS` rows past the pick, or has no more. */
let ahead = false;
/**
 * Reading ahead and growing near the end are bounded by rows READ, not by entries accepted: the list is never read past
 * this place (a row count in the list). A pick sets it to the picked row plus `AHEAD_ROWS`; each entry that plays moves it
 * on to its own place (or, for a shuffled queue near its end, to the rows read) plus `AHEAD_ROWS`. A list of mostly
 * private, removed or blocked rows therefore stops at 200 rows past the place, however few of them could play.
 */
let readCeiling = AHEAD_ROWS;

const keyOf = (pos: number, id: string) => `${pos}:${id}`;

function cancelPending(): void {
  clearTimeout(loadTimer);
  loadTimer = undefined;
  pending = null;
}

export function markFailed(id: string, why: FailedWhy): void {
  const failed = new Map(useYtQueue.getState().failed);
  failed.delete(id);
  failed.set(id, why);
  while (failed.size > MAX_FAILED) failed.delete(failed.keys().next().value as string);
  useYtQueue.setState({ failed });
}

/** The first entry at or after `from` that has not failed, or null. */
function nextPlayable(from: number): number | null {
  const { entries, failed } = useYtQueue.getState();
  for (let i = Math.max(0, from); i < entries.length; i += 1) if (!failed.has(entries[i]!.id)) return i;
  return null;
}

function prevPlayable(from: number): number | null {
  const { entries, failed } = useYtQueue.getState();
  for (let i = Math.min(from, entries.length - 1); i >= 0; i -= 1) if (!failed.has(entries[i]!.id)) return i;
  return null;
}

/** Put the entry at `pos` in the frame now (the spacing is `request`'s business). */
function load(pos: number, keepNote = false): void {
  const e = useYtQueue.getState().entries[pos];
  if (!e) return;
  clearTimeout(loadTimer);
  loadTimer = undefined;
  pending = null;
  lastLoadAt = Date.now();
  advancedFor = null;
  clearEnd();
  errorFor = null;
  const crossed = segOf(e) !== useYtQueue.getState().seg ? skippedLists(pos) : null;
  if (crossed) crossTo(segOf(e), e.at);
  const q0 = useYtQueue.getState();
  readCeiling = Math.max(readCeiling, (q0.shuffled ? (segEnd(q0, q0.seg) + 1 - pos <= NEAR_END ? q0.readTo : 0) : e.at) + AHEAD_ROWS);
  // `pos` first, so the queue is already the player's when the Watch store announces the new item.
  useYtQueue.setState({ pos });
  // A skip keeps the line that says why; a play the owner asked for clears it.
  if (!keepNote) setNote(null);
  if (crossed?.length) setNote(`Skipped ${crossed[0]!.title}: nothing in it plays here.`);
  // The id is checked again right here (`playMusic` refuses anything that is not a video id).
  if (!ID.test(e.id) || !useWatchStore.getState().playMusic(e.id, e.title)) {
    // Marked first, so repeat the whole list (`wrapTo`) never wraps back into the refused entry.
    markFailed(e.id, 'removed');
    const n = nextPlayable(pos + 1) ?? wrapTo();
    if (n !== null) load(n, keepNote);
    return;
  }
  // Only a video the wall itself started goes in the play record (ids and times; a failure is not the pick's business).
  // This runs on every load, an automatic advance and a retried autoplay included. Once it is written, a loaded For you
  // shelf reads the record again when it is showing (else on its next show), so "Played on the wall" shows the video just played.
  void youtube
    .notePlay(e.id)
    .then(afterPlay)
    .catch(() => undefined);
  maybeGrow();
}

/** Ask for the entry at `pos`: at once when a second has passed since the last load, else after the rest of it (the last request wins). */
function request(pos: number, keepNote = false): void {
  const wait = lastLoadAt + LOAD_GAP_MS - Date.now();
  if (wait <= 0 && pending === null) {
    load(pos, keepNote);
    return;
  }
  pending = { pos, keepNote };
  if (loadTimer === undefined) {
    loadTimer = setTimeout(() => {
      loadTimer = undefined;
      const p = pending;
      pending = null;
      if (p) load(p.pos, p.keepNote);
    }, Math.max(0, wait));
  }
}

// Section: Starting a queue.

function start(entries: QueueEntry[], pos: number, from: QueueFrom, rows: number, shuffled: boolean, place: number): void {
  if (entries.length === 0 || !entries[pos]) return;
  ahead = true;
  readCeiling = place + AHEAD_ROWS;
  // A play the owner asked for is heard, and starts the count of videos that would not play again.
  useWatchStore.getState().setMuted(false);
  // The new list replaces only the list now on (and what played before it): the lists queued after it stay, except a
  // queued copy of the list now starting.
  // The first list keeps its paging facts like a queued one, so it reads on by itself once the library shows another list.
  const l = listOf(from);
  const own = l && from.list === 'songs' && l.items.length === rows ? { next: l.next && PAGE_TOKEN.test(l.next) ? l.next : null, pages: l.pages } : { next: null, pages: 0 };
  firstList = { from, shuffled, readTo: rows, ...own };
  // An own read in flight belongs to the queue being replaced.
  ownEpoch += 1;
  ownReading = false;
  clearEnd();
  const kept = queuedAfter(useYtQueue.getState()).filter((sg) => !sameList(sg.from, from));
  const keys = new Set(kept.map((sg) => sg.key));
  const tail = keys.size ? useYtQueue.getState().entries.filter((x) => keys.has(segOf(x))) : [];
  useYtQueue.setState({ entries: tail.length ? [...entries, ...tail] : entries, pos, note: null, from, shuffled, errorsInRow: 0, readTo: rows, segments: kept, seg: 0, repeat: 'off' });
  request(pos);
}

/**
 * A pick the owner made while a wall video already plays: Spotify is asked now, since the frame keeps its video and the
 * store's own ask (for a start or a resume) never fires. Auto-advance never calls this.
 */
function askSpotifyForPick(): void {
  const w = useWatchStore.getState();
  if (w.playing && !w.paused) beforeVideo();
}

/** A row click: the list's playable rows in order, starting at that row (`index` is the row's place in `rows`). */
export function playFrom(rows: readonly YtVideo[], index: number, from: QueueFrom): void {
  const failed = useYtQueue.getState().failed;
  const entries: QueueEntry[] = [];
  let pos = -1;
  rows.forEach((v, i) => {
    if (!queueable(v, failed)) return;
    if (i === index) pos = entries.length;
    entries.push(toEntry(v, i));
  });
  if (pos < 0) return;
  askSpotifyForPick();
  start(entries, pos, from, rows.length, false, index);
}

/** Play: from the first playable row. Shuffle: every playable row once, in a random order. */
export function playAll(rows: readonly YtVideo[], doShuffle: boolean, from: QueueFrom): void {
  const failed = useYtQueue.getState().failed;
  let entries = rows.flatMap((v, i) => (queueable(v, failed) ? [toEntry(v, i)] : []));
  if (doShuffle) entries = shuffle(entries);
  askSpotifyForPick();
  start(entries, 0, from, rows.length, doShuffle, 0);
}

/** Every play the owner asks for starts the count of videos in a row that would not play again. */
function owner(): void {
  if (useYtQueue.getState().errorsInRow > 0) useYtQueue.setState({ errorsInRow: 0 });
}

export function next(): void {
  owner();
  const base = pending?.pos ?? useYtQueue.getState().pos;
  const n = nextPlayable(base + 1) ?? wrapTo();
  if (n !== null) request(n);
}

/** Back: the start of this entry when more than 3 seconds in (or at the first), else the entry before. */
export function previous(): void {
  owner();
  const q = useYtQueue.getState();
  const base = pending?.pos ?? q.pos;
  const time = useWatchStore.getState().report.time ?? 0;
  const before = pending || time <= 3 ? prevPlayable(base - 1) : null;
  request(before ?? base);
}

/** Up next: play the entry at this place in the queue. */
export function jump(index: number): void {
  owner();
  const q = useYtQueue.getState();
  const e = q.entries[index];
  if (e && !q.failed.has(e.id)) {
    askSpotifyForPick();
    request(index);
  }
}

/** "Play again": the entry at `pos`, from the start, from the owner's click. */
export function playAgain(): void {
  const q = useYtQueue.getState();
  if (!q.entries[q.pos]) return;
  owner();
  // A play the owner asked for is heard, even after a Watch video was muted.
  useWatchStore.getState().setMuted(false);
  askSpotifyForPick();
  request(q.pos);
}

/** The queue stops being anyone's: gone, with its note and timers (tests, and a sign-out). */
export function resetQueue(): void {
  cancelPending();
  clearTimeout(noteTimer);
  noteTimer = undefined;
  lastLoadAt = -Infinity;
  advancedFor = null;
  clearEnd();
  errorFor = null;
  ahead = false;
  readCeiling = AHEAD_ROWS;
  ownEpoch += 1;
  ownReading = false;
  firstList = null;
  useYtQueue.setState(fresh());
}

// Section: Shuffle and repeat.

/**
 * With repeat the whole list on, the place the queue goes after its last entry: the first entry that plays. Null while
 * repeat is not on, or while the list now on can still read another page (the queue reads on as before, and wraps only
 * once the list is fully read). With repeat the whole list on, `canReadOn` counts a list's own unread page even when
 * nothing is queued after it, so an unread page is never taken for the end; only the read ceiling, `MAX_PAGES`, a
 * problem or a list with no reader of its own (a search) ends it early, as each ends the queue without repeat.
 */
function wrapTo(): number | null {
  const q = useYtQueue.getState();
  if (q.repeat !== 'all' || canReadOn(q)) return null;
  return nextPlayable(0);
}

/** The list now on, as places in `entries`: its first and last entry. */
function currentList(q: Pick<QueueState, 'entries' | 'seg'>): { first: number; last: number } {
  return { first: Math.max(0, segStart(q, q.seg)), last: segEnd(q, q.seg) };
}

/** The entry now on and the one waiting to load stay what they were when the entries move (by the entry itself). */
function reorder(entries: QueueEntry[], patch: Partial<QueueState>): void {
  const q = useYtQueue.getState();
  const cur = q.entries[q.pos];
  const wait = pending ? q.entries[pending.pos] : undefined;
  const pos = cur ? Math.max(0, entries.indexOf(cur)) : q.pos;
  if (pending && wait) pending = { ...pending, pos: Math.max(0, entries.indexOf(wait)) };
  // The end or error already acted on stays acted on at the entry's new place.
  if (cur) {
    if (advancedFor === keyOf(q.pos, cur.id)) advancedFor = keyOf(pos, cur.id);
    if (errorFor === keyOf(q.pos, cur.id)) errorFor = keyOf(pos, cur.id);
  }
  useYtQueue.setState({ ...patch, entries, pos });
}

/**
 * Shuffle on: the entries of the list now on after the one playing are mixed (the one playing stays). Off: that list is put
 * back in its order (by each row's place in the list), the one playing kept, so what follows it is the list's next row.
 * Rows read later go in shuffled while it is on. The lists queued after it are left as they are.
 */
export function setQueueShuffle(on: boolean): void {
  const q = useYtQueue.getState();
  if (!q.entries[q.pos] || on === q.shuffled) return;
  const { first, last } = currentList(q);
  const mine = q.entries.slice(first, last + 1);
  let mixed: QueueEntry[];
  if (on) {
    const keep = q.pos - first + 1;
    mixed = [...mine.slice(0, keep), ...shuffle(mine.slice(keep))];
  } else mixed = mine.slice().sort((a, b) => a.at - b.at);
  reorder([...q.entries.slice(0, first), ...mixed, ...q.entries.slice(last + 1)], { shuffled: on });
  savePaging(q.seg, { shuffled: on });
}

/** Repeat: off, the whole queue, or the entry now on (session only). */
export function setQueueRepeat(mode: RepeatMode): void {
  if (useYtQueue.getState().repeat !== mode) useYtQueue.setState({ repeat: mode });
}

/**
 * The repeat the queue acts on: a queue of one entry cannot repeat the whole list, so a stored 'all' acts (and shows) as
 * 'one' while it holds one entry, and as 'all' again once more rows arrive (as the Watch row's play modes do for a
 * one-video playlist). The store keeps the choice.
 */
function repeatOf(q: Pick<QueueState, 'entries' | 'repeat'>): RepeatMode {
  return q.repeat === 'all' && q.entries.length <= 1 ? 'one' : q.repeat;
}

/** What the queue's shuffle and repeat buttons show: shuffle only while the list now on holds more than one entry. */
export function queueModes(q: Pick<QueueState, 'entries' | 'seg' | 'shuffled' | 'repeat'>): { shuffle: boolean | null; repeat: RepeatMode; list: boolean } {
  const { first, last } = currentList(q);
  const list = q.entries.length > 1;
  return { shuffle: last - first >= 1 ? q.shuffled : null, repeat: repeatOf(q), list };
}

/** The queue's buttons as a hook (field by field). */
export function useQueueModes(): ReturnType<typeof queueModes> {
  const entries = useYtQueue((s) => s.entries);
  const seg = useYtQueue((s) => s.seg);
  const shuffled = useYtQueue((s) => s.shuffled);
  const repeat = useYtQueue((s) => s.repeat);
  return queueModes({ entries, seg, shuffled, repeat });
}

/** Repeat pressed: the next state of the cycle (off, the whole list, this one, off; for one entry off and this one). */
export function cycleQueueRepeat(): void {
  const m = queueModes(useYtQueue.getState());
  setQueueRepeat(nextRepeat(m.repeat, m.list));
}

/** True while the wall's player should play the queue's entry again when it ends (repeat this one, the queue the player's). */
export function queueReplaysAtEnd(): boolean {
  return isActive() && repeatOf(useYtQueue.getState()) === 'one';
}

// Section: Growing, only through the library store.

function listOf(from: QueueFrom): { items: YtVideo[]; next: string | null; loading: boolean; problem: unknown; pages: number; key: 'songs' | 'liked' | null } | null {
  const lib = useYtLibrary.getState();
  if (from.list === 'songs') return lib.opened?.id === from.playlistId ? { ...lib.songs, key: 'songs' } : null;
  if (from.list === 'liked') return { ...lib.liked, key: 'liked' };
  // The For you shelves are fixed lists: the queue ends where its rows end.
  if (from.list === 'played' || from.list === 'mood') return null;
  return lib.found && lib.query === from.query ? { ...lib.found, key: null } : null;
}

/** Take the rows the library store has read since: newer by place, none twice; a shuffled queue takes them shuffled, after its own. */
function absorb(): void {
  const q = useYtQueue.getState();
  if (!q.from) return;
  const l = listOf(q.from);
  if (!l || l.items.length <= q.readTo) return;
  // None twice within the list now on (a queued list may hold the same song).
  const have = new Set(q.entries.flatMap((e) => (segOf(e) === q.seg ? [e.id] : [])));
  const tag = q.seg ? { seg: q.seg } : {};
  let more = l.items.flatMap((v, i) => (i >= q.readTo && queueable(v, q.failed) && !have.has(v.id) ? [{ ...toEntry(v, i), ...tag }] : []));
  if (q.shuffled) more = shuffle(more);
  if (more.length) spliceRows(segEnd(q, q.seg), more, { readTo: l.items.length });
  else useYtQueue.setState({ readTo: l.items.length });
  // The list's own facts follow every growth the library made, so its own reader goes on from the library's last page.
  const token = l.next && PAGE_TOKEN.test(l.next) ? l.next : null;
  savePaging(q.seg, q.from.list === 'songs' ? { readTo: l.items.length, next: token, pages: l.pages } : { readTo: l.items.length });
}

function maybeGrow(): void {
  if (!isActive()) return;
  absorb();
  retryEnd();
  const q = useYtQueue.getState();
  if (!q.from) return;
  const near = segEnd(q, q.seg) + 1 - q.pos <= NEAR_END;
  // Never more than `readCeiling` rows of the list, whatever share of them could play.
  if (q.readTo >= readCeiling) {
    ahead = false;
    return;
  }
  if (!near && !ahead) return;
  if (!canReadOn(q)) {
    ahead = false;
    return;
  }
  const l = listOf(q.from);
  // A playlist no longer open in the library reads its own page (`ownRead`); an open one is read only through the store's own
  // `loadList`: it holds the token it was handed and refuses any other.
  if (!l) void ownRead(q.seg);
  else if (l.key && !l.loading) void loadList(l.key, true);
}

/**
 * Whether the list now on can still read another page by itself: the one test `maybeGrow` reads by and `listIsOn` asks, so
 * the two cannot drift. A token held is not enough: reading stops at the ceiling, at `MAX_PAGES`, on a problem, and for a list
 * a play started with nothing queued after it (it ends where its rows end), unless repeat the whole list is on: then that
 * list reads on too, so its wrap comes only at its real end. A hidden page only pauses `ownRead` (never for an end waiting
 * on it), so it still counts.
 */
function canReadOn(q: Pick<QueueState, 'from' | 'seg' | 'readTo' | 'segments' | 'entries' | 'pos'> & Partial<Pick<QueueState, 'repeat'>>): boolean {
  if (!q.from || q.readTo >= readCeiling) return false;
  const l = listOf(q.from);
  if (!l) {
    // A queued list once it plays, and the list a play started while a list waits after it (ending it early would skip into that
    // list). A list a play started with nothing queued after it ends where its rows end, as before lists could be queued.
    const own = pagingOf(q.seg);
    // With repeat the whole list on, the list a play started reads on too: its end wraps, so it must be its real end.
    const reads = q.seg !== 0 || queuedAfter(q).length > 0 || q.repeat === 'all';
    return !!(reads && own && own.next && own.from?.list === 'songs' && own.pages < MAX_PAGES);
  }
  return !!(l.key && l.next && !l.problem && l.pages < MAX_PAGES);
}

useYtLibrary.subscribe((s, p) => {
  if (s.songs !== p.songs || s.liked !== p.liked || s.found !== p.found) maybeGrow();
});

onLibraryReset(() => {
  // A sign-out: an own read in flight is dropped.
  ownEpoch += 1;
  ownReading = false;
  useYtQueue.setState({ failed: new Map() });
});

// Section: Several lists in a row (Queue in a list view, Up next).

/** The last index of a list's entries, or -1. */
export function segEnd(q: Pick<QueueState, 'entries'>, key: number): number {
  for (let i = q.entries.length - 1; i >= 0; i -= 1) if (segOf(q.entries[i]) === key) return i;
  return -1;
}

function segStart(q: Pick<QueueState, 'entries'>, key: number): number {
  return q.entries.findIndex((e) => segOf(e) === key);
}

/** Going forward to `pos` in another list: the queued lists passed on the way, whose every song failed. */
function skippedLists(pos: number): Segment[] {
  const q = useYtQueue.getState();
  if (pos <= q.pos) return [];
  const passed = new Set<number>();
  for (let i = q.pos + 1; i < pos; i += 1) passed.add(segOf(q.entries[i]));
  passed.delete(q.seg);
  passed.delete(segOf(q.entries[pos]));
  // A list the owner jumped past is history, not skipped: only a list whose every song failed says so.
  return q.segments.filter((sg) => passed.has(sg.key) && q.entries.every((x) => segOf(x) !== sg.key || q.failed.has(x.id)));
}

/** The lists queued after the one now on, in order. */
export function queuedAfter(q: Pick<QueueState, 'entries' | 'segments' | 'seg'>): Segment[] {
  const end = segEnd(q, q.seg);
  const out: Segment[] = [];
  const seen = new Set<number>([q.seg, 0]);
  for (let i = end + 1; i < q.entries.length; i += 1) {
    const k = segOf(q.entries[i]);
    if (seen.has(k)) continue;
    seen.add(k);
    const sg = q.segments.find((x) => x.key === k);
    if (sg) out.push(sg);
  }
  return out;
}

/** Insert rows after the entry at `after`; `pos` and a waiting load move on with what they point at. */
function spliceRows(after: number, more: QueueEntry[], patch: Partial<QueueState> = {}): void {
  const q = useYtQueue.getState();
  const entries = [...q.entries.slice(0, after + 1), ...more, ...q.entries.slice(after + 1)];
  const pos = q.pos > after ? q.pos + more.length : q.pos;
  if (pending && pending.pos > after) pending = { ...pending, pos: pending.pos + more.length };
  useYtQueue.setState({ ...patch, entries, pos });
}

interface Paging {
  from: QueueFrom | null;
  shuffled: boolean;
  readTo: number;
  next: string | null;
  pages: number;
}

/** The list a play started (key 0): its facts, kept like a queued list's, so Back into it and its own reader find them. */
let firstList: Paging | null = null;
let segCounter = 0;

/** A list's facts by key: the first list's, or a queued list's. */
function pagingOf(key: number): Paging | null {
  if (key === 0) return firstList;
  return useYtQueue.getState().segments.find((x) => x.key === key) ?? null;
}

function savePaging(key: number, p: Partial<Pick<Paging, 'readTo' | 'next' | 'pages' | 'shuffled'>>): void {
  if (key === 0) {
    if (firstList) firstList = { ...firstList, ...p };
    // `firstList` is not store state: a no-op set tells the Queue button (which asks `listIsOn`) to look again.
    useYtQueue.setState({});
    return;
  }
  useYtQueue.setState((q) => ({ segments: q.segments.map((x) => (x.key === key ? { ...x, ...p } : x)) }));
}

/** The entry about to load belongs to another list: that list becomes the one now on. */
function crossTo(key: number, at: number): void {
  const q = useYtQueue.getState();
  savePaging(q.seg, { readTo: q.readTo });
  const p = pagingOf(key);
  useYtQueue.setState({ from: p?.from ?? q.from, shuffled: p?.shuffled ?? false, readTo: p?.readTo ?? 0, seg: key });
  ahead = false;
  readCeiling = at + AHEAD_ROWS;
}

let ownReading = false;
let ownEpoch = 0;

/**
 * A queued list that now plays and is not open in the library reads its next page itself, with the last token it holds
 * (Rust allows every token that list has handed out). Only while the page is visible; one read at a time. A failed read
 * ends the list where its rows end; an answer for a list removed meanwhile is dropped by its key.
 */
async function ownRead(key: number): Promise<void> {
  // A hidden page pauses the read, except for an end waiting on it (the wall plays on while hidden or locked).
  if (ownReading || (endWaiting === null && typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
  const sg = pagingOf(key);
  if (!sg || !sg.next || sg.from?.list !== 'songs') return;
  const token = sg.next;
  ownReading = true;
  const mine = ownEpoch;
  let page;
  try {
    page = await youtube.items(sg.from.playlistId, token);
  } catch {
    if (mine !== ownEpoch) return;
    ownReading = false;
    if (pagingOf(key)?.next === token) savePaging(key, { next: null });
    retryEnd();
    return;
  }
  if (mine !== ownEpoch) return;
  ownReading = false;
  const cur = pagingOf(key);
  // Removed meanwhile, or the library read past that page meanwhile (its rows are already in): the answer is dropped.
  if (!cur || cur.next !== token) return;
  const q = useYtQueue.getState();
  // The list now on counts its rows in the live `readTo`.
  const base = q.seg === key ? q.readTo : cur.readTo;
  const items = Array.isArray(page?.items) ? page.items : [];
  const have = new Set(q.entries.flatMap((e) => (segOf(e) === key ? [e.id] : [])));
  const tag = key ? { seg: key } : {};
  let more = items.flatMap((v, i) => (queueable(v, q.failed) && !have.has(v.id) ? [{ ...toEntry(v, base + i), ...tag }] : []));
  // Shuffle on for that list: the rows read go in shuffled, after its own (as `absorb` does for the library's rows).
  if (q.seg === key ? q.shuffled : cur.shuffled) more = shuffle(more);
  const readTo = base + items.length;
  const next = typeof page?.next === 'string' && PAGE_TOKEN.test(page.next) ? page.next : null;
  spliceRows(segEnd(q, key), more, q.seg === key ? { readTo } : {});
  savePaging(key, { readTo, next, pages: cur.pages + 1 });
  maybeGrow();
}

/**
 * Whether the list now on still plays: the queue is the player's, and it has not ended on the last song of that list. A
 * stopped queue (a Watch play, a pin, a call) or one that ended there lets its own list be queued again.
 */
export function listIsOn(q: Pick<QueueState, 'entries' | 'pos' | 'failed' | 'seg' | 'from' | 'readTo' | 'segments'>, active: boolean, ended: boolean): boolean {
  if (!active) return false;
  if (!ended) return true;
  // Ended on the last row read, but the library has pages of that list unread: it still can read on by itself (`canReadOn`), so the list is still on.
  if (canReadOn(q)) return true;
  for (let i = q.pos + 1; i < q.entries.length; i += 1) if (segOf(q.entries[i]) === q.seg && !q.failed.has(q.entries[i]!.id)) return true;
  return false;
}

/** What a list view's Queue button shows: whether that list is on now (`on`, from `listIsOn`) or already waits in Up next. */
export function queuedState(q: Pick<QueueState, 'entries' | 'segments' | 'seg' | 'from'>, from: QueueFrom, on = true): 'now' | 'queued' | null {
  if (on && q.entries.length && sameList(q.from, from)) return 'now';
  return queuedAfter(q).some((sg) => sameList(sg.from, from)) ? 'queued' : null;
}

export type QueueAnswer = 'played' | 'queued' | 'full' | 'none' | 'already';

/**
 * Queue: line a list up after everything in Up next, in list order, with the rows the library has read (it reads its own
 * next pages once it plays). With an empty queue it plays the list; when the last song has already ended it starts at
 * once; a queue that was stopped (a Watch play, a pin, a call, Screens off) only gets it lined up.
 */
export function queueList(rows: readonly YtVideo[], from: QueueFrom, facts: { title: string; thumb: string | null; count: number | null; next: string | null; pages: number }): QueueAnswer {
  const q = useYtQueue.getState();
  const picked = rows.flatMap((v, i) => (queueable(v, q.failed) ? [toEntry(v, i)] : []));
  if (picked.length === 0) return 'none';
  if (q.entries.length === 0) {
    playAll(rows, false, from);
    return 'played';
  }
  if (queuedState(q, from, listIsOn(q, isActive(), useWatchStore.getState().report.ended))) return 'already';
  if (queuedAfter(q).length >= MAX_QUEUED) return 'full';
  segCounter += 1;
  const key = segCounter;
  const sg: Segment = { key, from, title: facts.title, thumb: facts.thumb, count: facts.count, shuffled: false, readTo: rows.length, next: facts.next && PAGE_TOKEN.test(facts.next) ? facts.next : null, pages: facts.pages };
  useYtQueue.setState({ entries: [...q.entries, ...picked.map((e) => ({ ...e, seg: key }))], segments: [...q.segments, sg] });
  const w = useWatchStore.getState();
  if (isActive() && w.report.ended && !pending) {
    const n = nextPlayable(q.pos + 1);
    if (n !== null) request(n);
  }
  return 'queued';
}

/** Up next's remove button: a queued list and its entries go; a read for it that lands later is dropped. */
export function removeQueued(key: number): void {
  const q = useYtQueue.getState();
  if (key === q.seg || key === 0) return;
  const first = segStart(q, key);
  if (first < 0 || first <= q.pos) return;
  const gone = q.entries.filter((e) => segOf(e) === key).length;
  const target = pending ? q.entries[pending.pos] : undefined;
  useYtQueue.setState({ entries: q.entries.filter((e) => segOf(e) !== key), segments: q.segments.filter((sg) => sg.key !== key) });
  if (!pending || pending.pos < first) return;
  // A waiting load moves with what it points at; one into the removed list goes to the next song that plays after it.
  if (target && segOf(target) === key) {
    const n = nextPlayable(first);
    if (n === null) cancelPending();
    else pending = { ...pending, pos: n };
  } else pending = { ...pending, pos: pending.pos - gone };
}

/** Up next in groups: the list now on, then each queued list with its facts (`seg` null for the list now on). */
export interface UpGroup {
  key: number;
  seg: Segment | null;
  rows: { entry: QueueEntry; index: number }[];
}

export function upcomingGroups(q: Pick<QueueState, 'entries' | 'pos' | 'failed' | 'segments' | 'seg'>, rows = Infinity): UpGroup[] {
  const out: UpGroup[] = [];
  let n = 0;
  for (let i = q.pos + 1; i < q.entries.length && n < rows; i += 1) {
    const entry = q.entries[i]!;
    if (q.failed.has(entry.id)) continue;
    const k = segOf(entry);
    let g = out[out.length - 1];
    if (!g || g.key !== k) {
      g = { key: k, seg: k === q.seg ? null : (q.segments.find((x) => x.key === k) ?? null), rows: [] };
      out.push(g);
    }
    g.rows.push({ entry, index: i });
    n += 1;
  }
  return out;
}

// Section: Following the player.

useWatchStore.subscribe((s, p) => {
  // The queue is no longer the player's (a Watch play, a pin, a stop): a load that was waiting never happens.
  if (s.playing !== p.playing && (s.playing === null || s.source !== 'music')) cancelPending();
  if (s.source !== 'music' || !s.playing) return;
  const q = useYtQueue.getState();
  const e = q.entries[q.pos];
  if (!e || e.id !== s.playing.id) return;
  const key = keyOf(q.pos, e.id);
  const r = s.report;
  // The count of videos in a row that would not play starts again only when one has really played (past 2 seconds).
  if (q.errorsInRow > 0 && r.error === null && (r.time ?? 0) > PLAYED_S) useYtQueue.setState({ errorsInRow: 0 });
  if (r.error !== null && errorFor !== key) {
    errorFor = key;
    onError(r.error, q.pos, e);
    return;
  }
  if (r.ended && advancedFor !== key) {
    advancedFor = key;
    // Repeat this one: the frame starts the entry again itself (`replaysAtEnd`); an end that still arrives plays it again here.
    if (repeatOf(q) === 'one') {
      request(q.pos);
      return;
    }
    const n = nextPlayable(q.pos + 1) ?? wrapTo();
    if (n !== null) request(n);
    else if (q.repeat === 'all' && canReadOn(q)) {
      // Repeat the whole list, and a page is still to be read: go on (or wrap) once it arrives or the read ends.
      endWaiting = key;
      // A page that never comes (a read that never answers): after `END_WAIT_MS` the queue wraps to what is loaded.
      clearTimeout(endTimer);
      endTimer = setTimeout(() => {
        endTimer = undefined;
        if (endWaiting !== key) return;
        endWaiting = null;
        const cur = useYtQueue.getState();
        if (!isActive() || cur.repeat !== 'all') return;
        const n = nextPlayable(cur.pos + 1) ?? nextPlayable(0);
        if (n !== null) request(n);
      }, END_WAIT_MS);
      maybeGrow();
    }
  }
});

/** A deferred end (`endWaiting`): the next entry read that plays, else the wrap once the list reads no more. */
function retryEnd(): void {
  if (endWaiting === null) return;
  const q = useYtQueue.getState();
  const e = q.entries[q.pos];
  if (!isActive() || !e || keyOf(q.pos, e.id) !== endWaiting || q.repeat !== 'all') {
    clearEnd();
    return;
  }
  const n = nextPlayable(q.pos + 1) ?? wrapTo();
  if (n !== null) {
    clearEnd();
    request(n);
  } else if (!canReadOn(q)) clearEnd();
}

function onError(code: number, pos: number, e: QueueEntry): void {
  const why: FailedWhy | null = code === 100 ? 'removed' : code === 101 || code === 150 ? 'embed' : null;
  if (why) markFailed(e.id, why);
  const errors = useYtQueue.getState().errorsInRow + 1;
  if (errors >= ERRORS_STOP) {
    cancelPending();
    useYtQueue.setState({ errorsInRow: 0 });
    useWatchStore.getState().stop();
    setNote(FIVE_LINE);
    return;
  }
  useYtQueue.setState({ errorsInRow: errors });
  // Repeat the whole list goes on from the first entry, but never back into the one that just failed.
  const wrap = wrapTo();
  const n = nextPlayable(pos + 1) ?? (wrap === pos ? null : wrap);
  if (n === null) {
    // The last one: the queue ends as it does after the last entry ends (the wall's player stops, the entries are kept, Play again is offered).
    cancelPending();
    useWatchStore.getState().stop();
    setNote(lastLine(e.title, why));
    return;
  }
  setNote(skipLine(e.title, why));
  request(n, true);
}

// Section: What the rest of the wall reads.

/** The wall's music as one value (null while no music item is in the frame and no queue is kept). */
export interface MusicView {
  entry: QueueEntry;
  /** The reported title and channel, else the entry's. */
  title: string;
  channel: string;
  thumb: string | null;
  /** 'playing', 'paused', 'ended' (the item is over) or 'stopped' (the frame is gone, the queue is kept). */
  state: 'playing' | 'paused' | 'ended' | 'stopped';
  /** Autoplay was refused: the sound starts only with a click on Watch. */
  needsClick: boolean;
  time: number | null;
  duration: number | null;
  /** Place in the queue (1 based) and its length. */
  place: number;
  count: number;
  hasPrevious: boolean;
  hasNext: boolean;
}

/** A pure read of the wall's music for the given stores' states; null when there is none to show. */
export function musicView(w: Pick<WatchState, 'source' | 'playing' | 'paused' | 'needsClick' | 'report'>, q: Pick<QueueState, 'entries' | 'pos' | 'failed'> & Partial<Pick<QueueState, 'seg' | 'repeat'>>): MusicView | null {
  const entry = q.entries[q.pos];
  if (!entry || w.source !== 'music') return null;
  const live = !!w.playing && w.playing.id === entry.id;
  if (w.playing && !live) return null;
  const state: MusicView['state'] = !live ? 'stopped' : w.report.ended ? 'ended' : w.paused || w.needsClick ? 'paused' : 'playing';
  let hasPrevious = false;
  let hasNext = false;
  for (let i = 0; i < q.entries.length; i += 1) {
    if (q.failed.has(q.entries[i]!.id) || i === q.pos) continue;
    if (i < q.pos) hasPrevious = true;
    else hasNext = true;
  }
  return {
    entry,
    title: live && w.report.title ? w.report.title : entry.title,
    channel: live && w.report.channel ? w.report.channel : entry.channel,
    thumb: entry.thumb,
    state,
    needsClick: live && w.needsClick,
    time: live ? w.report.time : null,
    duration: live ? w.report.duration : null,
    // The place and count are within the list now on (the whole queue when only one list is in it).
    place: q.pos - Math.max(0, segStart(q, q.seg ?? 0)) + 1,
    count: segEnd(q, q.seg ?? 0) - Math.max(0, segStart(q, q.seg ?? 0)) + 1,
    hasPrevious,
    // Repeat the whole list: Next at the end goes back to the first entry.
    hasNext: hasNext || (q.repeat === 'all' && hasPrevious),
  };
}

/** The wall's music, subscribed field by field so only a real change redraws. */
export function useMusicView(): MusicView | null {
  const source = useWatchStore((s) => s.source);
  const playing = useWatchStore((s) => s.playing);
  const paused = useWatchStore((s) => s.paused);
  const needsClick = useWatchStore((s) => s.needsClick);
  const report = useWatchStore((s) => s.report);
  const entries = useYtQueue((s) => s.entries);
  const pos = useYtQueue((s) => s.pos);
  const failed = useYtQueue((s) => s.failed);
  const seg = useYtQueue((s) => s.seg);
  const repeat = useYtQueue((s) => s.repeat);
  return musicView({ source, playing, paused, needsClick, report }, { entries, pos, failed, seg, repeat });
}

/** The entries after the one now on that can still play, each with its place in the queue (what Up next lists and `jump` takes). */
export function upcoming(q: Pick<QueueState, 'entries' | 'pos' | 'failed'>, rows: number): { entry: QueueEntry; index: number }[] {
  const out: { entry: QueueEntry; index: number }[] = [];
  for (let i = q.pos + 1; i < q.entries.length && out.length < rows; i += 1) {
    const entry = q.entries[i]!;
    if (!q.failed.has(entry.id)) out.push({ entry, index: i });
  }
  return out;
}

/** Pause or play the wall's music, and the queue's own seek to the start (the foot and the top player share these). */
export const musicControls = {
  togglePause: (): void => {
    const st = useWatchStore.getState();
    st.setPaused(!st.paused);
  },
  seek: (seconds: number): boolean => {
    if (!Number.isFinite(seconds)) return false;
    const at = Math.max(0, Math.round(seconds));
    const sent = playerLink.send('seekTo', [at, true]);
    if (sent) useWatchStore.getState().setReport({ time: at });
    return sent;
  },
};

// A start asked from a playlist tile's menu runs once, when the opened playlist's first page has arrived. It is dropped when
// the playlist closes, when another one opens (the id no longer matches) and when the first page fails (the view shows its own line).
useYtLibrary.subscribe((s) => {
  const want = s.pendingStart;
  if (!want) return;
  if (!s.opened || s.opened.id !== want.id || s.songs.problem) {
    useYtLibrary.setState({ pendingStart: null });
    return;
  }
  if (!s.songs.loaded || s.songs.loading) return;
  useYtLibrary.setState({ pendingStart: null });
  // Nothing playable on the first page: nothing plays, and the opened view shows its own "None of these videos plays outside YouTube".
  if (s.songs.items.some((v) => queueable(v))) playAll(s.songs.items, want.shuffled, { list: 'songs', playlistId: want.id });
});

// A pin of a listed playlist takes the list's title and cover again when the Playlists list loads (one write, only when they differ).
let seenPlaylists: unknown = null;
useYtLibrary.subscribe((s) => {
  if (s.playlists.items === seenPlaylists) return;
  seenPlaylists = s.playlists.items;
  if (!s.playlists.loaded || !s.playlists.items.length) return;
  usePins.getState().refresh(s.playlists.items.map((p) => ({ kind: 'playlist' as const, id: p.id, name: p.title, art: p.thumb })));
});
