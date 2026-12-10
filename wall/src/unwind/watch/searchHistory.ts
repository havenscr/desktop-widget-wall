import { create } from 'zustand';
import { searchWords } from '../ytmusic/model';
import { isLinkText } from './links';

/**
 * The word searches run from the Watch card's box, newest first: the Searched tab of the panel the empty box opens. Kept in
 * localStorage on this wall only, for 30 days, 50 entries at most. An entry holds the words, when they were searched and how
 * many results came back (absent until an answer arrives, and for a search that failed). The same words again (case and
 * spaces ignored) move the one entry to the top. Links are never kept (`isLinkText`), only words.
 */
export interface SearchEntry {
  words: string;
  /** Milliseconds since 1970 when the search was run. */
  at: number;
  /** How many results the last answer for these words held. */
  results?: number;
}

export const SEARCH_HISTORY_KEY = 'wall2-search-history';
export const SEARCH_HISTORY_MAX = 50;
export const SEARCH_HISTORY_DAYS = 30;
export const SEARCH_HISTORY_MS = SEARCH_HISTORY_DAYS * 86_400_000;
const MAX_RESULTS = 10_000;

/** The words as a key: case and runs of spaces do not count. */
export const searchKey = (words: string): string => words.trim().replace(/\s+/g, ' ').toLowerCase();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readEntry(v: unknown): SearchEntry | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const words = typeof o.words === 'string' ? searchWords(o.words.replace(/\s+/g, ' ')) : null;
  // A link is never kept, so one found in storage is dropped too.
  if (!words || isLinkText(words)) return null;
  const at = o.at;
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return null;
  const out: SearchEntry = { words, at };
  const n = o.results;
  if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= MAX_RESULTS) out.results = n;
  return out;
}

/** Newest first, one entry per set of words, nothing older than 30 days, at most 50. */
export function tidySearches(items: readonly SearchEntry[], now: number): SearchEntry[] {
  const seen = new Set<string>();
  return [...items]
    .sort((a, b) => b.at - a.at)
    .filter((e) => {
      if (now - e.at > SEARCH_HISTORY_MS || e.at > now + 86_400_000) return false;
      const k = searchKey(e.words);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, SEARCH_HISTORY_MAX);
}

/** What storage held, checked entry by entry; corrupt text or a wrong shape gives an empty history. */
export function readSearches(raw: string | null | undefined, now: number = Date.now()): SearchEntry[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return tidySearches(v.map(readEntry).filter((e): e is SearchEntry => !!e), now);
  } catch {
    return [];
  }
}

function load(): SearchEntry[] {
  try {
    return readSearches(storage()?.getItem(SEARCH_HISTORY_KEY));
  } catch {
    return [];
  }
}

export const useSearchHistory = create<{ items: SearchEntry[] }>(() => ({ items: load() }));

function commit(items: SearchEntry[]): void {
  try {
    storage()?.setItem(SEARCH_HISTORY_KEY, JSON.stringify(items));
  } catch {
    /* the history stays for this session */
  }
  useSearchHistory.setState({ items });
}

/** Words were searched: they go to the top (an older entry for the same words goes, its result count kept until a new answer). */
export function recordSearch(text: string, now: number = Date.now()): void {
  const words = searchWords(text.replace(/\s+/g, ' '));
  if (!words || isLinkText(words)) return;
  const key = searchKey(words);
  const items = useSearchHistory.getState().items;
  const prev = items.find((e) => searchKey(e.words) === key);
  const entry: SearchEntry = { words, at: now };
  if (prev?.results !== undefined) entry.results = prev.results;
  commit(tidySearches([entry, ...items.filter((e) => searchKey(e.words) !== key)], now));
}

/** The answer for these words came back with this many results. */
export function noteSearchResults(text: string, results: number): void {
  if (!Number.isInteger(results) || results < 0) return;
  const key = searchKey(text);
  const items = useSearchHistory.getState().items;
  const i = items.findIndex((e) => searchKey(e.words) === key);
  if (i < 0 || items[i]!.results === Math.min(results, MAX_RESULTS)) return;
  const out = items.slice();
  out[i] = { ...items[i]!, results: Math.min(results, MAX_RESULTS) };
  commit(out);
}

/** Take one entry out. */
export function removeSearch(words: string): void {
  const key = searchKey(words);
  const items = useSearchHistory.getState().items;
  const out = items.filter((e) => searchKey(e.words) !== key);
  if (out.length !== items.length) commit(out);
}

/** Empty the search history. */
export function clearSearches(): void {
  commit([]);
}

/** Take expired entries out (the panel does it each time it opens). */
export function pruneSearches(now: number = Date.now()): void {
  const items = useSearchHistory.getState().items;
  const out = tidySearches(items, now);
  if (out.length !== items.length) commit(out);
}

/** The entries whose words hold the typed text (case and spaces ignored), in their order. */
export function matchSearches(items: readonly SearchEntry[], typed: string): SearchEntry[] {
  const t = searchKey(typed);
  return t ? items.filter((e) => searchKey(e.words).includes(t)) : items.slice();
}

/** The words split around the first match of the typed text, for highlighting; null when it is not in them. */
export function matchParts(words: string, typed: string): { before: string; hit: string; after: string } | null {
  const t = typed.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!t) return null;
  const i = words.toLowerCase().indexOf(t);
  if (i < 0) return null;
  return { before: words.slice(0, i), hit: words.slice(i, i + t.length), after: words.slice(i + t.length) };
}

/** "Today, 7:52 PM" today, "Yesterday", the weekday within the week, else "Nov 12". */
export function searchedLabel(ms: number, now: number = Date.now()): string {
  const d = new Date(ms);
  const day = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const ago = Math.round((day(new Date(now)) - day(d)) / 86_400_000);
  if (ago <= 0) return `Today, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/[\s ]+/g, ' ')}`;
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return d.toLocaleDateString('en-US', { weekday: 'short' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** The line under the words: "Today, 7:52 PM · 18 results". */
export function searchMeta(e: SearchEntry, now: number = Date.now()): string {
  const when = searchedLabel(e.at, now);
  return e.results === undefined ? when : `${when} · ${e.results === 1 ? '1 result' : `${e.results} results`}`;
}

/** Tests: set the history (or empty it) without writing. */
export function resetSearches(items: SearchEntry[] = []): void {
  useSearchHistory.setState({ items });
}
