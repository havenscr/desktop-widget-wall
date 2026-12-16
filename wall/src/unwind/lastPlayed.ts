import { create } from 'zustand';
import { isQuiet } from '../music/model';
import { playerName, sourceKey } from '../music/players';
import { useNowPlayingStore } from '../music/store';
import { loadLastOwn, saveLastOwn, saveLastOwnAt, type LastOwn } from './lastOwn';
import { noteHistory, dropHistory, recordStart } from './watch/history';
import { embedShuffle, useEmbedModes } from './watch/playModes';
import { useWatchSearch } from './watch/searchStore';
import { useWatchStore } from './watch/store';
import { readLastPlayed, writeLastPlayed, type LastPlayed } from './model';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

interface LastPlayedState {
  last: LastPlayed | null;
  /** Album art of `last`, kept in memory only (never written to storage). */
  art: string | null;
  /** The last item the wall's own player played (kept across a restart), or null when it does not know one. */
  own: LastOwn | null;
  /** `kind:id` of the remembered item when the player refused it (removed, private, not embeddable): Resume is no longer offered for it. */
  bad: string | null;
}

/**
 * The last track this wall saw playing, for Unwind's idle view ("Play again"). It follows
 * the shared now playing store for the whole app, so a track played while Work was open
 * still shows when Unwind opens later. Title, artist and source survive a restart.
 */
export const useLastPlayed = create<LastPlayedState>(() => ({ last: readLastPlayed(storage()), art: null, own: loadLastOwn(), bad: null }));

useNowPlayingStore.subscribe((s) => {
  const info = s.info;
  if (!info || isQuiet(info) || !info.title) return;
  const next: LastPlayed = { title: info.title, artist: info.artist || info.album || '', source: playerName(sourceKey(info)) ?? '' };
  const prev = useLastPlayed.getState();
  const same = prev.last?.title === next.title && prev.last?.artist === next.artist && prev.last?.source === next.source;
  if (same && prev.art === s.art) return;
  if (!same) writeLastPlayed(storage(), next);
  useLastPlayed.setState({ last: next, art: s.art });
});

const sameItem = (a: { kind: string; id: string } | null | undefined, b: { kind: string; id: string } | null | undefined) => !!a && !!b && a.kind === b.kind && a.id === b.id;

// The wall's own player: whatever it puts in the frame is remembered (kind, id, label, which path started it).
useWatchStore.subscribe((s, prev) => {
  const p = s.playing;
  if (!p || p.kind === 'own') return;
  const fresh = !sameItem(prev.playing, p) || s.restart !== prev.restart;
  if (fresh) {
    // A new item begins: its write clock starts now, so the first position is written a full interval in.
    lastAtWrite = Date.now();
    lastHistWrite = Date.now();
    if (p.kind !== 'twitch') {
      // A picture address only when a search result for this video is already on hand; nothing is fetched for the history.
      const thumb = p.kind === 'video' ? useWatchSearch.getState().found?.videos.find((v) => v.id === p.id)?.thumb ?? null : null;
      recordStart({ ref: { kind: p.kind, id: p.id }, label: p.label, thumb, channel: s.report.channel, startAt: p.kind === 'video' ? s.startAt : null, place: s.startPlace });
    }
  }
  if (!fresh && prev.playing && prev.playing.label === p.label && prev.source === s.source) return;
  const cur = useLastPlayed.getState().own;
  const same = !!cur && cur.kind === p.kind && cur.id === p.id && cur.from === s.source;
  const own: LastOwn = { kind: p.kind, id: p.id, label: p.label, from: s.source };
  // A different item starting carries the position it was asked to start at (a resume), else the top; the same item
  // renamed or re-reported keeps the position it had. Starting an item again clears its refusal.
  const at = s.source === 'watch' && p.kind === 'video' ? (fresh ? s.startAt ?? undefined : same ? cur.at : undefined) : undefined;
  if (at) own.at = at;
  if (cur?.bad && !fresh && same) own.bad = true;
  if (cur && cur.kind === own.kind && cur.id === own.id && cur.label === own.label && cur.from === own.from && (cur.at ?? 0) === (own.at ?? 0) && !!cur.bad === !!own.bad) return;
  saveLastOwn(own);
  const key = `${own.kind}:${own.id}`;
  useLastPlayed.setState({ own, bad: own.bad ? key : useLastPlayed.getState().bad === key && !fresh ? key : null });
});

const AT_EVERY_MS = 15000;
const END_GUARD_S = 10;
/** A position this close under the asked start counts as having reached it. */
const START_SLACK_S = 2;
let lastAtWrite = 0;
let lastHistWrite = 0;

/** Write the position of the Watch video in `s` onto the remembered item; 0 when it ended, is about to, or is live. */
function flushAt(s: ReturnType<typeof useWatchStore.getState>): void {
  const p = s.playing;
  const own = useLastPlayed.getState().own;
  if (!p || p.kind !== 'video' || s.source !== 'watch' || !own || own.kind !== p.kind || own.id !== p.id || own.from !== 'watch' || own.bad) return;
  const { time, duration, ended } = s.report;
  if (time === null && !ended) return;
  // Not before the picture plays (or the time reaches the asked start): an early 0 must not overwrite the resume point.
  const reached = s.report.started || (s.startAt !== null && time !== null && time >= s.startAt - START_SLACK_S);
  if (!reached && !ended) return;
  const over = ended || duration === 0 || (duration !== null && time !== null && duration - time < END_GUARD_S);
  const next = saveLastOwnAt(own, over ? 0 : time ?? 0);
  lastAtWrite = Date.now();
  if (next) useLastPlayed.setState({ own: next });
}

