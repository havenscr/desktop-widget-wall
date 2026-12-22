import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { IconArrowLeft, IconArrowsShuffle, IconBrandYoutube, IconPlayerPlayFilled, IconPlaylist, IconRefresh } from '@tabler/icons-react';
import type { YtVideo } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { tip } from '../../ui/HoverTip';
import { PlayingBars } from '../spotify/Tile';
import { MAX_PAGES, PAGE_SIZE, failedReason, lengthText, nearEnd, readTime, rowTip, rowWords, safeThumb, songsLine, videosLine } from '../ytmusic/model';
import { kindOf } from '../ytmusic/musicLists';
import { failedWords, useYtQueue, validVideoId } from '../ytmusic/queue';
import { RowSkeletons, YtEmpty, YtState, YtThumb } from '../ytmusic/YtParts';
import { useLibraryMenu } from './libraryMenuModel';
import { openInBrowser, openMusicList } from './openInBrowser';
import { useOwnLists } from './ownLists';
import { setFollow, useOwnView } from './ownPlay';
import { PinButton } from './PinButton';
import { LookCover, PlaylistCover } from './PlaylistCover';
import { ownThumb } from './OwnParts';
import { usePlaylistNow } from './playlistNow';
import { isMusicList } from './saved';
import { useWatchSearch, type SongsPageRef } from './searchStore';
import { indexOfSong, listInFrame, playList, playOwnList, playOwnSong, playSong, useSongJump } from './songJump';
import { closeSongs, readSongs, retrySongs, useSongRows } from './songsOpen';
import { useWatchStore } from './store';

/** What a pressed row says while the player's own list does not hold its song. */
export const MISSING_WORDS = 'Not in the player';
const CALL_TIP = 'Video waits until the call ends';
/** Play's and Shuffle's cards. A playlist made on the wall keeps its shuffle switch, and Play follows it. */
const PLAY_TIP = 'Play it on the wall from the top';
const PLAY_MIXED_TIP = 'Play it on the wall in a random order: shuffle is on for this playlist';
const SHUFFLE_TIP = 'Play it in a random order';
const SHUFFLE_KEEPS_TIP = 'Play it in a random order, and keep shuffle on for this playlist';
const NONE_TIP = 'None of these videos plays outside YouTube';
/** The cards open beside the card (or the Library, when the page is in it), so they never cover a row. */
const OUTSIDE = { beside: '.w-card, .lib' } as const;
const NO_ROWS: YtVideo[] = [];

/** "41 videos", or "50+ videos" while only the first pages are counted; no number before a read has answered (`known`). */
function countLine(count: number, more: boolean, music: boolean, known: boolean): string {
  if (count === 0) return music ? 'YouTube Music' : more || !known ? 'YouTube' : videosLine(0);
  const line = music ? `YouTube Music · ${songsLine(count)}` : videosLine(count);
  return more ? line.replace(/(\d) (songs?|videos?)$/, '$1+ $2') : line;
}

/** The row that plays: the player's own song by its id, never by its place in the list. -1 when the playlist is not on. */
function usePlayingRow(page: SongsPageRef, rows: readonly YtVideo[]): number {
  const key = `playlist:${page.id}`;
  const on = useWatchStore((s) => page.kind === 'playlist' && listInFrame(s, key));
  const index = useWatchStore((s) => s.report.index);
  const ids = usePlaylistNow((s) => (s.key === key ? s.ids : null));
  const own = useOwnView();
  const video = page.kind === 'own' ? (own?.listId === page.id ? own.videoId : null) : on ? (ids?.[index] ?? null) : null;
  return video ? indexOfSong(rows.map((r) => r.id), video, page.kind === 'own' ? 0 : index) : -1;
}

