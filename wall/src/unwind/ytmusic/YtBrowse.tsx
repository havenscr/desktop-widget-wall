import { useEffect, useMemo, useRef } from 'react';
import { IconArrowLeft, IconBookmark, IconBrandYoutube, IconArrowsShuffle, IconDisc, IconHeart, IconListDetails, IconListNumbers, IconMusic, IconPlayerPlayFilled, IconPlaylist, IconSearch, IconSparkles } from '@tabler/icons-react';
import type { YtmKind, YtPlaylist, YtVideo } from '../../music/youtube';
import { useWatchStore } from '../watch/store';
import { tip } from '../../ui/HoverTip';
import { useVisible } from '../../ui/useVisible';
import { LibraryRow, type Place } from '../music/LibraryRow';
import { CloseSearch, InHeader, SearchIcon, escapeCloses, useHeaderSearch, useSearchDraft } from '../music/HeaderSearch';
import { SearchChips, type SearchChip } from '../music/SearchResults';
import { YtmLine, YtmTag } from '../watch/WatchSearch';
import { rowLine, shelfLine, useYtmResult, useYtmSearch } from './ytmSearchStore';
import { libraryMenuOpen } from '../watch/libraryMenuModel';
import { libraryHandlers } from '../watch/libraryOpen';
import { MAX_PAGES, PAGE_SIZE, SEARCH_TIP, SPENT_LINE, devSearchKnob, nearEnd, searchSpent, searchWords, searchesLine, sortVideos, videosLine, wordsKey } from './model';
import { Discover } from './Discover';
import { ASK_EVERY_MS, loadDue, useDiscover } from './discoverStore';
import { loadForYou } from './forYouStore';
import { SavedTab } from './SavedTab';
import { LIKED_LINE, PLAYLISTS_LINE } from './musicLists';
import { UpNextList } from './UpNextList';
import { playFrom } from './queue';
import { useYoutubeStatus } from './status';
import { YtSongs } from './YtSongs';
import { YtSortButton } from './YtSort';
import { backName, clearSearch, closePlaylist, libraryMounted, libraryVisible, loadList, loadPlaylistHits, openPlaylist, pickChip, pickSort, retryList, runSearch, searchesBack, setTab, startReads, useYtLibrary, type Loaded, type YtChip, type YtTab } from './store';
import { RowSkeletons, TileSkeletons, YtEmpty, YtRows, YtState, YtThumb, gridKey, LONG_TITLE } from './YtParts';

const PLACES: readonly Place<YtTab>[] = [
  { id: 'discover', label: 'Discover', icon: <IconSparkles size={18} stroke={1.8} aria-hidden="true" /> },
  { id: 'saved', label: 'Saved', icon: <IconBookmark size={18} stroke={1.8} aria-hidden="true" /> },
  { id: 'playlists', label: 'My playlists', icon: <IconPlaylist size={18} stroke={1.8} aria-hidden="true" /> },
  { id: 'liked', label: 'Liked', icon: <IconHeart size={18} stroke={1.8} aria-hidden="true" /> },
  { id: 'upnext', label: 'Up next', icon: <IconListNumbers size={18} stroke={1.8} aria-hidden="true" /> },
];
export const CHIP_ICONS = {
  ytmusic: <IconBrandYoutube size={18} stroke={1.8} aria-hidden="true" />,
  albums: <IconDisc size={18} stroke={1.8} aria-hidden="true" />,
  playlists: <IconPlaylist size={18} stroke={1.8} aria-hidden="true" />,
  songs: <IconMusic size={18} stroke={1.8} aria-hidden="true" />,
};
const EMPTY_LINE: Record<'playlists' | 'liked', string> = { playlists: 'No playlists yet', liked: 'No liked videos yet' };

