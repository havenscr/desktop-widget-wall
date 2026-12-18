import { useEffect } from 'react';
import { create } from 'zustand';
import { MUSIC_LIST_ID, VIDEO_ID, youtube, type YtmDiscover, type YtmDiscoverItem, type YtmDiscoverProblem, type YtmDiscoverShelf, type YtmHealth } from '../../music/youtube';
import { useVisible } from '../../ui/useVisible';
import { searchWords } from './model';
import { HEALTH_EVERY_MS, clockOf } from './ytmSearchStore';

/**
 * Discover: YouTube Music's public new releases and mood names. Rust reads the page (no sign-in), keeps the answer for
 * hours, owns the daily cap, the state file and the off switch; this store holds the last answer, checked again here.
 * A failed read keeps the shelves that were there and always has a stated line (`problemLine`), never an empty page.
 */

/** Covers on one shelf at most (Rust caps at the same number). */
export const MAX_SHELF = 24;
export const MAX_MOODS = 60;
/** The tab asks Rust again after this long on screen; Rust answers from what it kept until that is hours old. */
export const ASK_EVERY_MS = 30 * 60_000;
/** The nine moods on the chip row; See all shows every name the page lists. */
export const MOODS = ['Chill', 'Energize', 'Feel good', 'Focus', 'Party', 'Romance', 'Sad', 'Sleep', 'Workout'] as const;

const PROBLEMS: readonly YtmDiscoverProblem[] = ['down', 'shape', 'limited', 'spent', 'off'];

function checkedItem(raw: YtmDiscoverItem): YtmDiscoverItem | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || typeof raw.title !== 'string' || !raw.title.trim()) return null;
  const ok = raw.kind === 'album' ? raw.id.startsWith('OLAK5uy_') && MUSIC_LIST_ID.test(raw.id) : raw.kind === 'video' && VIDEO_ID.test(raw.id);
  return ok ? raw : null;
}

/** A shelf with its covers checked again, no id twice, at most `MAX_SHELF`; null when none is left. */
export function checkedShelf(raw: YtmDiscoverShelf | null | undefined): YtmDiscoverShelf | null {
  if (!raw || typeof raw.title !== 'string' || !Array.isArray(raw.items)) return null;
  const seen = new Set<string>();
  const items: YtmDiscoverItem[] = [];
  for (const r of raw.items) {
    const item = checkedItem(r);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
    if (items.length >= MAX_SHELF) break;
  }
  return items.length ? { title: raw.title, items } : null;
}

const checkedMoods = (raw: unknown): string[] =>
  Array.isArray(raw) ? [...new Set(raw.flatMap((m) => (typeof m === 'string' && searchWords(m) ? [searchWords(m)!] : [])))].slice(0, MAX_MOODS) : [];

interface DiscoverState {
  albums: YtmDiscoverShelf | null;
  videos: YtmDiscoverShelf | null;
  moods: string[];
  /** When the shelves on show were read (seconds), or null. */
  readAt: number | null;
  problem: YtmDiscoverProblem | null;
  loading: boolean;
  loaded: boolean;
  askedAt: number;
  health: YtmHealth | null;
  healthAt: number;
  /** The mood whose playlists show under the chips, or null. */
  mood: string | null;
  load: (force?: boolean, now?: number) => Promise<void>;
  readHealth: () => Promise<void>;
  setOn: (on: boolean) => Promise<void>;
  pickMood: (mood: string) => void;
}

/** Counts the asks: an answer to one the switch has overtaken is dropped. */
let ask = 0;

