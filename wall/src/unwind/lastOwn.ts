import { placeOf, useHistory, type HistoryEntry } from './watch/history';
import { isKind, validId, type WatchRef } from './watch/links';
import { cleanLabel, cleanText, MAX_LABEL } from './watch/saved';
import type { PlaylistPlace } from './watch/playlistNow';
import { useWatchStore, type StartFrom } from './watch/store';

/**
 * The last item the wall's own player played, kept across a restart so the top player's Play can start it
 * again. Only what Watch already saves for an item: its kind, its id and its label, plus which
 * path started it (`from`) and, for a Watch video, the position reached (`at`, whole seconds).
 */
export interface LastOwn extends WatchRef {
  label: string;
  from: 'watch' | 'music' | 'own';
  /** Seconds into the video when it was last seen playing; absent or 0 means from the top. */
  at?: number;
  /** True once the player refused this item (removed, private, not embeddable): it is not offered again until it plays. */
  bad?: true;
}

export const MAX_AT = 86400;

export const LAST_OWN_KEY = 'wall2-last-own-item';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The stored item, checked whole: a known kind with an id of that kind's shape, a clean label, a known path; else null. */
export function readLastOwn(raw: string | null | undefined): LastOwn | null {
  if (!raw || raw.length > 2000) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || typeof v !== 'object') return null;
    const { kind, id, label, from } = v;
    if (!isKind(kind) || kind === 'own' || !validId(kind, id)) return null;
    if (from !== 'watch' && from !== 'music' && from !== 'own') return null;
    const ref = { kind, id } as WatchRef;
    const at = v.at;
    const out: LastOwn = { ...ref, label: cleanLabel(cleanText(label, MAX_LABEL), ref), from };
    if (typeof at === 'number' && Number.isFinite(at) && at >= 0 && at <= MAX_AT) out.at = Math.floor(at);
    if (v.bad === true) out.bad = true;
    return out;
  } catch {
    return null;
  }
}

export function loadLastOwn(): LastOwn | null {
  try {
    return readLastOwn(storage()?.getItem(LAST_OWN_KEY));
  } catch {
    return null;
  }
}

export function saveLastOwn(item: LastOwn): void {
  try {
    storage()?.setItem(LAST_OWN_KEY, JSON.stringify({ kind: item.kind, id: item.id, label: item.label, from: item.from, ...(item.at ? { at: item.at } : {}), ...(item.bad ? { bad: true } : {}) }));
  } catch {
    /* the item stays for this session */
  }
}

/** Save the position of the remembered item (whole seconds, 0 clears it); returns the updated item, or null when nothing changed. */
export function saveLastOwnAt(item: LastOwn, sec: number): LastOwn | null {
  const at = Number.isFinite(sec) ? Math.min(MAX_AT, Math.max(0, Math.floor(sec))) : 0;
  if ((item.at ?? 0) === at) return null;
  const next: LastOwn = { ...item };
  if (at > 0) next.at = at;
  else delete next.at;
  saveLastOwn(next);
  return next;
}

function inSaved(item: WatchRef, saved: readonly WatchRef[]): boolean {
  return saved.some((i) => i.kind === item.kind && i.id === item.id);
}

/**
 * Whether the remembered item can be started again: a Watch item is saved, or is a YouTube video, live stream or
 * playlist with a valid id (a search result or pin; Twitch must be saved); a library pick only needs its video id.
 */
export function canPlayLastOwn(item: LastOwn | null, saved: readonly WatchRef[]): boolean {
  if (!item || item.bad) return false;
  if (item.from === 'watch') {
    if (inSaved(item, saved)) return true;
    return (item.kind === 'video' || item.kind === 'live' || item.kind === 'playlist') && validId(item.kind, item.id);
  }
  return item.kind === 'video';
}

/** Where the remembered playlist is taken up again: the play history's own record of it, or null (from the top). */
export function lastPlace(item: LastOwn | null, items: readonly HistoryEntry[] = useHistory.getState().items): PlaylistPlace | null {
  return item?.kind === 'playlist' && item.from === 'watch' ? placeOf(items.find((e) => e.kind === 'playlist' && e.id === item.id)) : null;
}

/** Start the remembered item again (from its saved position when `resume`) through the existing play path; false when nothing can be started. */
export function playLastOwn(item: LastOwn | null, opts: { resume?: boolean } = {}): boolean {
  const st = useWatchStore.getState();
  if (!item || !canPlayLastOwn(item, st.saved)) return false;
  const ref = { kind: item.kind, id: item.id } as WatchRef;
  const startAt: StartFrom = !opts.resume ? null : item.kind === 'video' && item.at && item.at > 0 ? item.at : lastPlace(item);
  if (item.from === 'watch') {
    if (inSaved(item, st.saved)) {
      if (startAt) st.play(ref, startAt);
      else st.play(ref);
    }
    else if (!(startAt ? st.playPinned(ref, item.label, startAt) : st.playPinned(ref, item.label))) return false;
    return true;
  }
  return st.playMusic(item.id, item.label);
}
