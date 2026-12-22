import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { IconAlertTriangle, IconBell, IconChevronRight, IconGridDots, IconLayoutGrid, IconLayoutSidebarRightCollapse, IconLayoutSidebarRightExpand, IconBrandYoutube, IconCheck, IconPlayerPlayFilled, IconPlaylistAdd, IconPlus } from '@tabler/icons-react';
import type { YtChannel, YtFoundPlaylist, YtVideo } from '../../music/youtube';
import { tip } from '../../ui/HoverTip';
import { useSignalStore } from '../../signals/store';
import { PLAY_TIP, compactCount, lengthText, rowReason, rowThumb, rowWords, sortVideos, videosLine } from '../ytmusic/model';
import { validVideoId } from '../ytmusic/queue';
import { useYoutubeStatus } from '../ytmusic/status';
import { YtEmpty, YtState, YtThumb, ownVideo } from '../ytmusic/YtParts';
import { YtSortButton } from '../ytmusic/YtSort';
import { openInBrowser } from './openInBrowser';
import { libraryHandlers } from './libraryOpen';
import { AddMenu } from './AddToPlaylist';
import { PlaylistMenu } from './PlaylistMenu';
import { isSaved, pinSearched, toggleSaved } from './searchPin';
import { ADD_ERRORS, MAX_SAVED } from './saved';
import { openChannelPage, openerEl, resetWatchSearch, pickView, pickWatchSort, pickWide, runWatchSearch, takeBack, useWatchSearch, type SearchView } from './searchStore';
import { validId } from './links';
import { useWatchStore } from './store';
import { SongsButton } from './SongsButton';
import { ChannelFace } from './ChannelRow';
import type { SavedItem } from './saved';
import { useToolsStore } from '../../tools/store';
import { rowLine, shelfLine, shelfRows, useYtmResult, useYtmSearch, type YtmResult } from '../ytmusic/ytmSearchStore';
import type { YtmRow } from '../../music/youtube';

/** The most found playlists shown (two tiles, one row). */
export const SHOWN_LISTS = 2;
/** The YouTube Music tiles on the wide panel when no playlists were found to sit beside them (four tiles, one row). */
export const SHOWN_WIDE = 4;
/** The tips of Follow and the playlist tiles open beside the card, so they never cover the channel line or a heading. */
const OUTSIDE = { beside: '.w-card' } as const;

/** "Channel · 1.2M subscribers · 340 videos"; a hidden or missing count is left out. */
export function channelFacts(c: Pick<YtChannel, 'subscribers' | 'videos'>): string {
  const n = (v: number | null, one: string, many: string) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? `${compactCount(v)} ${v === 1 ? one : many}` : '');
  return ['Channel', n(c.subscribers, 'subscriber', 'subscribers'), n(c.videos, 'video', 'videos')].filter(Boolean).join(' · ');
}

/**
 * Follow saves the channel to the Watch list (its new uploads then show there); it reads Following with a check while saved,
 * and a second tap stops following. On the found channel's card and on the channel page.
 */
export function FollowButton({ channel, onRefused, className = '' }: { channel: Pick<YtChannel, 'id' | 'title' | 'pic'>; onRefused: (text: string | null) => void; className?: string }) {
  const following = useWatchStore((s) => s.saved.some((i) => i.kind === 'channel' && i.id === channel.id));
  const toggle = () => {
    const st = useWatchStore.getState();
    if (following) {
      st.remove(`channel:${channel.id}`);
      onRefused(null);
    } else onRefused(st.addChannel(channel));
  };
  return (
    <button type="button" className={`wsc-follow${following ? ' on' : ''}${className ? ` ${className}` : ''}`} aria-pressed={following} aria-label={following ? `Following ${channel.title}` : `Follow ${channel.title}`} {...tip(following ? 'Following: its uploads show in the Watch list. Tap to stop following.' : 'Follow: its new uploads show in the Watch list', OUTSIDE)} onClick={toggle}>
      {following ? <IconCheck size={20} stroke={2} aria-hidden="true" /> : <IconBell size={20} stroke={1.8} aria-hidden="true" />}
      <span>{following ? 'Following' : 'Follow'}</span>
    </button>
  );
}