export const useDiscover = create<DiscoverState>((set, get) => ({
  albums: null,
  videos: null,
  moods: [],
  readAt: null,
  problem: null,
  loading: false,
  loaded: false,
  askedAt: 0,
  health: null,
  healthAt: 0,
  mood: null,
  load: async (force = false, now = Date.now()) => {
    const cur = get();
    if (!force && (cur.loading || (cur.loaded && !cur.problem && now - cur.askedAt < 60_000))) return;
    const mine = (ask += 1);
    set({ loading: true, askedAt: now });
    try {
      const a: YtmDiscover = await youtube.ytmDiscover();
      if (mine !== ask) return;
      const had = get();
      const albums = checkedShelf(a.albums);
      const videos = checkedShelf(a.videos);
      const moods = checkedMoods(a.moods);
      const named = a.problem != null ? (PROBLEMS.includes(a.problem) ? a.problem : 'down') : null;
      set({
        // A shelf that did not come keeps the covers it had.
        albums: albums ?? had.albums,
        videos: videos ?? had.videos,
        moods: moods.length ? moods : had.moods,
        readAt: typeof a.readAt === 'number' ? a.readAt : had.readAt,
        // An answer without a shelf and without a reason is a changed page.
        problem: named ?? (albums && videos ? null : 'shape'),
        loading: false,
        loaded: true,
        health: a.health ?? had.health,
        healthAt: a.health ? Date.now() : had.healthAt,
      });
    } catch {
      if (mine !== ask) return;
      set({ problem: 'down', loading: false, loaded: true });
      void get().readHealth();
    }
  },
  readHealth: async () => {
    try {
      set({ health: await youtube.ytmDiscoverHealth(), healthAt: Date.now() });
    } catch {
      // The health read failing is not Discover being down: keep the last read.
    }
  },
  setOn: async (on) => {
    try {
      const health = await youtube.ytmDiscoverSetOn(on);
      ask += 1;
      // Off says so at once; on forgets the old answer's age, so the tab asks again (`loadDue`), now if it is on screen.
      set({ health, healthAt: Date.now(), loading: false, askedAt: 0, problem: health.on ? null : 'off', loaded: !health.on });
    } catch {
      void get().readHealth();
    }
  },
  pickMood: (mood) => set((s) => ({ mood: s.mood === mood ? null : mood })),
}));

/** Nothing has been asked since the start or since Discover was turned on: the tab on screen loads. */
export const loadDue = (s: Pick<DiscoverState, 'loaded' | 'loading' | 'askedAt'>): boolean => !s.loaded && !s.loading && s.askedAt === 0;

/** The line over the shelves when the last read failed, or null. `YtmLine` draws its first sentence bold. */
export function problemLine(s: Pick<DiscoverState, 'problem' | 'albums' | 'videos' | 'readAt' | 'health'>): string | null {
  if (!s.problem) return null;
  const kept = s.albums || s.videos;
  const after = !kept ? 'Your saved lists and the search still work.' : s.readAt ? `These covers are from ${dayClock(s.readAt)}.` : 'These covers are from an earlier read.';
  switch (s.problem) {
    case 'off': return 'Discover is off. Turn it on in Tools, Unofficial extras.';
    case 'limited': return s.health?.until ? `Discover is resting until ${clockOf(s.health.until)}. ${after}` : `Discover is resting for a while. ${after}`;
    case 'spent': return `Discover has used its reads for today. ${after}`;
    case 'shape': return `Discover could not read YouTube Music: the page has changed. ${after}`;
    default: return `Discover is down: YouTube Music did not answer. ${after}`;
  }
}

/** "Nov 11, 10:12 AM" from seconds since 1970. */
const dayClock = (seconds: number) => `${new Date(seconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${clockOf(seconds)}`;

/** Show a shelf's own title as the wall writes: "New albums & singles" becomes "New albums and singles". */
export const shelfTitle = (title: string) => title.replace(/ & /g, ' and ');

/** True while Discover is down (and on): the Unwind chip and the Health row's red. */
export function useDiscoverDown(): boolean {
  return useDiscover((s) => s.health?.on === true && s.health.state === 'down');
}

/** Reads Discover's health at mount and every 30 minutes while the page is visible (Rust's own state, nothing is sent). Mount once. */
export function useDiscoverHealthPoll(): void {
  const visible = useVisible();
  useEffect(() => {
    if (!visible) return;
    const due = () => Date.now() - useDiscover.getState().healthAt >= HEALTH_EVERY_MS;
    if (due()) void useDiscover.getState().readHealth();
    const timer = window.setInterval(() => { if (due()) void useDiscover.getState().readHealth(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [visible]);
}
