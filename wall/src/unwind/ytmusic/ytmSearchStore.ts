import { useEffect } from 'react';
import { useVisible } from '../../ui/useVisible';
import { create } from 'zustand';
import { youtube, type YtmHealth, type YtmKind, type YtmRow } from '../../music/youtube';

/**
 * YouTube Music search, shared by Watch's shelf and Listen's YT Music and Albums chips. Rust owns the budget, the
 * state file, the daily check and the off switch; this store keeps the last answer per kind and the health, read at
 * boot and every 30 minutes while the wall is visible. A broken search always shows a stated line, never an empty shelf.
 */
export type YtmStatus = 'idle' | 'loading' | 'ok' | 'empty' | 'down' | 'limited' | 'spent' | 'off';

export interface YtmResult { query: string; status: YtmStatus; items: YtmRow[] }

/** How often the health is read while the wall is visible. */
export const HEALTH_EVERY_MS = 30 * 60_000;

/** A fixed error word from Rust as the shelf state. Anything not named (shape, busy, invalid, a failed call) reads as down. */
export function statusOfError(e: unknown): YtmStatus {
  const word = e instanceof Error ? e.message : String(e);
  return word === 'off' || word === 'spent' || word === 'limited' ? word : 'down';
}

/** A clock time like "10:12 AM" from seconds since 1970. */
export function clockOf(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** The shelf's stated line for a state that has no tiles, or null when tiles show. */
export function shelfLine(status: YtmStatus, health: YtmHealth | null): string | null {
  switch (status) {
    case 'down': return 'YouTube Music search is down. Your YouTube results still work.';
    case 'limited': return health?.until ? `YouTube Music search is resting until ${clockOf(health.until)}.` : 'YouTube Music search is resting for a while.';
    case 'spent': return 'YouTube Music searches for today are used up. They come back at midnight Pacific.';
    case 'off': return 'YouTube Music search is off. Turn it on in Tools, Health.';
    case 'empty': return 'No YouTube Music lists for these words.';
    default: return null;
  }
}

/** A tile's second line: "Playlist · YouTube Music · 75 songs" or "Album · Mira Vale · 2023". */
export function rowLine(r: YtmRow): string {
  const parts = r.kind === 'playlist' ? ['Playlist', r.by, r.count != null ? `${r.count} ${r.count === 1 ? 'song' : 'songs'}` : null] : ['Album', r.by, r.year != null ? String(r.year) : null];
  return parts.filter((p): p is string => !!p).join(' \u00b7 ');
}

/** The Watch shelf's tiles: YouTube Music's own playlists first, then albums, at most `n`. */
export function shelfRows(items: readonly YtmRow[], n: number): YtmRow[] {
  return [...items.filter((r) => r.kind === 'playlist'), ...items.filter((r) => r.kind === 'album')].slice(0, n);
}

const REASON_WORDS: Record<string, string> = {
  canary: 'daily check failed',
  shape: 'results could not be read',
  refused: 'YouTube refused the request',
  down: 'not answering',
};

/** The Health row's line and tone for the search. */
export function healthLine(h: YtmHealth | null): { text: string; tone: 'ok' | 'warn' | 'down' | 'none' } {
  if (!h) return { text: 'Not read yet.', tone: 'none' };
  if (h.state === 'off' || !h.on) return { text: 'Turned off here.', tone: 'none' };
  if (h.state === 'down') {
    const since = h.since ? `Down since ${clockOf(h.since)}` : 'Down';
    const cause = h.reason === 'canary' || h.reason === 'shape' ? 'YouTube changed its answer' : null;
    const why = REASON_WORDS[h.reason ?? 'down'] ?? REASON_WORDS.down;
    return { text: cause ? `${since}: ${cause} (${why}).` : `${since}: ${why}.`, tone: 'down' };
  }
  if (h.state === 'limited') return { text: h.until ? `YouTube asked the wall to slow down. It tries again at ${clockOf(h.until)}.` : 'YouTube asked the wall to slow down.', tone: 'warn' };
  if (h.state === 'degraded') return { text: "Working, but YouTube's answer has parts the wall does not know.", tone: 'warn' };
  if (h.back) return { text: `Back since ${clockOf(h.back)}.`, tone: 'ok' };
  const checked = Math.max(h.lastOk ?? 0, h.canaryAt ?? 0);
  return { text: checked ? `Reading normally. Last check ${clockOf(checked)}.` : 'Reading normally.', tone: 'ok' };
}

interface YtmState {
  health: YtmHealth | null;
  /** When the health was last read (ms), 0 for never. */
  healthAt: number;
  results: Partial<Record<YtmKind, YtmResult>>;
  readHealth: () => Promise<void>;
  search: (query: string, kind: YtmKind) => Promise<void>;
  setOn: (on: boolean) => Promise<void>;
  clear: () => void;
}

export const useYtmSearch = create<YtmState>((set, get) => ({
  health: null,
  healthAt: 0,
  results: {},
  readHealth: async () => {
    try {
      const health = await youtube.ytmHealth();
      set({ health, healthAt: Date.now() });
    } catch {
      // The health read failing is not the search being down: keep the last read.
    }
  },
  search: async (query, kind) => {
    const words = query.trim();
    if (!words) { set((s) => ({ results: { ...s.results, [kind]: undefined } })); return; }
    set((s) => ({ results: { ...s.results, [kind]: { query: words, status: 'loading', items: [] } } }));
    const done = (r: YtmResult) => {
      // A newer search of this kind wins.
      if (get().results[kind]?.query !== words) return;
      set((s) => ({ results: { ...s.results, [kind]: r } }));
    };
    try {
      const answer = await youtube.ytmSearch(words, kind);
      done({ query: words, status: answer.items.length ? 'ok' : 'empty', items: answer.items });
      const h = get().health;
      if (h && h.state !== answer.state) void get().readHealth();
    } catch (e) {
      done({ query: words, status: statusOfError(e), items: [] });
      void get().readHealth();
    }
  },
  setOn: async (on) => {
    try {
      const health = await youtube.ytmSetOn(on);
      set({ health, healthAt: Date.now(), results: {} });
    } catch {
      void get().readHealth();
    }
  },
  clear: () => set({ results: {} }),
}));

/**
 * Ask for these words once, the way a chip does: nothing is asked again while the same words are loading or
 * already answered (ok or empty); a stated failure asks again on the next pick.
 */
export function askOnce(query: string | null, kind: YtmKind): void {
  const words = (query ?? '').trim();
  const had = useYtmSearch.getState().results[kind];
  if (!words || (had && had.query === words && (had.status === 'ok' || had.status === 'empty' || had.status === 'loading'))) return;
  void useYtmSearch.getState().search(words, kind);
}

/** True while the search is down (and on): the Unwind chip and the Health row's red. */
export function useYtmDown(): boolean {
  return useYtmSearch((s) => s.health?.on === true && s.health.state === 'down');
}

/** Reads the health at mount and every 30 minutes while the page is visible. Mount once, for the whole app. */
export function useYtmHealthPoll(): void {
  const visible = useVisible();
  useEffect(() => {
    if (!visible) return;
    const due = () => Date.now() - useYtmSearch.getState().healthAt >= HEALTH_EVERY_MS;
    if (due()) void useYtmSearch.getState().readHealth();
    const timer = window.setInterval(() => { if (due()) void useYtmSearch.getState().readHealth(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [visible]);
}