/** The channel the words found: its face, name and counts, Follow, and the chevron that opens its page in the card. */
function ChannelCard({ channel, onRefused, onOpen }: { channel: YtChannel; onRefused: (text: string | null) => void; onOpen: () => void }) {
  const face = { kind: 'channel', id: channel.id, label: channel.title, ...(channel.pic ? { pic: channel.pic } : {}) } as SavedItem;
  return (
    <div className="wsc">
      <ChannelFace key={channel.id} item={face} />
      <span className="wsc-text">
        <span className="wsc-name">{channel.title}</span>
        {/* The line breaks only between facts, never inside "1.2M subscribers". */}
        <span className="wsc-facts">{channelFacts(channel).split(' · ').map((f) => f.replace(/ /g, '\u00a0')).join(' · ')}</span>
      </span>
      <FollowButton channel={channel} onRefused={onRefused} />
      <button type="button" className="wsc-open" data-opener="card" aria-label={`Open the page of ${channel.title}`} {...tip('Open the channel page', OUTSIDE)} onClick={onOpen}>
        <IconChevronRight size={22} stroke={2} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * A found playlist: its cover with the count over its right part, its title and its channel. A tap plays it on the wall; the
 * plus over the cover's top right corner (its own button beside the play button, never inside it) opens its menu.
 */
function PlaylistTile({ list, on, wait, menuOpen, onMenu }: { list: YtFoundPlaylist; on: boolean; wait: boolean; menuOpen: boolean; onMenu: (anchor: HTMLElement) => void }) {
  return (
    <li className={`wsp-item${on ? ' on' : ''}`}>
      <button
        type="button"
        className="wsp-play"
        aria-disabled={wait || undefined}
        aria-current={on ? 'true' : undefined}
        aria-label={`Play the playlist ${list.title}, ${videosLine(list.count)}`}
        {...tip(wait ? 'Video waits until the call ends' : 'Play this playlist on the wall', OUTSIDE)}
        onClick={() => (wait ? undefined : useWatchStore.getState().playPinned({ kind: 'playlist', id: list.id }, list.title))}
      >
        <span className="wsp-pic">
          <YtThumb src={list.thumb} className="wsp-thumb" />
          <span className="wsp-count" aria-hidden="true">
            <b>{compactCount(list.count)}</b>
            <span>{list.count === 1 ? 'video' : 'videos'}</span>
          </span>
        </span>
        <span className="wsp-title">{list.title}</span>
        <span className="wsp-meta">{list.channel ?? ''}</span>
      </button>
      <SongsButton list={{ kind: 'playlist', id: list.id, cover: list.thumb, count: list.count, opener: `found:${list.id}` }} name={list.title} className="wsp-songs" />
      <button type="button" className="ws-add wsp-add" aria-label={`Save or pin the playlist ${list.title}`} aria-haspopup="menu" aria-expanded={menuOpen} {...tip('Save or pin', OUTSIDE)} onClick={(e) => onMenu(e.currentTarget)}>
        <IconPlus size={20} aria-hidden="true" />
      </button>
    </li>
  );
}

/** The red "YT Music" tag on the shelf heading: these tiles came from YouTube Music search, not the Data API. */
export function YtmTag() {
  return (
    <span className="ytm-tag" {...tip('From YouTube Music search')}>
      <IconBrandYoutube size={16} aria-hidden="true" />
      YT Music
    </span>
  );
}

/** One YouTube Music tile: it plays, pins and adds exactly as a found playlist does (the same calls, the same menu). */
function YtmTile({ row, on, wait, menuOpen, onMenu }: { row: YtmRow; on: boolean; wait: boolean; menuOpen: boolean; onMenu: (anchor: HTMLElement) => void }) {
  const line = rowLine(row);
  return (
    <li className={`wsp-item ytm-item${on ? ' on' : ''}`}>
      <button
        type="button"
        className="wsp-play"
        aria-disabled={wait || undefined}
        aria-current={on ? 'true' : undefined}
        aria-label={`Play the ${row.kind} ${row.title}, ${line}`}
        {...tip(wait ? 'Video waits until the call ends' : `Play this ${row.kind} on the wall. From YouTube Music search`, OUTSIDE)}
        onClick={() => (wait ? undefined : useWatchStore.getState().playPinned({ kind: 'playlist', id: row.id }, row.title))}
      >
        <span className="wsp-pic">
          <YtThumb src={row.thumb} className="wsp-thumb" />
        </span>
        <span className="wsp-title">{row.title}</span>
        <span className="wsp-meta">{line}</span>
      </button>
      <SongsButton list={{ kind: 'playlist', id: row.id, cover: row.thumb, count: row.count, opener: `ytm:${row.id}` }} name={row.title} className="wsp-songs" />
      <button type="button" className="ws-add wsp-add" aria-label={`Save or pin the ${row.kind} ${row.title}`} aria-haspopup="menu" aria-expanded={menuOpen} {...tip('Save or pin', OUTSIDE)} onClick={(e) => onMenu(e.currentTarget)}>
        <IconPlus size={20} aria-hidden="true" />
      </button>
    </li>
  );
}

/**
 * A stated YouTube Music line: its first sentence in bold, the rest under it, and Details in Tools while down or off.
 * Down is drawn amber with the warning sign (vote B2).
 */
export function YtmLine({ status, line }: { status: string; line: string }) {
  const cut = line.indexOf('. ');
  const head = cut < 0 ? line : line.slice(0, cut + 1);
  const rest = cut < 0 ? '' : line.slice(cut + 2);
  const down = status === 'down';
  return (
    <div className={`ytm-line${down ? ' down' : ''}`}>
      {down ? <IconAlertTriangle className="ytm-warn" size={20} stroke={2} aria-hidden="true" /> : null}
      <span className="ytm-text">
        <b>{head}</b>
        {/* A space between the sentences for the text and the screen reader; a flex column draws none. */}
        {rest ? <>{' '}<span>{rest}</span></> : null}
        {down || status === 'off' ? (
          <button type="button" className="ytm-link" onClick={() => useToolsStore.getState().openDrawer('health')}>
            Details in Tools
          </button>
        ) : null}
      </span>
    </div>
  );
}

/**
 * The YouTube Music shelf above Playlists: up to two tiles, or one stated line (down, resting, used up, off, nothing
 * found). Never an empty shelf: `result` is the answer for the words on show, and null is one still on its way.
 */
function YtmShelf({ result, rows, menuId, playingList, inCall, onMenu }: { result: YtmResult | null; rows: YtmRow[]; menuId: string | null; playingList: string | null; inCall: boolean; onMenu: (row: YtmRow, anchor: HTMLElement) => void }) {
  const health = useYtmSearch((s) => s.health);
  const status = !result ? 'loading' : result.status === 'ok' && rows.length === 0 ? 'empty' : result.status;
  const line = shelfLine(status, health);
  return (
    <section className="ws-sec ytm-shelf" aria-label="YouTube Music" data-state={status}>
      <h3 className="ws-h">
        YouTube Music <YtmTag />
      </h3>
      {status === 'loading' ? (
        <YtEmpty text="Searching YouTube Music" />
      ) : line ? (
        <YtmLine status={status} line={line} />
      ) : (
        <ol className="wsp-grid">
          {rows.map((r) => (
            <YtmTile key={r.id} row={r} on={playingList === r.id} wait={inCall && playingList !== r.id} menuOpen={menuId === r.id} onMenu={(anchor) => onMenu(r, anchor)} />
          ))}
        </ol>
      )}
    </section>
  );
}

/** "87 searches left today" (the same allowance as Listen's search); empty while the count is not known. */
export function leftToday(left: number | null | undefined): string {
  if (typeof left !== 'number' || !Number.isFinite(left)) return '';
  const n = Math.max(0, Math.floor(left));
  return `${n} ${n === 1 ? 'search' : 'searches'} left today`;
}

const VIEWS: { id: SearchView; label: string; tip: string; icon: ReactNode }[] = [
  { id: 'large', label: 'Large pictures', tip: 'Large pictures', icon: <IconLayoutGrid size={20} stroke={1.8} aria-hidden="true" /> },
  { id: 'small', label: 'Small pictures', tip: 'Small pictures: more videos at once', icon: <IconGridDots size={20} stroke={1.8} aria-hidden="true" /> },
];

/** How far `e` starts under the top of the results, in the scroll's own px: the stage is drawn scaled, `scrollTop` is not. */
function under(el: HTMLElement, e: Element): number {
  const box = el.getBoundingClientRect();
  const scale = el.offsetWidth > 0 ? box.width / el.offsetWidth : 1;
  return (e.getBoundingClientRect().top - box.top) / (scale || 1);
}

/** Escape goes back to the list, unless a menu is open (it closes first). What had the focus goes with the results, so `onClose` puts it elsewhere first. */
function escapeSearch(e: KeyboardEvent, onClose: () => void) {
  if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.w-pop, .u-lib-menu')) {
    e.preventDefault();
    e.stopPropagation();
    onClose();
  }
}

/**
 * The results' controls, in the card head where the saved list has its own: the sort, the picture size (large or small) and
 * the wide panel's button. They stay in view however far the results are scrolled, and keep their place while a search runs.
 */
export function SearchTools({ onClose }: { onClose: () => void }) {
  const view = useWatchSearch((s) => s.view);
  const sort = useWatchSearch((s) => s.sort);
  const wide = useWatchSearch((s) => s.wide);
  return (
    <div className="ws-tools" onKeyDown={(e) => escapeSearch(e, onClose)}>
      <YtSortButton value={sort} onPick={pickWatchSort} labelled />
      <div className="ws-seg" role="group" aria-label="Picture size">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" className={view === v.id ? 'on' : undefined} aria-pressed={view === v.id} aria-label={v.label} {...tip(v.tip)} onClick={() => pickView(v.id)}>
            {v.icon}
          </button>
        ))}
      </div>
      <button type="button" className={`ws-wide${wide ? ' on' : ''}`} aria-pressed={wide} aria-label="Wide panel" {...tip(wide ? 'Back to the narrow panel' : 'Wide panel: more videos beside each other')} onClick={() => pickWide(!wide)}>
        {wide ? <IconLayoutSidebarRightCollapse size={20} stroke={1.8} aria-hidden="true" /> : <IconLayoutSidebarRightExpand size={20} stroke={1.8} aria-hidden="true" />}
      </button>
    </div>
  );
}