/**
 * The songs of one playlist or album inside the Watch card (drawing 1B), opened by `openList` from a row's chevron, a menu, a
 * result, a Discover cover or the now-playing line. The card widens to the left to 833 px, the width of Listen's tall card, and the video
 * stays in view beside it. Left: the way back, the cover (the owner's own look first), the name and count, Play, Shuffle and Pin, then Refresh
 * and Open in YouTube. Right: the rows, 50 at a time as they scroll. A pressed row plays the playlist from that song
 * (`songJump.ts`). A playlist made on the wall has the same page from the wall's own store, with no YouTube buttons.
 */
export function SongsPage({ page }: { page: SongsPageRef }) {
  const { id, name } = page;
  const own = page.kind === 'own';
  const music = !own && isMusicList(id);
  const read = useSongRows();
  const ownItems = useOwnLists((s) => (own ? s.lists[id]?.items : undefined));
  const rows = useMemo<YtVideo[]>(
    () =>
      !own
        ? read.id === id
          ? read.items
          : NO_ROWS
        : (ownItems ?? []).map((v) => ({ id: v.id, title: v.title ?? 'YouTube video', channel: v.channel ?? '', seconds: v.seconds ?? 0, thumb: ownThumb.url(v.id), playable: 'yes' as const })),
    [own, id, read.id, read.items, ownItems],
  );
  const mixed = useOwnLists((s) => own && s.lists[id]?.shuffle === true);
  const look = useWatchStore((s) => s.saved.find((i) => i.kind === page.kind && i.id === id)?.look);
  const failed = useYtQueue((s) => s.failed);
  const missing = useSongJump((s) => (s.missing?.key === `playlist:${id}` && !own ? s.missing : null));
  const paused = useWatchStore((s) => s.paused || s.needsClick);
  const inFrame = useWatchStore((s) => !own && listInFrame(s, `playlist:${id}`));
  const ownOn = useOwnView()?.listId === id;
  const wait = useSignalStore((s) => s.call !== null) && !(own ? ownOn : inFrame);
  const nowAt = usePlayingRow(page, rows);
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [openFailed, setOpenFailed] = useState(false);
  const failTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(failTimer.current), []);
  // The page takes the focus as it opens, so Escape and Tab start here.
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);

  const playable = (v: YtVideo) => v.playable === 'yes' && validVideoId(v.id) && !failed.has(v.id);
  const loaded = own || read.loaded;
  const first = rows.length === 0;
  const more = !own && !!read.next;
  const ready = more && !read.loading && !read.problem && read.pages < MAX_PAGES;
  // Rows that do not fill the page (a list that repeats its songs is shown without the repeats) cannot be scrolled, so nothing
  // would ever ask for the next page: it is read here, one at a time, until the rows can scroll. Not before the page has a size,
  // and again when that size changes. With no rows yet there is nothing to measure (the grey placeholder rows do scroll): it reads on.
  useEffect(() => {
    const el = scroller.current;
    if (!ready || !el) return;
    const fill = () => {
      if (first || (el.clientHeight > 0 && el.scrollHeight <= el.clientHeight)) void readSongs(true);
    };
    fill();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fill);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready, first, read.pages]);
  const none = loaded && !read.loading && !read.problem && !rows.some(playable) && !more;
  const off = none || wait;
  const playTip = wait ? CALL_TIP : none ? NONE_TIP : null;
  const inLibrary = useWatchSearch((s) => (s.page?.from === 'library' ? 'Channel' : s.open ? 'Results' : 'Library'));
  const backTo = page.from === 'results' ? 'Results' : page.from === 'channel' ? 'Channel' : page.from === 'library' ? inLibrary : 'Watch list';
  const count = own ? rows.length : (page.count ?? rows.length);
  const line = `${countLine(count, !own && page.count === null && more, music, loaded && !read.problem)}${mixed ? ' · Shuffle is on' : ''}`;
  const art = safeThumb(page.cover) ? page.cover : null;
  const thumbs = rows.flatMap((v) => safeThumb(v.thumb) ?? []);
  const pinArt = (music ? art : null) ?? undefined;

  const openOutside = async () => {
    setOpenFailed(false);
    clearTimeout(failTimer.current);
    // The id passed the wall's own check when the page opened, and passes it again before the browser is asked.
    const ok = await (music ? openMusicList(id) : openInBrowser({ kind: 'playlist', id }));
    if (ok) return;
    setOpenFailed(true);
    failTimer.current = setTimeout(() => setOpenFailed(false), 5000);
  };
  // A wall-made playlist that starts turns the card to its follow view, which would take the Library down with the list.
  const stay = () => page.from === 'library' && setFollow(false);
  const play = (shuffle: boolean) => {
    if (off) return;
    if (own) {
      playOwnList(id, shuffle);
      stay();
    } else playList(id, name, shuffle);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // A menu of this card closes first. One open anywhere else on the wall is not this page's to wait for.
    const card = root.current?.closest('.w-card, .lib') ?? root.current;
    const from = useLibraryMenu.getState().open?.source;
    if (card?.querySelector('.w-pop, .u-pin-menu') || (from && card?.contains(from))) return;
    e.preventDefault();
    e.stopPropagation();
    closeSongs();
  };

  const row = (v: YtVideo, i: number) => {
    const gone = failed.get(v.id);
    const bad = v.playable === 'yes' && !validVideoId(v.id);
    const words = gone ? failedWords(gone) : bad ? 'Not available' : rowWords(v.playable);
    const lost = missing !== null && missing.video === v.id && missing.place === i;
    const on = i === nowAt;
    const why = gone ? failedReason(gone) : bad ? 'This video cannot be played here: YouTube gave it an address the wall cannot use.' : lost ? "The player's own copy of this playlist does not have this song. What plays goes on." : wait ? CALL_TIP : null;
    const lines = rowTip(v, why);
    const card = tip(
      <div className="sp-tipline">
        <b>{lines[0]}</b>
        {lines.slice(1).map((l, n) => (
          <span key={n}>{l}</span>
        ))}
      </div>,
      OUTSIDE,
    );
    const cells = (
      <>
        <span className="yt-n">
          {on && !paused ? (
            <PlayingBars />
          ) : (
            <>
              <span className="yt-num">{i + 1}</span>
              {!words && !on && !wait ? <IconPlayerPlayFilled className="sp-hov" size={16} aria-hidden="true" /> : null}
            </>
          )}
        </span>
        <span className="yt-title">{v.title}</span>
        <span className="yt-chan">{v.channel}</span>
        <span className="yt-len">{words ?? (lost ? MISSING_WORDS : lengthText(v.seconds))}</span>
      </>
    );
    return (
      <li key={`${v.id}-${i}`} className={`yt-row${words ? ' off' : ''}${lost ? ' lost' : ''}${on ? ' on' : ''}`} data-playable={words ? 'no' : 'yes'}>
        {words ? (
          <div className="yt-cells" {...card}>
            {cells}
          </div>
        ) : (
          <button
            type="button"
            className="yt-play yt-cells"
            aria-disabled={wait || undefined}
            aria-current={on ? 'true' : undefined}
            aria-label={[`Play ${v.title}`, v.channel, lengthText(v.seconds)].filter(Boolean).join(', ')}
            {...card}
            onClick={() => {
              if (wait) return;
              if (own) {
                playOwnSong(id, v.id);
                stay();
              } else playSong(id, name, v.id, i);
            }}
          >
            {cells}
          </button>
        )}
      </li>
    );
  };

  const glyph = <IconPlaylist size={56} stroke={1.5} aria-hidden="true" />;
  return (
    <div ref={root} className="w-songspage sp-songs yt-songs tall" role="region" aria-label={`Songs in ${name}`} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="sp-shead">
        <span className="sp-backrow">
          <button type="button" className="sp-back" aria-label={`Back to ${backTo}`} {...tip('Back (Escape). What plays goes on.', OUTSIDE)} onClick={closeSongs}>
            <IconArrowLeft size={20} stroke={2} aria-hidden="true" />
          </button>
          <button type="button" className="sp-backlabel" tabIndex={-1} aria-hidden="true" onClick={closeSongs}>
            {backTo}
          </button>
        </span>
        {look ? (
          <LookCover look={look} size={96} className="sp-cover yt-songthumb w-songcover" />
        ) : music ? (
          <YtThumb src={art ?? thumbs[0] ?? null} className="yt-songthumb square" />
        ) : (
          <span className="sp-cover yt-songthumb w-songcover">
            <PlaylistCover data={{ thumbs: thumbs.length > 0 ? thumbs : art ? [art] : [], count: null }} glyph={glyph} badge={false} />
          </span>
        )}
        <span className="sp-text">
          <span className="sp-kick">{!own && kindOf(id) === 'album' ? 'Album' : 'Playlist'}</span>
          <span className="sp-name" {...tip(name, OUTSIDE)}>
            {name}
          </span>
          <span className="sp-line">{line}</span>
        </span>
        <span className="yt-shactions">
          <span className="yt-playbtns">
            <button type="button" className="sp-btn fill big yt-playall" aria-disabled={off} data-disabled={off ? '' : undefined} {...tip(playTip ?? (mixed ? PLAY_MIXED_TIP : PLAY_TIP), OUTSIDE)} onClick={() => play(false)}>
              <IconPlayerPlayFilled size={18} aria-hidden="true" />
              Play
            </button>
            <button type="button" className="sp-btn plain big yt-shuffle" aria-disabled={off} data-disabled={off ? '' : undefined} {...tip(playTip ?? (own && !mixed ? SHUFFLE_KEEPS_TIP : SHUFFLE_TIP), OUTSIDE)} onClick={() => play(true)}>
              <IconArrowsShuffle size={18} aria-hidden="true" />
              Shuffle
            </button>
            {own ? null : <PinButton entry={{ kind: 'playlist', id, name, art: pinArt }} name={name} className="sp-btn plain big yt-pin" icon cannotLine="This playlist cannot be pinned." />}
          </span>
          {own ? null : (
            <span className="yt-refreshrow">
              <button
                type="button"
                className="u-rd sm yt-refresh"
                aria-label="Refresh"
                disabled={read.loading}
                {...tip(read.readAt ? `Reads this playlist from YouTube again. Last read at ${readTime(read.readAt)}` : 'Reads this playlist from YouTube again', OUTSIDE)}
                onClick={() => void readSongs(false, true)}
              >
                <IconRefresh size={22} stroke={1.8} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="u-rd sm yt-openyt"
                aria-label={music ? 'Open in YouTube Music' : 'Open in YouTube'}
                {...tip(openFailed ? 'Could not open the browser' : music ? 'Open in YouTube Music' : 'Open in YouTube', OUTSIDE)}
                onClick={() => void openOutside()}
              >
                <IconBrandYoutube size={22} stroke={1.8} aria-hidden="true" />
              </button>
            </span>
          )}
        </span>
      </div>
      <div ref={scroller} className="yt-scroll yt-rowscroll" tabIndex={0} role="region" aria-label={`Songs of ${name}`} onScroll={(e) => (ready && nearEnd(e) ? void readSongs(true) : undefined)}>
        {first && read.problem && !own ? (
          <YtState problem={read.problem} onRetry={retrySongs} onBack={closeSongs} />
        ) : first && (!loaded || (more && read.pages < MAX_PAGES)) ? (
          <RowSkeletons count={12} />
        ) : first ? (
          <YtEmpty text="No videos in this playlist." />
        ) : (
          <>
            <ol className="yt-list">{rows.map(row)}</ol>
            {own ? null : read.problem ? <YtState problem={read.problem} onRetry={retrySongs} onBack={closeSongs} /> : more && read.pages >= MAX_PAGES ? <div className="yt-cap">Showing the first {(MAX_PAGES * PAGE_SIZE).toLocaleString('en-US')}</div> : null}
          </>
        )}
      </div>
      <span className="u-sr-only" role="status">
        {openFailed ? 'Could not open the browser' : missing ? 'That song is not in the player. What plays goes on.' : ''}
      </span>
    </div>
  );
}
