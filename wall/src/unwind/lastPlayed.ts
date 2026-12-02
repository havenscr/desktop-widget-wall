import { create } from 'zustand';
import { isQuiet } from '../music/model';
import { playerName, sourceKey } from '../music/players';
import { useNowPlayingStore } from '../music/store';
import { loadLastOwn, saveLastOwn, saveLastOwnAt, type LastOwn } from './lastOwn';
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

// The wall's own player: whatever it puts in the frame is remembered (kind, id, label, which path started it).
useWatchStore.subscribe((s, prev) => {
  const p = s.playing;
  if (!p || p.kind === 'own') return;
  if (prev.playing && prev.playing.kind === p.kind && prev.playing.id === p.id && prev.playing.label === p.label && prev.source === s.source) return;
  const own: LastOwn = { kind: p.kind, id: p.id, label: p.label, from: s.source };
  const cur = useLastPlayed.getState().own;
  // A fresh start of a video carries the position it was asked to start at (a resume), else the top.
  const fresh = !prev.playing || prev.playing !== p;
  const keep = cur && cur.kind === own.kind && cur.id === own.id && cur.from === own.from ? cur.at : undefined;
  const at = s.source === 'watch' && p.kind === 'video' ? (fresh ? s.startAt ?? undefined : keep) : undefined;
  if (at) own.at = at;
  if (cur && cur.kind === own.kind && cur.id === own.id && cur.label === own.label && cur.from === own.from && (cur.at ?? 0) === (own.at ?? 0)) return;
  saveLastOwn(own);
  useLastPlayed.setState({ own, bad: useLastPlayed.getState().bad === `${own.kind}:${own.id}` ? useLastPlayed.getState().bad : null });
});

const AT_EVERY_MS = 15000;
const END_GUARD_S = 10;
let lastAtWrite = 0;

/** Write the position of the Watch video in `s` onto the remembered item; 0 when it ended, is about to, or is live. */
function flushAt(s: ReturnType<typeof useWatchStore.getState>): void {
  const p = s.playing;
  const own = useLastPlayed.getState().own;
  if (!p || p.kind !== 'video' || s.source !== 'watch' || !own || own.kind !== p.kind || own.id !== p.id || own.from !== 'watch') return;
  const { time, duration, ended } = s.report;
  if (time === null && !ended) return;
  const over = ended || duration === 0 || (duration !== null && time !== null && duration - time < END_GUARD_S);
  const next = saveLastOwnAt(own, over ? 0 : time ?? 0);
  lastAtWrite = Date.now();
  if (next) useLastPlayed.setState({ own: next });
}

useWatchStore.subscribe((s, prev) => {
  if (prev.playing && !s.playing) {
    flushAt(prev);
    return;
  }
  if (!s.playing) return;
  const r = s.report;
  const err = r.error !== null && r.error !== prev.report.error;
  if (err) {
    const own = useLastPlayed.getState().own;
    if (own && own.kind === s.playing.kind && own.id === s.playing.id) {
      const next = saveLastOwnAt(own, 0);
      useLastPlayed.setState({ own: next ?? own, bad: `${own.kind}:${own.id}` });
    }
    return;
  }
  if (s.paused && !prev.paused) flushAt(s);
  else if (r.ended && !prev.report.ended) flushAt(s);
  else if (!s.paused && r.time !== prev.report.time && Date.now() - lastAtWrite >= AT_EVERY_MS) flushAt(s);
});

if (typeof window !== 'undefined') {
  const save = () => flushAt(useWatchStore.getState());
  window.addEventListener('pagehide', save);
  window.addEventListener('beforeunload', save);
}

/** Tests: forget the last track (and, unless given, the wall's own item). */
export function resetLastPlayed(last: LastPlayed | null = null, own: LastOwn | null = null): void {
  useLastPlayed.setState({ last, art: null, own, bad: null });
  lastAtWrite = 0;
}
