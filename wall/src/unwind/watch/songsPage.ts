import { create } from 'zustand';
import { youtube, type YtVideo } from '../../music/youtube';
import { MAX_PAGES, mergePage, ytProblem, type YtProblem } from '../ytmusic/model';
import { readYoutubeStatus } from '../ytmusic/status';
import { validId } from './links';
import { useOwnLists } from './ownLists';
import { cleanText, MAX_LABEL } from './saved';
import { openerEl, useWatchSearch } from './searchStore';
import { useWatchStore } from './store';

/**
 * The songs page of the Watch card: which playlist is open is `useWatchSearch`'s `songs`; its rows are kept here, apart from the
 * Listen library's store (`useYtLibrary`), whose opened list and reads belong to Listen.
 *
 * Opening a YouTube playlist reads its first page once, and the next 50 only as the rows scroll to their end (about 2 quota
 * units each; Rust keeps a page an hour). Nothing is read ahead and nothing is polled. A playlist made on the wall
 * reads nothing: its rows are `useOwnLists`'.
 */
export interface SongRows {
  /** The playlist these rows are of; null for a playlist made on the wall, or with no page open. */
  id: string | null;
  items: YtVideo[];
  next: string | null;
  pages: number;
  loading: boolean;
  loaded: boolean;
  problem: YtProblem | null;
  /** The read the problem belongs to, which Retry asks again. */
  failed: 'first' | 'more' | null;
  readAt: number | null;
}

const blank = (id: string | null): SongRows => ({ id, items: [], next: null, pages: 0, loading: false, loaded: false, problem: null, failed: null, readAt: null });

export const useSongRows = create<SongRows>(() => blank(null));

/** Each opening has its own number: an answer for a page that was left, or opened again, is dropped. */
let opening = 0;

/** What opens a songs page. Only `kind` and `id` are needed; the rest shows at once while the page is read. */
export interface ListRef {
  /** `playlist`: any YouTube or YouTube Music playlist or album, by its playlist id. `own`: a playlist made on the wall. */
  kind: 'playlist' | 'own';
  id: string;
  name?: string | null;
  cover?: string | null;
  count?: number | null;
  /** The `data-opener` of the control pressed: Back gives it the focus. */
  opener?: string | null;
}

/**
 * Open the songs page of a playlist or album in the Watch card, from anywhere on the wall (it brings Unwind's Watch tab up).
 * This is the one way in: every chevron, menu item and cover calls it. Nothing plays and what plays goes on.
 * False, and nothing happens, for an id that does not pass or a wall-made playlist that is gone.
 */
export function openList(ref: ListRef): boolean {
  if (ref.kind !== 'playlist' && ref.kind !== 'own') return false;
  if (!validId(ref.kind, ref.id)) return false;
  if (ref.kind === 'own' && !useOwnLists.getState().lists[ref.id]) return false;
  const watch = useWatchStore.getState();
  const held = watch.saved.find((i) => i.kind === ref.kind && i.id === ref.id);
  const s = useWatchSearch.getState();
  const from = s.page ? 'channel' : s.open && s.found && !s.found.loading ? 'results' : 'list';
  const top = document.querySelector('.w-card .ws-scroll')?.scrollTop ?? 0;
  const opener = ref.opener ?? null;
  const count = typeof ref.count === 'number' && Number.isFinite(ref.count) && ref.count > 0 ? Math.floor(ref.count) : null;
  watch.setTab('watch');
  opening += 1;
  useSongRows.setState(blank(ref.kind === 'playlist' ? ref.id : null), true);
  useWatchSearch.setState({
    history: false,
    songs: { kind: ref.kind, id: ref.id, name: held?.label ?? (cleanText(ref.name, MAX_LABEL) || 'Playlist'), cover: held?.cover ?? ref.cover ?? null, count, from, opener },
    // Opened from another songs page: the first one's way back to the results stays.
    ...(from === 'results' && !s.songs ? { back: { top: Math.max(0, top), opener } } : {}),
  });
  if (ref.kind === 'playlist') void readSongs();
  return true;
}

/** Leave the songs page for what it opened over: the results (they put their own scroll and focus back), the channel page or the list. */
export function closeSongs(): void {
  const { songs } = useWatchSearch.getState();
  if (!songs) return;
  opening += 1;
  useWatchSearch.setState({ songs: null });
  useSongRows.setState(blank(null), true);
  if (songs.from !== 'results' && songs.opener) {
    const { opener } = songs;
    setTimeout(() => openerEl(opener)?.focus(), 0);
  }
}

/** Read the first page (`fresh` asks Rust to skip what it kept: Refresh), or the next one. */
export async function readSongs(more = false, fresh = false): Promise<void> {
  const cur = useSongRows.getState();
  if (!cur.id || cur.loading) return;
  if (more && (!cur.next || cur.pages >= MAX_PAGES || cur.problem)) return;
  const mine = opening;
  useSongRows.setState({ loading: true, problem: null, failed: null });
  try {
    const page = await youtube.items(cur.id, more ? cur.next : null, fresh);
    if (mine !== opening) return;
    const items = Array.isArray(page?.items) ? page.items : [];
    useSongRows.setState((s) => ({
      items: mergePage(more ? s.items : [], items),
      next: typeof page?.next === 'string' && page.next ? page.next : null,
      pages: more ? s.pages + 1 : 1,
      loading: false,
      loaded: true,
      readAt: more ? s.readAt : Date.now(),
    }));
  } catch (e) {
    if (mine !== opening) return;
    const problem = ytProblem(e);
    // `invalid` on a later page means its token is dead: Retry starts from the first page again.
    const dead = more && problem === 'invalid';
    useSongRows.setState((s) => ({ loading: false, loaded: true, problem, failed: more && !dead ? 'more' : 'first', next: dead ? null : s.next }));
    if (problem === 'needsSignIn' || problem === 'broken' || problem === 'notsetup') void readYoutubeStatus();
  }
}

/** Ask again for the read that failed. */
export function retrySongs(): void {
  const more = useSongRows.getState().failed === 'more';
  useSongRows.setState({ problem: null, failed: null });
  void readSongs(more);
}

/** Tests only. */
export function resetSongs(): void {
  opening += 1;
  useSongRows.setState(blank(null), true);
  useWatchSearch.setState({ songs: null });
}
