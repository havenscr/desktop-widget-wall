import { useYtmSearch } from '../ytmusic/ytmSearchStore';
import { create } from 'zustand';
import { youtube, type YtChannel, type YtFoundPlaylist, type YtMixedSearch, type YtVideo } from '../../music/youtube';
import { DEFAULT_SORT, SORT_CHOICES, searchWords, ytProblem, type YtProblem, type YtSort } from '../ytmusic/model';
import { readYoutubeStatus } from '../ytmusic/status';
import { isLinkText, validId } from './links';
import { goodPic } from './saved';
import { noteSearchResults, recordSearch } from './searchHistory';
import { noteChannels } from './channelOf';
import { useWatchStore } from './store';

export { isLinkText };

/**
 * Search YouTube from the Watch card. One mixed search (one of the day's 20, the same words again free) finds videos of any
 * kind, the first channel that matches and a few playlists. Sorting only reorders the videos. The picture size
 * and the sort are kept for the next search.
 */
export type SearchView = 'large' | 'small';
export const SEARCH_VIEW_KEY = 'wall2-watch-search-view';
export const SEARCH_SORT_KEY = 'wall2-watch-search-sort';
export const DEFAULT_VIEW: SearchView = 'large';

/** The kept picture size. The grid and the list of before read as large and small. */
export function loadView(): SearchView {
  try {
    const raw = localStorage.getItem(SEARCH_VIEW_KEY);
    return raw === 'small' || raw === 'list' ? 'small' : DEFAULT_VIEW;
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
  videos: YtVideo[];
  /** The first channel the words found; null when none (the card is hidden). */
  channel: YtChannel | null;
  /** The playlists found, in YouTube's order (the results show two). */
  playlists: YtFoundPlaylist[];
  loading: boolean;
  problem: YtProblem | null;
}

/** The most found playlists kept (Rust reads four at most). */
export const MAX_FOUND_LISTS = 4;
const TEXT_MAX = 200;

const text = (v: unknown, max = TEXT_MAX): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

/**
 * The answer as the results may show it. Rust checks every id already; this checks them again with the patterns the
 * rest of the card uses (a playlist id of 13 to 64 characters, a channel id of UC and 22 more), so nothing that could
 * not be played, followed or opened is drawn. Every text is display text only.
 */
export function keepMixed(answer: Partial<YtMixedSearch> | null | undefined): Pick<Found, 'videos' | 'channel' | 'playlists'> {
  const videos = (Array.isArray(answer?.videos) ? answer.videos : []).filter((v): v is YtVideo => !!v && validId('video', v.id) && typeof v.title === 'string');
  const c = answer?.channel;
  const title = c ? text(c.title, 100) : null;
  const channel: YtChannel | null =
    c && validId('channel', c.id) && title ? { id: c.id, title, pic: goodPic(c.pic) ?? null, subscribers: count(c.subscribers), videos: count(c.videos) } : null;
  const seen = new Set<string>();
  const playlists: YtFoundPlaylist[] = [];
  for (const p of Array.isArray(answer?.playlists) ? answer.playlists : []) {
    const n = count(p?.count);
    if (!p || !validId('playlist', p.id) || seen.has(p.id) || !n) continue;
    seen.add(p.id);
    playlists.push({ id: p.id, title: text(p.title) ?? 'Untitled', count: n, thumb: typeof p.thumb === 'string' ? p.thumb : null, channel: text(p.channel, 100), channelId: validId('channel', p.channelId) ? p.channelId : null });
    if (playlists.length === MAX_FOUND_LISTS) break;
  }
  return { videos, channel, playlists };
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
  /** Counts the searches run, from either box: how the card tells a search made in the Library from one it already showed. */
  runs: number;
  /** Counts up each time the panel is reset, so the card can clear its box and scroll to the top. */
  resetNonce: number;
  /** The channel page shown in the card (over the results or the list); null when none. */
  page: ChannelPageRef | null;
  /** The channel page drawn in the open Library; the card behind keeps its own (`page`), so closing the Library leaves the card where it was. */
  libPage: ChannelPageRef | null;
  /** The songs page of a playlist (`songsOpen.ts`), over whatever the card shows, a channel page too; null when none. */
  songs: SongsPageRef | null;
  /** Where the results were scrolled and which control opened the page, so going back puts both back; used once. */
  back: { top: number; opener: string | null } | null;
}

/**
 * A channel page: the channel's id, the name and picture known when it was opened (the page reads the rest), whether it
 * opened over the results (its bar then offers "‹ Results"), over the list or inside the open Library, the control that opened
 * it, and which of its two parts shows.
 */
export interface ChannelPageRef { id: string; name: string; pic: string | null; from: 'results' | 'list' | 'library'; opener: string | null; tab?: ChannelTab }
export type ChannelTab = 'uploads' | 'playlists';

/**
 * A songs page: a YouTube playlist or album, or a playlist made on the wall (`own`), with what was known of it when it was
 * opened. `from` is what its Back goes to (`library`: the page is drawn inside the open Library, and the card behind it stays as it is), `opener` the control that opened it.
 */
export interface SongsPageRef {
  kind: 'playlist' | 'own';
  id: string;
  name: string;
  /** A cover known from a search or the Watch list (checked again where it is drawn). */
  cover: string | null;
  /** How many songs YouTube said it holds, when known. */
  count: number | null;
  from: 'results' | 'channel' | 'list' | 'library';
  opener: string | null;
}

export type HistoryTab = 'played' | 'searched';

export const useWatchSearch = create<SearchState>(() => ({ songs: null, page: null, libPage: null, back: null, resetNonce: 0, runs: 0, history: false, historyTab: 'played', open: false, query: '', found: null, view: loadView(), sort: loadSort() }));

/** Why words cannot be searched (more than 100 characters, or a character YouTube's search refuses); null when they can. */
export function wordsProblem(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  if (searchWords(t)) return null;
  return [...t].length > 100 ? 'Searches can be up to 100 characters.' : 'Searches cannot hold that character.';
}

let seq = 0;
/** A number that changes whenever a search runs or ends. */
export const searchTurn = (): number => seq;
const none = (): Pick<Found, 'videos' | 'channel' | 'playlists'> => ({ videos: [], channel: null, playlists: [] });

/** Run a search for the words (a new search each time Search is pressed; repeated words are free in Rust). */
export async function runWatchSearch(text: string): Promise<void> {
  const words = searchWords(text);
  if (!words) return;
  const mine = ++seq;
  // Kept in the search history now (a repeat moves to the top); the count of results follows the answer.
  recordSearch(words);
  useWatchSearch.setState((s) => ({ runs: s.runs + 1, open: true, history: false, songs: null, page: null, libPage: null, back: null, query: words, found: { ...none(), loading: true, problem: null } }));
  // YouTube Music's shelf asks at the same time, on its own budget: a spent Data API day never blanks it.
  void useYtmSearch.getState().search(words, 'all', 'watch');
  try {
    const kept = keepMixed(await youtube.searchMixed(words));
    // Each answer names its channel: the now-playing channel link of a video played from here needs no call.
    noteChannels(kept.videos);
    // Only the request still current sets the count, as only it sets the results shown: an older answer for the same words is dropped.
    if (mine === seq) {
      // The count is everything found: the channel and the playlists too (a channel-only answer is not "0 results").
      noteSearchResults(words, kept.videos.length + (kept.channel ? 1 : 0) + kept.playlists.length);
      useWatchSearch.setState({ found: { ...kept, loading: false, problem: null } });
      useWatchStore.getState().fillCovers(kept.playlists);
    }
  } catch (e) {
    if (mine === seq) useWatchSearch.setState({ found: { ...none(), loading: false, problem: ytProblem(e) } });
  }
  // The count of searches left changed (or the answer came from memory and it did not): ask, even for an answer that was
  // replaced, so the count never stays one too high when the older call is the last to finish.
  void readYoutubeStatus();
}

/** Back to the list. An answer still on its way is dropped. */
export function closeWatchSearch(): void {
  seq += 1;
  const s = useWatchSearch.getState();
  if (s.open || s.page || s.libPage || s.songs) useWatchSearch.setState({ open: false, query: '', found: null, songs: null, page: null, libPage: null, back: null });
}

/**
 * Open a channel's page in the card. Over the results (`top` is how far they were scrolled; read from the results when
 * not given) the results stay in memory; otherwise it opens over the list. A page opened over another page keeps the
 * first one's way back to the results. `inLibrary`: opened in the open Library, which keeps its own scroll under it. A bad id opens nothing. `opener` names the control that opened it (its `data-opener`).
 */
export function openChannelPage(channel: { id: unknown; name?: unknown; pic?: unknown }, opener: string | null = null, top?: number, inLibrary = false): boolean {
  if (!validId('channel', channel.id)) return false;
  const s = useWatchSearch.getState();
  if (inLibrary) {
    useWatchSearch.setState({ songs: null, libPage: { id: channel.id, name: text(channel.name, 100) ?? '', pic: goodPic(channel.pic) ?? null, from: 'library', opener } });
    return true;
  }
  const from = s.open && s.found && !s.found.loading ? 'results' : 'list';
  const scrolled = top ?? document.querySelector('.w-card .ws-scroll')?.scrollTop ?? 0;
  const back = from !== 'results' ? null : s.page && s.back ? s.back : { top: Math.max(0, scrolled), opener };
  useWatchSearch.setState({
    history: false,
    songs: null,
    page: { id: channel.id, name: text(channel.name, 100) ?? '', pic: goodPic(channel.pic) ?? null, from, opener },
    back,
  });
  return true;
}

/** Show the other part of the card's channel page. */
export function pickChannelTab(tab: ChannelTab): void {
  const { page } = useWatchSearch.getState();
  if (page) useWatchSearch.setState({ page: { ...page, tab } });
}

/** The card's channel page goes wide: the Library opens on the same channel and part. The card keeps its page under it. */
export function widenChannelPage(): void {
  const { page } = useWatchSearch.getState();
  if (page) useWatchSearch.setState({ libPage: { ...page, from: 'library', opener: null } });
}

/** Leave the channel page (the Library's while one shows there): back to the results it opened over (scroll and focus put back), else to the list. */
export function closeChannelPage(): void {
  const { page: inCard, libPage } = useWatchSearch.getState();
  const page = libPage ?? inCard;
  if (!page) return;
  if (libPage) {
    useWatchSearch.setState({ libPage: null });
    // The card behind may hold the same result: the focus stays in the Library.
    setTimeout(() => {
      const lib = document.querySelector<HTMLElement>('.lib');
      if (!lib) return;
      ((page.opener && openerEl(page.opener, lib)) || lib.querySelector<HTMLElement>('.lib-filter'))?.focus({ preventScroll: true });
      if (!lib.contains(document.activeElement)) lib.focus({ preventScroll: true });
    }, 0);
  } else if (page.from === 'results' && useWatchSearch.getState().open) useWatchSearch.setState({ page: null });
  else {
    useWatchSearch.setState({ page: null, back: null });
    // Opened from the now-playing line: the focus goes back to it.
    const opener = page.opener;
    if (opener) setTimeout(() => openerEl(opener)?.focus(), 0);
  }
}

/** The control named by an opener key (the keys are the wall's own: letters, digits, `_`, `-` and `:`). */
export function openerEl(opener: string, root: ParentNode = document): HTMLElement | null {
  return /^[\w:-]{1,80}$/.test(opener) ? root.querySelector<HTMLElement>(`[data-opener="${opener}"]`) : null;
}

/** The results' way back (scroll and opener), taken once by the results as they show again. */
export function takeBack(): { top: number; opener: string | null } | null {
  const back = useWatchSearch.getState().back;
  if (back) useWatchSearch.setState({ back: null });
  return back;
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

/** The panel back to a clean default list: results dropped, search box cleared, scrolled to the top. Sort and picture size stay. */
export function resetWatchSearch(): void {
  seq += 1;
  useWatchSearch.setState((s) => ({ open: false, history: false, songs: null, page: null, libPage: null, back: null, query: '', found: null, resetNonce: s.resetNonce + 1 }));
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