/**
 * The results of a Watch search, in place of the saved list: a header line (the words and the way back), then in one
 * scrolling column the channel the words found (with Follow), up to two playlists, and the videos under a VIDEOS heading;
 * a section with nothing found is left out. On the wide panel the YouTube Music tiles and the playlists share one row. A
 * foot line follows (scroll hint, searches left). The sort, picture size and width are in the card head
 * (`SearchTools`). A click on a video or a playlist plays it on the wall; a video's plus saves it to a playlist, as on
 * Listen. The card stays as it is while browsing; the video that plays keeps playing.
 */
export function WatchResults({ host, onClose }: { host: HTMLElement | null; onClose: () => void }) {
  const found = useWatchSearch((s) => s.found);
  const query = useWatchSearch((s) => s.query);
  const view = useWatchSearch((s) => s.view);
  const sort = useWatchSearch((s) => s.sort);
  const wide = useWatchSearch((s) => s.wide);
  const playingId = useWatchStore((s) => (s.playing?.kind === 'video' ? s.playing.id : null));
  const playingList = useWatchStore((s) => (s.playing?.kind === 'playlist' ? s.playing.id : null));
  const inCall = useSignalStore((s) => s.call !== null);
  const left = useYoutubeStatus((s) => s.status?.searchesLeft ?? null);
  const ordered = useMemo(() => sortVideos(found?.videos ?? [], sort), [found?.videos, sort]);
  const head = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement; kind: 'video' | 'playlist' | 'ytm' } | null>(null);
  const ytm = useYtmResult(query, 'all', 'watch');
  const lists = useMemo(() => found?.playlists.slice(0, SHOWN_LISTS) ?? [], [found?.playlists]);
  // With no playlists beside them on the wide panel, the YouTube Music tiles have the row to themselves.
  const ytmMost = wide && lists.length === 0 ? SHOWN_WIDE : SHOWN_LISTS;
  const ytmRows = useMemo(() => shelfRows(ytm?.items ?? [], ytmMost), [ytm, ytmMost]);
  const scroller = useRef<HTMLDivElement>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  // What a new picture size or width keeps in place: once the first video starts to leave, the first video in view, by its place
  // in the order (moved whole to the top); before that the VIDEOS heading, where it is (`dy` under the results' top); nothing
  // while the results are at their start or the heading is still below. It stays (`settled` is where the change left the scroll)
  // until the viewer scrolls, so switching back and forth never drifts.
  const lead = useRef<{ i: number } | { dy: number } | null>(null);
  const settled = useRef<number | null>(null);
  // A new search has nothing to keep.
  useLayoutEffect(() => {
    lead.current = null;
    settled.current = null;
  }, [found]);
  const check = useCallback(() => {
    const el = scroller.current;
    setMore(!!el && el.scrollHeight - el.scrollTop - el.clientHeight > 2);
    if (!el || (settled.current !== null && Math.abs(el.scrollTop - settled.current) < 1)) return;
    settled.current = null;
    const top = el.getBoundingClientRect().top;
    const items = [...el.querySelectorAll<HTMLElement>('.ws-item')];
    if (items.length && under(el, items[0]!) < 0) {
      const i = items.findIndex((e) => e.getBoundingClientRect().bottom > top);
      lead.current = i < 0 ? null : { i };
      return;
    }
    const dy = head.current ? under(el, head.current) : Infinity;
    lead.current = el.scrollTop > 0 && dy < el.clientHeight ? { dy } : null;
  }, []);
  // A new picture size or width lays the results out again: what led the view leads it still.
  const laid = useRef({ view, wide, sort });
  useLayoutEffect(() => {
    const was = laid.current;
    laid.current = { view, wide, sort };
    const el = scroller.current;
    if (!el || (was.view === view && was.wide === wide && was.sort === sort)) return;
    // A new order starts at the first video: the VIDEOS heading moves to the top, as the results it names are new.
    if (was.sort !== sort) {
      settled.current = null;
      if (head.current) el.scrollTop += under(el, head.current);
    } else if (lead.current !== null) {
      const kept = lead.current;
      const item = 'i' in kept ? el.querySelector<HTMLElement>(`[data-i="${kept.i}"]`) : head.current;
      if (item) {
        el.scrollTop += under(el, item) - ('dy' in kept ? kept.dy : 0);
        settled.current = el.scrollTop;
      }
    }
    check();
  }, [view, wide, sort, check]);
  useEffect(() => {
    check();
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [check, ordered, view, wide]);
  // The add menu goes when the results change order, a new search answers (the same id coming back never reopens it) or the
  // list scrolls.
  useEffect(() => {
    setMenu(null);
    setSaveError(null);
  }, [found, ordered, view, wide]);
  useEffect(() => {
    const el = scroller.current;
    if (!menu || !el) return;
    const close = () => setMenu(null);
    el.addEventListener('scroll', close);
    return () => el.removeEventListener('scroll', close);
  }, [menu]);

  // Back from a channel page: the results are scrolled where they were and the control that opened the page has the focus.
  useLayoutEffect(() => {
    const back = takeBack();
    const el = scroller.current;
    if (!back || !el) return;
    el.scrollTop = back.top;
    // The now-playing line and the pins are outside the results, so they are looked for in the whole page.
    if (back.opener) (openerEl(back.opener, el) ?? (/^(nowplaying|pin)/.test(back.opener) ? openerEl(back.opener) : null))?.focus({ preventScroll: true });
  }, []);
  const openPage = (channel: { id: string; name: string; pic?: string | null }, opener: string) => {
    setMenu(null);
    openChannelPage(channel, opener, scroller.current?.scrollTop ?? 0);
  };

  const menuVideo = menu?.kind === 'video' ? ordered.find((v) => v.id === menu.id) : undefined;
  const menuList = menu?.kind === 'playlist' ? lists.find((l) => l.id === menu.id) : menu?.kind === 'ytm' ? ytmRows.find((r) => r.id === menu.id) : undefined;
  const shelves = (
    <div className={`ws-shelves${lists.length ? '' : ' solo'}`}>
      <YtmShelf
        result={ytm}
        rows={ytmRows}
        menuId={menu?.kind === 'ytm' ? menu.id : null}
        playingList={playingList}
        inCall={inCall}
        onMenu={(r, anchor) => setMenu((m) => (m?.kind === 'ytm' && m.id === r.id ? null : { id: r.id, anchor, kind: 'ytm' }))}
      />
      {lists.length ? (
        <section className="ws-sec" aria-label="Playlists">
          <h3 className="ws-h">Playlists</h3>
          <ol className="wsp-grid">
            {lists.map((l) => (
              <PlaylistTile
                key={l.id}
                list={l}
                on={playingList === l.id}
                wait={inCall && playingList !== l.id}
                menuOpen={menu?.kind === 'playlist' && menu.id === l.id}
                onMenu={(anchor) => setMenu((m) => (m?.kind === 'playlist' && m.id === l.id ? null : { id: l.id, anchor, kind: 'playlist' }))}
              />
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
  const withViews = (v: YtVideo) => ({ ...ownVideo(v), views: v.views, published: v.published });

  const cell = (v: YtVideo, i: number) => {
    const bad = v.playable === 'yes' && !validVideoId(v.id);
    const words = bad ? 'Not available' : rowWords(v.playable);
    const plays = !words && v.playable === 'yes';
    const on = playingId === v.id;
    const wait = inCall && !on;
    // The channel name is its own button beside the play button (never inside it), over a hidden copy that keeps its place in the line.
    const byButton = !!v.channel && validId('channel', v.channelId);
    const name = byButton ? <span className="ws-chgap">{v.channel}</span> : v.channel;
    const views = v.views != null ? `${compactCount(v.views)} views` : '';
    const meta = (
      <>
        {name}
        {v.channel && views ? ' · ' : ''}
        {views}
      </>
    );
    const len = words ?? lengthText(v.seconds);
    const reason = bad ? 'This video cannot be played here.' : rowReason(v.playable);
    const body = (
      <>
        <span className="ws-pic">
          <YtThumb src={rowThumb(v)} className="ws-thumb" />
          {len ? <span className="ws-dur">{len}</span> : null}
        </span>
        <span className="ws-title">{v.title}</span>
        <span className="ws-meta">{meta}</span>
      </>
    );
    // The row's right-click menu (also the ContextMenu key and Shift+F10): its actions, then Pin to the left, which saves the video too.
    const rowMenu = plays
      ? libraryHandlers({
          entry: { kind: 'video', id: v.id, name: v.title },
          name: v.title,
          pin: (at) => pinSearched(at, withViews(v)),
          actions: () => [
            { id: 'play', label: 'Play', icon: <IconPlayerPlayFilled size={20} aria-hidden="true" />, run: () => useWatchStore.getState().playPinned({ kind: 'video', id: v.id }, v.title) },
            {
              id: 'save',
              label: 'Save to Watch list',
              icon: isSaved(v.id) ? <IconCheck size={20} aria-hidden="true" /> : <IconBrandYoutube size={20} aria-hidden="true" />,
              // A full list and a video not in it: the row is dimmed with the reason, as in the plus menu.
              ...(!isSaved(v.id) && useWatchStore.getState().saved.length >= MAX_SAVED ? { disabled: true, tipText: ADD_ERRORS.full } : {}),
              run: () => {
                const refused = toggleSaved(withViews(v));
                if (refused) setSaveError(refused);
              },
            },
            {
              id: 'add',
              label: 'Add to a playlist',
              icon: <IconPlaylistAdd size={20} aria-hidden="true" />,
              chevron: true,
              restore: false,
              run: () => {
                const anchor = scroller.current?.querySelector<HTMLElement>(`[data-i="${i}"] .ws-add`);
                if (anchor) setMenu({ id: v.id, anchor, kind: 'video' });
              },
            },
            { id: 'open', label: 'Open on YouTube', icon: <IconBrandYoutube size={20} aria-hidden="true" />, run: () => void openInBrowser({ kind: 'video', id: v.id }) },
          ],
        })
      : null;
    return (
      <li key={`${v.id}-${i}`} data-i={i} className={`ws-item${on ? ' on' : ''}${plays ? '' : ' off'}`}>
        {plays ? (
          <button
            type="button"
            className="ws-play"
            aria-disabled={wait || undefined}
            aria-current={on ? 'true' : undefined}
            aria-label={`Play ${v.title}`}
            {...tip(wait ? 'Video waits until the call ends' : PLAY_TIP)}
            onClick={() => (wait ? undefined : useWatchStore.getState().playPinned({ kind: 'video', id: v.id }, v.title))}
            onContextMenu={rowMenu?.onContextMenu}
            onKeyDown={rowMenu ? (e) => void rowMenu.onMenuKey(e) : undefined}
          >
            {body}
          </button>
        ) : (
          <div className="ws-play" {...(reason ? tip(reason) : {})}>
            {body}
          </div>
        )}
        {byButton ? (
          <button type="button" className="ws-ch" data-opener={`v:${v.id}:${i}`} aria-label={`Open the channel ${v.channel}`} {...tip('Open the channel page')} onClick={() => openPage({ id: v.channelId!, name: v.channel }, `v:${v.id}:${i}`)}>
            {v.channel}
          </button>
        ) : null}
        {plays ? (
          <button
            type="button"
            className="ws-add"
            aria-label={`Save or pin ${v.title}`}
            aria-haspopup="menu"
            aria-expanded={menu?.kind === 'video' && menu.id === v.id}
            {...tip('Save or pin')}
            onClick={(e) => {
              const anchor = e.currentTarget;
              setMenu((m) => (m?.id === v.id ? null : { id: v.id, anchor, kind: 'video' }));
            }}
          >
            <IconPlus size={20} aria-hidden="true" />
          </button>
        ) : null}
      </li>
    );
  };

  let body;
  if (!found || found.loading) body = <YtEmpty text="Searching YouTube" />;
  else if (found.problem)
    body = (
      <>
        {shelves}
        <YtState problem={found.problem} onRetry={() => void runWatchSearch(query)} />
      </>
    );
  else if (found.videos.length === 0 && !found.channel && found.playlists.length === 0)
    body = (
      <>
        {shelves}
        <YtEmpty text="Nothing found. Try other words." />
      </>
    );
  else
    body = (
      <>
        {found.channel ? <ChannelCard channel={found.channel} onRefused={setSaveError} onOpen={() => found.channel && openPage({ id: found.channel.id, name: found.channel.title, pic: found.channel.pic }, 'card')} /> : null}
        {shelves}
        <section className="ws-sec" aria-label="Videos">
          <div ref={head} className="ws-head">
            <h3 className="ws-h">Videos</h3>
          </div>
          {found.videos.length ? <ol className={`ws-grid ${view}`}>{ordered.map(cell)}</ol> : <YtEmpty text="No videos that play here. Try other words." />}
        </section>
      </>
    );

  const ready = !!found && !found.loading && !found.problem;
  return (
    <div className="ws" onKeyDown={(e) => escapeSearch(e, onClose)}>
      <div className="ws-bar">
        <span className="ws-n" aria-live="polite">
          {found?.loading ? 'Searching' : `Results for \u201c${query}\u201d`}
        </span>
        <button type="button" className="ws-back" {...tip('Back to the watch list. The video keeps playing.')} onClick={resetWatchSearch}>
          ‹ Watch list
        </button>
      </div>
      <div ref={scroller} className={`ws-scroll${more ? ' more' : ''}`} tabIndex={0} role="region" aria-label="Search results" onScroll={check}>
        {body}
      </div>
      {menu && menuVideo && host ? <AddMenu video={withViews(menuVideo)} anchor={menu.anchor} host={host} limit={scroller.current} maxRows={4} pinTiles onClose={() => setMenu(null)} /> : null}
      {menu && menuList && host ? <PlaylistMenu list={menuList} anchor={menu.anchor} host={host} limit={scroller.current} onClose={() => setMenu(null)} /> : null}
      {saveError ? (
        <div className="w-err" role="alert">
          {saveError}
        </div>
      ) : null}
      <div className="ws-foot">
        <span style={{ visibility: ready && more ? 'visible' : 'hidden' }}>Scroll for more</span>
        <span>{leftToday(left)}</span>
      </div>
    </div>
  );
}
