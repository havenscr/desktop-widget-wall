import { create } from 'zustand';
import type { Meeting } from './model';

/**
 * Sharpen: what the user tells the wall about a meeting's brief. Wall only: kept in localStorage on this machine, never sent
 * to the helper. Keyed by the series (a recurring meeting) or the occurrence (a one-off), and by stable thread ids.
 */

export const CALL_TYPES = ['Review answers', 'Kickoff', 'Status check', 'Sales', 'Social'] as const;
export type CallType = (typeof CALL_TYPES)[number];

export interface Sharpen {
  type: CallType | null;
  /** Pinned thread ids (`t` and 16 hex), first pin leads. */
  pins: string[];
  /** Hidden thread ids. */
  hidden: string[];
  note: string;
  /** Recurring only: show what came in since the last session (on unless turned off). */
  since: boolean;
  /** When this entry last changed (ms), so the oldest entries go first when the map is full. */
  at: number;
}

export const SHARPEN_STORAGE = 'wall2.meet.sharpen.v1';
export const MAX_ENTRIES = 200;
export const MAX_NOTE = 600;
const MAX_IDS = 12;
const THREAD_ID = /^t[0-9a-f]{16}$/;

export const EMPTY_SHARPEN: Sharpen = { type: null, pins: [], hidden: [], note: '', since: true, at: 0 };

/**
 * The key a meeting's sharpen lives under. A meeting with a series tag (from the wall's own calendar read: a one-way tag of
 * Graph's series id) shares one entry across its series; any other meeting gets one per occurrence (account, start, end).
 * The key never depends on the title or on the brief's own recurring flag, so a renamed meeting or a flip of that flag keeps it.
 */
export function sharpenKey(m: Pick<Meeting, 'accountId' | 'start' | 'end' | 'series'>): string {
  return m.series ? `s:${m.accountId}|${m.series}` : `o:${m.accountId}|${m.start}|${m.end}`;
}

/**
 * A note being typed and not saved yet, by its meeting's sharpen key. Memory only. It outlives the editor, so a refresh that
 * takes the card away never takes the words with it; Save, Cancel, Escape and the close key end it.
 */
export const useNoteDrafts = create<{ all: Record<string, string>; put: (key: string, text: string | null) => void }>((set) => ({
  all: {},
  put: (key, text) =>
    set(({ all }) => {
      const { [key]: _old, ...rest } = all;
      return { all: text === null ? rest : { ...rest, [key]: text } };
    }),
}));

/** Thread ids, valid ones only, at most 12. `newest` says which end holds the newest: pins lead with it, hidden ends with it. */
const ids = (v: unknown, newest: 'first' | 'last'): string[] => {
  if (!Array.isArray(v)) return [];
  const ok = v.filter((x): x is string => typeof x === 'string' && THREAD_ID.test(x));
  return newest === 'first' ? ok.slice(0, MAX_IDS) : ok.slice(-MAX_IDS);
};

/** One stored entry, checked field by field; anything malformed falls back to the empty value. */
export function validEntry(v: unknown): Sharpen | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  return {
    type: (CALL_TYPES as readonly string[]).includes(o.type as string) ? (o.type as CallType) : null,
    pins: ids(o.pins, 'first'),
    hidden: ids(o.hidden, 'last'),
    note: typeof o.note === 'string' ? o.note.slice(0, MAX_NOTE) : '',
    since: o.since !== false,
    at: typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : 0,
  };
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSharpen(): Record<string, Sharpen> {
  const out: Record<string, Sharpen> = {};
  try {
    const raw = JSON.parse(storage()?.getItem(SHARPEN_STORAGE) ?? 'null') as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const e = validEntry(v);
        if (e && k.length <= 200) out[k] = e;
      }
    }
  } catch {
    /* A bad value is dropped; sharpen starts empty. */
  }
  return out;
}

/** Drop entries that hold nothing; past `MAX_ENTRIES`, one-off (`o:`) entries go before series (`s:`) ones, oldest first. */
export function prune(all: Record<string, Sharpen>): Record<string, Sharpen> {
  const kept = Object.entries(all).filter(([, e]) => e.type || e.pins.length || e.hidden.length || e.note || !e.since);
  const series = (k: string) => (k.startsWith('s:') ? 1 : 0);
  kept.sort((a, b) => series(b[0]) - series(a[0]) || b[1].at - a[1].at);
  return Object.fromEntries(kept.slice(0, MAX_ENTRIES));
}

interface SharpenStore {
  all: Record<string, Sharpen>;
  set: (key: string, change: Partial<Omit<Sharpen, 'at'>>) => void;
}

export const useSharpenStore = create<SharpenStore>((set, get) => ({
  all: loadSharpen(),
  set: (key, change) => {
    const prev = get().all[key] ?? EMPTY_SHARPEN;
    const next = validEntry({ ...prev, ...change, at: Date.now() })!;
    const all = prune({ ...get().all, [key]: next });
    set({ all });
    try {
      storage()?.setItem(SHARPEN_STORAGE, JSON.stringify(all));
    } catch {
      /* Full or blocked storage: the change still holds for this run. */
    }
  },
}));

export function useSharpen(key: string | null): [Sharpen, (change: Partial<Omit<Sharpen, 'at'>>) => void] {
  const entry = useSharpenStore((s) => (key ? s.all[key] : undefined));
  const setter = useSharpenStore((s) => s.set);
  return [entry ?? EMPTY_SHARPEN, (change) => key && setter(key, change)];
}

/** Pin one thread to lead (or unpin it when it already leads). Pinning also un-hides it. */
export function togglePin(s: Sharpen, id: string): Partial<Sharpen> {
  if (s.pins[0] === id) return { pins: s.pins.filter((p) => p !== id) };
  return { pins: [id, ...s.pins.filter((p) => p !== id)], hidden: s.hidden.filter((h) => h !== id) };
}

export function toggleHide(s: Sharpen, id: string): Partial<Sharpen> {
  if (s.hidden.includes(id)) return { hidden: s.hidden.filter((h) => h !== id) };
  // The newest hide stays; past 12 the oldest goes, as with pins.
  return { hidden: [...s.hidden, id].slice(-MAX_IDS), pins: s.pins.filter((p) => p !== id) };
}
