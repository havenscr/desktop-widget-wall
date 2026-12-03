import { create } from 'zustand';
import type { LiveIds } from './listView';

/**
 * The video ids YouTube's details last said are streaming live right now. Kept in memory only: a broadcast ends, so a
 * stored flag would go stale. An id with no answer is simply absent (unknown reads as not live).
 */
export const useLiveNow = create<{ ids: LiveIds }>(() => ({ ids: new Set<string>() }));

/** How long a "live now" answer is trusted. After it the id reads as unknown (sorted by upload day) until YouTube is asked again. */
export const LIVE_FOR_MS = 15 * 60_000;
const expiry = new Map<string, ReturnType<typeof setTimeout>>();

/** Record one answer: live or not. A live answer lapses after LIVE_FOR_MS, so an ended broadcast stops reading "Live". */
export function noteLive(id: string, live: boolean): void {
  const old = expiry.get(id);
  if (old !== undefined) clearTimeout(old);
  expiry.delete(id);
  if (live) expiry.set(id, setTimeout(() => { expiry.delete(id); noteLive(id, false); }, LIVE_FOR_MS));
  const had = useLiveNow.getState().ids.has(id);
  if (had === live) return;
  useLiveNow.setState((s) => {
    const next = new Set(s.ids);
    if (live) next.add(id);
    else next.delete(id);
    return { ids: next };
  });
}

/** Tests only. */
export function resetLiveNow(): void {
  for (const t of expiry.values()) clearTimeout(t);
  expiry.clear();
  useLiveNow.setState({ ids: new Set<string>() });
}