/** `line` replaces the video count under a YouTube Music tile ("Playlist \u00b7 YouTube Music \u00b7 75 songs"), and its card says where it came from. */
function PlaylistTile({ p, line, play }: { p: YtPlaylist; line?: string; play?: () => void }) {
  // The right-click menu: Play and Shuffle open the playlist and start it when its first page arrives; then Pin to the left.
  // Signed out (`play` given) nothing can be read through the Data API: a tap plays the list on the wall, the menu has Play and Pin.
  const menu = libraryHandlers({
    entry: { kind: 'playlist', id: p.id, name: p.title, art: p.thumb ?? undefined },
    name: p.title,
    actions: () =>
      play
        ? [{ id: 'play', label: 'Play', icon: <IconPlayerPlayFilled size={20} aria-hidden="true" />, run: play }]
        : [
            { id: 'play', label: 'Play', icon: <IconPlayerPlayFilled size={20} aria-hidden="true" />, run: () => openPlaylist(p, 'play') },
            { id: 'shuffle', label: 'Shuffle', icon: <IconArrowsShuffle size={20} aria-hidden="true" />, run: () => openPlaylist(p, 'shuffle') },
            { id: 'videos', label: 'Videos', icon: <IconListDetails size={20} aria-hidden="true" />, run: () => openPlaylist(p) },
          ],
  });
  const card = tip(() => (
    <div className="sp-tipline">
      <b>{p.title}</b>
      <span>{line ?? videosLine(p.count)}</span>
      {line ? <span>From YouTube Music search</span> : null}
      <span>{play ? 'Click to play it on the wall' : 'Click to see its videos'}</span>
    </div>
  ));
  return (
    <div className="sp-tilebox">
      <button
        type="button"
        className="sp-tile yt-tile"
        onKeyDown={(e) => {
          if (!menu.onMenuKey(e)) gridKey(e);
        }}
        onContextMenu={menu.onContextMenu}
        {...card}
        // The card does not come back while a library menu is open.
        onMouseEnter={(e) => (libraryMenuOpen() ? undefined : card.onMouseEnter(e))}
        onFocus={(e) => (libraryMenuOpen() ? undefined : card.onFocus(e))}
        onClick={() => (play ? play() : openPlaylist(p))}
      >
        <YtThumb src={p.thumb} className="sp-tilecover yt-cover" />
        <span className={`sp-tname2${p.title.length > LONG_TITLE ? ' long' : ''}`}>{p.title}</span>
        <span className="sp-tline yt-count">{line ?? videosLine(p.count)}</span>
      </button>
    </div>
  );
}

/** The YT Music and Albums chips: YouTube Music search's tiles (opened, played and pinned as any playlist), or its stated line. */
export function YtmChipResults({ kind, query, anon = false }: { kind: YtmKind; query: string; anon?: boolean }) {
  const mine = useYtmResult(query, kind, 'listen');
  const health = useYtmSearch((s) => s.health);
  if (!mine || mine.status === 'loading') return <YtEmpty text="Looking on YouTube Music" />;
  const status = mine.status === 'ok' && mine.items.length === 0 ? 'empty' : mine.status;
  const line = shelfLine(status, health);
  if (line)
    return (
      <div className="ytm-chipline" data-state={status}>
        <YtmTag />
        <YtmLine status={status} line={line} />
      </div>
    );
  return (
    <>
      <div className="ytm-chiphead">
        <YtmTag />
      </div>
      <div className="yt-grid">
        {mine.items.map((r) => (
          <PlaylistTile key={r.id} p={{ id: r.id, title: r.title, count: r.count ?? 0, thumb: r.thumb }} line={rowLine(r)} play={anon ? () => void useWatchStore.getState().playPinned({ kind: 'playlist', id: r.id }, r.title) : undefined} />
        ))}
      </div>
    </>
  );
}

/** What stands under a list: a failed next page with its Retry, or the cap. */
function ListFoot({ cur, name }: { cur: Loaded<unknown>; name: 'playlists' | 'liked' }) {
  if (cur.problem) return <YtState problem={cur.problem} onRetry={() => retryList(name)} />;
  if (cur.next && cur.pages >= MAX_PAGES) return <div className="yt-cap">Showing the first {(MAX_PAGES * PAGE_SIZE).toLocaleString('en-US')}</div>;
  return null;
}

/**
 * The library on the YouTube side: one row with the tabs Discover, Saved, My playlists, Liked and Up next and the search
 * icon, and under it the tab. My playlists shows the owner's playlists as tiles (four columns at rest, five tall), or his liked videos
 * or the answer to a search as rows. A tile opens its videos. Search runs on Enter only, never on
 * typing (each search that is not repeated spends one of about 100 a day). A row of Liked or of the search
 * answer plays from that row on the wall (see `queue.ts`).
 */