/** The play history follows the same position: the video's seconds (watched within 10 s of the end), its channel and its place in a playlist. `force` skips the 15 s throttle. */
function flushHistory(s: ReturnType<typeof useWatchStore.getState>, force: boolean): void {
  const p = s.playing;
  if (!p || p.kind === 'own' || p.kind === 'twitch') return;
  const r = s.report;
  const base = { channel: r.channel, title: r.title, count: r.count, index: r.index };
  const ref = { kind: p.kind, id: p.id };
  if (!force && Date.now() - lastHistWrite < AT_EVERY_MS) return;
  if (p.kind === 'playlist') {
    // A resumed playlist writes nothing until its own video is on (or the frame lets the place go): the first one, which loads
    // before it, must not overwrite the place, nor may the end of a long list whose saved video the player did not name.
    if (s.startPlace && !r.place) return;
    noteHistory(ref, { ...base, place: r.place, shuffle: embedShuffle(s), ended: r.ended });
    if (r.place) lastHistWrite = Date.now();
    return;
  }
  // Not before the picture plays (or the time reaches the asked start): an early 0 must not overwrite the resume point.
  const reached = r.started || (s.startAt !== null && r.time !== null && r.time >= s.startAt - START_SLACK_S);
  if (p.kind !== 'video' || (!reached && !r.ended) || (r.time === null && !r.ended)) {
    noteHistory(ref, base);
    return;
  }
  noteHistory(ref, { ...base, time: r.time, duration: r.duration, ended: r.ended });
  lastHistWrite = Date.now();
}

/** The remembered item played (or was started again): it is offered again. */
function clearBad(): void {
  const st = useLastPlayed.getState();
  const own = st.own;
  if (!own || (!own.bad && st.bad === null)) return;
  const { bad: _bad, ...rest } = own;
  void _bad;
  saveLastOwn(rest);
  useLastPlayed.setState({ own: rest, bad: null });
}

useWatchStore.subscribe((s, prev) => {
  if (prev.playing && !s.playing) {
    flushAt(prev);
    flushHistory(prev, true);
    return;
  }
  if (!s.playing) return;
  // Another item took the frame: the one before keeps where it got to.
  if (prev.playing && !sameItem(prev.playing, s.playing)) flushHistory(prev, true);
  const r = s.report;
  // One refused song of a playlist that has played (or is taken up again) is not the playlist refused: it keeps its entry and place.
  const oneSong = s.playing.kind === 'playlist' && (r.started || s.startPlace !== null);
  const err = r.error !== null && r.error !== prev.report.error && !oneSong;
  if (err) {
    dropHistory({ kind: s.playing.kind === 'own' ? 'video' : s.playing.kind, id: s.playing.id });
    const own = useLastPlayed.getState().own;
    if (own && own.kind === s.playing.kind && own.id === s.playing.id) {
      const { at: _at, ...rest } = own;
      void _at;
      const next: LastOwn = { ...rest, bad: true };
      saveLastOwn(next);
      useLastPlayed.setState({ own: next, bad: `${own.kind}:${own.id}` });
    }
    return;
  }
  if (sameItem(prev.playing, s.playing) && (r.channel !== prev.report.channel || r.title !== prev.report.title || r.count !== prev.report.count || r.index !== prev.report.index || r.place?.video !== prev.report.place?.video)) flushHistory(s, true);
  // The item was started again after an error, or its picture played: not refused any more.
  if ((prev.report.error !== null && r.error === null && sameItem(prev.playing, s.playing)) || (r.started && !prev.report.started)) clearBad();
  if (s.paused && !prev.paused) (flushAt(s), flushHistory(s, true));
  else if (r.ended && !prev.report.ended) (flushAt(s), flushHistory(s, true));
  else if (!s.paused && r.time !== prev.report.time) {
    if (Date.now() - lastAtWrite >= AT_EVERY_MS) flushAt(s);
    flushHistory(s, false);
  }
});

// Shuffle pressed on the playlist now on: kept at once, so a restart right after it still knows.
useEmbedModes.subscribe((e, prev) => {
  if (e.key !== null && e.key === prev.key && e.shuffle !== prev.shuffle) flushHistory(useWatchStore.getState(), true);
});

if (typeof window !== 'undefined') {
  const save = () => {
    flushAt(useWatchStore.getState());
    flushHistory(useWatchStore.getState(), true);
  };
  window.addEventListener('pagehide', save);
  window.addEventListener('beforeunload', save);
}

/** Tests: forget the last track (and, unless given, the wall's own item). */
export function resetLastPlayed(last: LastPlayed | null = null, own: LastOwn | null = null): void {
  useLastPlayed.setState({ last, art: null, own, bad: null });
  lastAtWrite = 0;
  lastHistWrite = 0;
}
