import { create } from 'zustand';
import { youtube, type YtVideo } from '../../music/youtube';
import { DEFAULT_SORT, SORT_CHOICES, searchWords, ytProblem, type YtProblem, type YtSort } from '../ytmusic/model';
import { readYoutubeStatus } from '../ytmusic/status';
import { isLinkText } from './links';
import { noteSearchResults, recordSearch } from './searchHistory';
import { noteChannels } from './channelOf';

export { isLinkText };

/**
 * Search for YouTube videos from the Watch card. The words go through the same Rust search as Listen's (the same day's
 * allowance, the same memory for repeated words) with no category filter, so a search finds any kind of video. Sorting only
 * reorders what was found. The view (grid or list) and the sort are kept for the next search.
 */
export type SearchView = 'grid' | 'list';
export const SEARCH_VIEW_KEY = 'wall2-watch-search-view';
export const SEARCH_SORT_KEY = 'wall2-watch-search-sort';
export const DEFAULT_VIEW: SearchView = 'grid';

export function loadView(): SearchView {
  try {
    const raw = localStorage.getItem(SEARCH_VIEW_KEY);
    return raw === 'grid' || raw === 'list' ? raw : DEFAULT_VIEW;
  } catch {
    return DEFAULT_VIEW;
  }
}

export function loadSort(): YtSort {
  try {
    const raw = localStorage.getItem(SEARCH_SORT_KEY);
    return SORT_CHOICES.find((c) => c.id === raw)?.id ?? DEFAULT_SORT;
  } catch {
    return DEFAULT_SORT;
  }
}

function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* the choice stays for this session */
  }
}

export interface Found {
  items: YtVideo[];
  loading: boolean;
  problem: YtProblem | null;
}

interface SearchState {
  /** True while the results show in place of the list. */
  open: boolean;
  query: string;
  found: Found | null;
  view: SearchView;
  sort: YtSort;
  /** True while the "Recently played" panel shows in place of the list (the empty search box was clicked). */
  history: boolean;
  /** The panel's tab: Played (the default) or Searched. The last one used is kept for this session only. */
  historyTab: HistoryTab;
  /** Counts up each time the panel is reset, so the card can clear its box and scroll to the top. */
  resetNonce: number;
}

export type HistoryTab = 'played' | 'searched';

export const useWatchSearch = create<SearchState>(() => ({ resetNonce: 0, history: false, historyTab: 'played', open: false, query: '', found: null, view: loadView(), sort: loadSort() }));

/** Why words cannot be searched (more than 100 characters, or a character YouTube's search refuses); null when they can. */
export function wordsProblem(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  if (searchWords(t)) return null;
  return [...t].length > 100 ? 'Searches can be up to 100 characters.' : 'Searches cannot hold that character.';
}

let seq = 0;

/** Run a search for the words (a new search each time Search is pressed; repeated words are free in Rust). */
export async function runWatchSearch(text: string): Promise<void> {
  const words = searchWords(text);
  if (!words) return;
  const mine = ++seq;
  // Kept in the search history now (a repeat moves to the top); the count of results follows the answer.
  recordSearch(words);
  useWatchSearch.setState({ open: true, history: false, query: words, found: { items: [], loading: true, problem: null } });
  try {
    const page = await youtube.search(words, true);
    const items = Array.isArray(page?.items) ? page.items : [];
    // Each answer names its channel: the now-playing channel link of a video played from here needs no call.
    noteChannels(items);
    // Only the request still current sets the count, as only it sets the results shown: an older answer for the same words is dropped.
    if (mine === seq) {
      noteSearchResults(words, items.length);
      useWatchSearch.setState({ found: { items, loading: false, problem: null } });
    }
  } catch (e) {
    if (mine === seq) useWatchSearch.setState({ found: { items: [], loading: false, problem: ytProblem(e) } });
  }
  // The count of searches left changed (or the answer came from memory and it did not): ask, even for an answer that was
  // replaced, so the count never stays one too high when the older call is the last to finish.
  void readYoutubeStatus();
}

/** Back to the list. An answer still on its way is dropped. */
export function closeWatchSearch(): void {
  seq += 1;
  if (useWatchSearch.getState().open) useWatchSearch.setState({ open: false, query: '', found: null });
}

/** Show the "Recently played" panel (the empty search box was clicked or focused); nothing while results show. */
export function openHistory(): void {
  const s = useWatchSearch.getState();
  if (!s.open && !s.history) useWatchSearch.setState({ history: true });
}

/** Back to the list from the panel. */
export function closeHistory(): void {
  if (useWatchSearch.getState().history) useWatchSearch.setState({ history: false });
}

/** Switch the panel's tab (kept in memory for the session). */
export function pickHistoryTab(tab: HistoryTab): void {
  if (useWatchSearch.getState().historyTab !== tab) useWatchSearch.setState({ historyTab: tab });
}

/** The panel back to a clean default list: results dropped, search box cleared, scrolled to the top. Sort and view stay. */
export function resetWatchSearch(): void {
  seq += 1;
  useWatchSearch.setState((s) => ({ open: false, history: false, query: '', found: null, resetNonce: s.resetNonce + 1 }));
}

export function pickView(view: SearchView): void {
  keep(SEARCH_VIEW_KEY, view);
  useWatchSearch.setState({ view });
}

/** Order the answer on show; nothing is asked of YouTube. */
export function pickWatchSort(sort: YtSort): void {
  keep(SEARCH_SORT_KEY, sort);
  useWatchSearch.setState({ sort });
}