export function YtBrowse({ tall }: { tall: boolean }) {
  const tab = useYtLibrary((s) => s.tab);
  const lists = useYtLibrary((s) => (s.tab === 'discover' || s.tab === 'saved' || s.tab === 'upnext' ? s.playlists : s[s.tab]));
  const opened = useYtLibrary((s) => s.opened);
  const query = useYtLibrary((s) => s.query);
  const found = useYtLibrary((s) => s.found);
  const chip = useYtLibrary((s) => s.chip);
  const sort = useYtLibrary((s) => s.sort);
  const plHits = useYtLibrary((s) => s.playlistHits);
  const quotaSaid = useYtLibrary((s) => s.searchQuota);
  const left = useYoutubeStatus((s) => s.status?.searchesLeft ?? null);
  const { text, setText, takeTransfer } = useSearchDraft(query);
  // The library tells the store when it is on screen: nothing is read while the page is hidden or after the
  // side is gone, and what is waiting is read once it shows. What is loaded stays across the tall view
  // opening and closing (Refresh is the way to read again); only a list older than Rust keeps it is read.
  const visible = useVisible();
  useEffect(() => libraryMounted(), []);
  const knobRun = useRef(false);
  useEffect(() => {
    libraryVisible(visible);
    if (!visible) return;
    startReads();
    const knob = knobRun.current ? null : devSearchKnob();
    knobRun.current = true;
    if (knob) void runSearch(knob);
  }, [visible]);
  // Arriving from the other service: its latest words are searched here now (never while this side was away), and an
  // answer to older words does not come back. Must stay after `libraryMounted`.
  useEffect(() => {
    const transferred = takeTransfer();
    if (transferred === null) return;
    const words = searchWords(transferred);
    if (wordsKey(words ?? '') === wordsKey(useYtLibrary.getState().query)) return;
    if (words) void runSearch(words);
    else clearSearch();
    // Only as the library arrives: typing here still waits for Enter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Discover's shelves are read each time its tab shows (a fresh read is kept).
  useEffect(() => {
    if (!visible || tab !== 'discover') return;
    const load = () => void useDiscover.getState().load();
    load();
    void loadForYou();
    const timer = window.setInterval(load, ASK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [visible, tab]);
  // Turned on in Tools while its tab is on screen: read now, not at the next interval (one already under way is kept).
  const due = useDiscover(loadDue);
  useEffect(() => {
    if (due && visible && tab === 'discover') void useDiscover.getState().load();
  }, [due, visible, tab]);
  // A search dropped while on screen takes its words with it (words not yet searched stay).
  const lastQuery = useRef(query);
  useEffect(() => {
    if (query === '' && lastQuery.current !== '') setText('');
    lastQuery.current = query;
  }, [query]);
  useEffect(() => {
    if (typeof left === 'number' && left > 0) searchesBack();
  }, [left]);
  // The answer in the order picked: only reordered, the answer itself and the search are untouched.
  const ordered = useMemo(() => sortVideos(found?.items ?? [], sort), [found?.items, sort]);
  const spent = searchSpent(left, quotaSaid);
  const line = searchesLine(left);

  const searching = query !== '';
  // Closing the search drops the words and the answer, and the tabs come back at the place they were.
  const search = useHeaderSearch(() => {
    setText('');
    if (query !== '') setTab(tab);
  }, query !== '' || text !== '');
  // A playlist opened in the resting card takes the whole card: an empty field closes so Back does not bring a stale one.
  // (A field holding a search stays: Back returns to its answer.)
  const closeSearch = search.close;
  const backBtn = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    // Read fresh: arriving with new words has just left the playlist.
    const now = useYtLibrary.getState();
    if (now.opened && !tall && search.open && !now.query) closeSearch(false);
    // The tile or field that had focus is gone: focus lands on Back, never on the page.
    if (opened && !tall && (document.activeElement === document.body || document.activeElement === null)) backBtn.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, tall]);
  const field = (
    <label className={`hd-item sp-search yt-search${spent ? ' spent' : ''}`} {...(line || spent ? tip(SEARCH_TIP) : {})}>
      <IconSearch size={20} stroke={1.8} aria-hidden="true" />
      <input
        ref={search.input}
        type="search"
        value={text}
        maxLength={100}
        placeholder={spent ? 'Search YT Music and Albums' : 'Search YouTube Music'}
        aria-label={spent ? `Search YT Music and Albums. ${SPENT_LINE}` : 'Search YouTube Music'}
        // Emptying the field is clearing it: the tabs come back.
        onChange={(e) => (e.target.value === '' ? search.close() : setText(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void runSearch(text);
          else escapeCloses(search.close)(e);
        }}
      />
      {spent ? <span className="yt-spent">Songs used up</span> : null}
      {line && !spent ? <span className="yt-left">{line}</span> : null}
      <CloseSearch onClose={search.close} />
    </label>
  );
  const plWords = plHits && plHits.key === wordsKey(query) ? plHits : null;
  const row = searching ? (
    <SearchChips value={chip} counts={{ songs: found?.loaded && !found.problem ? found.items.length : undefined, playlists: plWords && !plWords.loading && !plWords.problem ? plWords.items.length : undefined }} kinds={['ytmusic', 'playlists', 'albums', 'songs']} icons={CHIP_ICONS} extra={chip === 'playlists' || chip === 'ytmusic' || chip === 'albums' ? null : <YtSortButton value={sort} onPick={pickSort} />} onPick={(c: SearchChip) => pickChip(c as YtChip)} onLeave={search.close} />
  ) : null;

  // A playlist opened: tall keeps the bar above it, at rest it takes the card (Back, name, Refresh).
  let main;
  if (opened) main = <YtSongs tall={tall} />;
  else if (searching) {
    main = (
      <div className="yt-main">
        <div className="yt-scroll yt-rowscroll" tabIndex={0} role="region" aria-label="Search results">
          {chip === 'ytmusic' || chip === 'albums' ? (
            <YtmChipResults kind={chip === 'ytmusic' ? 'featured' : 'albums'} query={query} />
          ) : chip === 'playlists' ? (
            !plWords || plWords.loading ? (
              <YtEmpty text="Looking for playlists" />
            ) : plWords.problem ? (
              <YtState problem={plWords.problem} onRetry={() => void loadPlaylistHits(true)} />
            ) : plWords.items.length === 0 ? (
              <YtEmpty text="No playlists found. Try other words." />
            ) : (
              <div className="yt-grid">
                {plWords.items.map((p) => (
                  <PlaylistTile key={p.id} p={p} />
                ))}
              </div>
            )
          ) : found?.problem ? (
            <YtState problem={found.problem} onRetry={() => void runSearch(query)} />
          ) : !found || found.loading || !found.loaded ? (
            <RowSkeletons count={8} />
          ) : found.items.length === 0 ? (
            <YtEmpty text="Nothing found. Try other words." />
          ) : (
            <YtRows rich items={ordered} list={{ list: 'found', query }} onPlay={(i) => playFrom(ordered, i, { list: 'found', query })} />
          )}
        </div>
      </div>
    );
  } else if (tab === 'discover') {
    main = <Discover tall={tall} />;
  } else if (tab === 'saved') {
    main = <SavedTab visible={visible} />;
  } else if (tab === 'upnext') {
    main = <UpNextList />;
  } else {
    const first = lists.items.length === 0;
    const body = lists.problem && first ? (
      <YtState problem={lists.problem} onRetry={() => void loadList(tab)} />
    ) : !lists.loaded && first ? (
      tab === 'playlists' ? <TileSkeletons count={tall ? 10 : 8} /> : <RowSkeletons count={8} />
    ) : lists.loaded && first && !lists.loading ? (
      <YtEmpty text={EMPTY_LINE[tab]} />
    ) : first ? (
      tab === 'playlists' ? <TileSkeletons count={tall ? 10 : 8} /> : <RowSkeletons count={8} />
    ) : tab === 'playlists' ? (
      <>
        <div className="yt-grid">
          {(lists.items as YtPlaylist[]).map((p) => (
            <PlaylistTile key={p.id} p={p} />
          ))}
        </div>
        <ListFoot cur={lists} name="playlists" />
      </>
    ) : (
      <YtRows items={lists.items as YtVideo[]} list={{ list: 'liked' }} onPlay={(i) => playFrom(lists.items as YtVideo[], i, { list: 'liked' })} foot={<ListFoot cur={lists} name="liked" />} />
    );
    main = (
      <div
        className={`yt-scroll${tab === 'liked' ? ' yt-rowscroll' : ''}`}
        {...(tab === 'liked' ? { tabIndex: 0, role: 'region', 'aria-label': 'Liked videos' } : {})}
        onScroll={(e) => {
          if (lists.next && !lists.loading && !lists.problem && nearEnd(e)) void loadList(tab, true);
        }}
      >
        <p className="yt-tabline">{tab === 'playlists' ? PLAYLISTS_LINE : LIKED_LINE}</p>
        {body}
      </div>
    );
  }
  return (
    <div className="yt-lib" data-tall={tall ? 'true' : 'false'}>
      {opened && !tall ? (
        <InHeader at="tabs">
          <button ref={backBtn} type="button" className="hd-item sp-sbtn" aria-label="Close playlist" {...tip(`Back to ${backName(!!opened.music, tab)}`)} onClick={closePlaylist}>
            <IconArrowLeft size={20} stroke={1.8} aria-hidden="true" />
          </button>
        </InHeader>
      ) : (
        <>
          <InHeader at="tabs">{search.open ? field : <LibraryRow label="Your YouTube library" places={PLACES} value={tab} onPick={setTab} />}</InHeader>
          <InHeader at="end">{search.open ? null : <SearchIcon what="YouTube Music" search={search} />}</InHeader>
        </>
      )}
      {opened && !tall ? null : row}
      {main}
    </div>
  );
}
