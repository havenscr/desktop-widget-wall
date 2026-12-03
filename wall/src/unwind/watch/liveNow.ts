import { create } from 'zustand';
import type { LiveIds } from './listView';

/**
 * The video ids YouTube's details last said are streaming live right now. Kept in memory only: a broadcast ends, so a
 * stored flag would go stale. An id with no answer is simply absent (unknown reads as not live).
 */
export const useLiveNow = create<{ ids: LiveIds }>(() => ({ ids: new Set<string>() }));

/** Record one answer: live or not. */
export function noteLive(id: string, live: boolean): void {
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
  useLiveNow.setState({ ids: new Set<string>() });
}
