import { useMusicLists } from '../ytmusic/musicLists';
import { create } from 'zustand';
import { youtube, type YtVideo } from '../../music/youtube';
import { MAX_PAGES, mergePage, ytProblem, type YtProblem } from '../ytmusic/model';
import { readYoutubeStatus } from '../ytmusic/status';
import { validId } from './links';
import { useOwnLists } from './ownLists';
import { cleanText, MAX_LABEL } from './saved';
import { openerEl, resetWatchSearch, useWatchSearch } from './searchStore';
import { usePlaceStore } from '../../state/places';
import { setFollow } from './ownPlay';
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
/** The page was opened while the Watch card was not on screen: the card's first drawing must not clear it. */
let arriving = false;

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
  /** Opened inside the open Library: the page is drawn there and Back returns to it. */
  from?: 'library';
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
  // The card starts clean each time it is drawn: opened from another tab or place, nothing it held before counts.
  arriving = document.querySelector('.w-card') === null;
  if (arriving) resetWatchSearch();
  const s = useWatchSearch.getState();
  const from = ref.from ?? (s.page?.from === 'library' ? 'library' : s.page ? 'channel' : s.open && s.found && !s.found.loading ? 'results' : 'list');
  const top = document.querySelector('.w-card .ws-scroll')?.scrollTop ?? 0;
  const opener = ref.opener ?? null;
  // The count of the result it was opened from, else the one Listen keeps with its own lists. Never a read of its own.
  const told = ref.count ?? (ref.kind === 'playlist' ? useMusicLists.getState().lists.find((l) => l.id === ref.id)?.count : null);
  const count = typeof told === 'number' && Number.isFinite(told) && told > 0 ? Math.floor(told) : null;
  // Inside the Library the page is drawn there: the card behind stays as it is.
  if (from !== 'library') {
    watch.setTab('watch');
    usePlaceStore.getState().setActive('unwind');
    // The playlist editor and the follow view give the card up, as they do for a channel page.
    useOwnLists.getState().setOpen(null);
    setFollow(false);
  }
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

/** The Watch card is drawn: it starts from the default list, unless a songs page was just opened for it. */
export function startWatchCard(): void {
  if (!arriving) return resetWatchSearch();
  // Let go a moment later: a development build runs the card's first effects twice.
  setTimeout(() => (arriving = false), 0);
}

/** The Library is closing: a channel or songs page inside it ends with it, and the Library gives the focus back itself. */
export function endLibraryPages(): void {
  if (useWatchSearch.getState().page?.from === 'library') useWatchSearch.setState({ page: null });
  if (useWatchSearch.getState().songs?.from !== 'library') return;
  opening += 1;
  useWatchSearch.setState({ songs: null });
  useSongRows.setState(blank(null), true);
}

/** Leave the songs page for what it opened over: the results (they put their own scroll and focus back), the channel page or the list. */
export function closeSongs(): void {
  const { songs } = useWatchSearch.getState();
  if (!songs) return;
  opening += 1;
  useWatchSearch.setState({ songs: null });
  useSongRows.setState(blank(null), true);
  if (songs.from !== 'results' && songs.opener) {
    const { opener, from } = songs;
    // A row that is no longer shown (filtered out, or only in the Library) leaves the focus on the list's first row, never on the page.
    setTimeout(() => {
      // The card behind the Library may hold the same row: the focus stays in the Library.
      const lib = from === 'library' ? document.querySelector<HTMLElement>('.lib') : null;
      const to = lib ? (openerEl(opener, lib) ?? lib.querySelector<HTMLElement>('.lib-filter')) : (openerEl(opener) ?? document.querySelector<HTMLElement>('.w-card .w-play, .w-card .w-paste'));
      // A chevron in the Library's list and small views is only drawn while its row is hovered or holds the focus: the row's name first, then the chevron.
      if (lib && to) to.closest('.w-row')?.querySelector<HTMLElement>('.w-play')?.focus({ preventScroll: true });
      to?.focus({ preventScroll: lib !== null });
      // Nothing there could take it (a row that cannot play during a call): the panel does, so Escape still closes the Library.
      if (lib && !lib.contains(document.activeElement)) lib.focus({ preventScroll: true });
    }, 0);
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
  arriving = false;
  useSongRows.setState(blank(null), true);
  useWatchSearch.setState({ songs: null });
}
