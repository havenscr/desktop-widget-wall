import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { IconBrandYoutube, IconPlaylist, IconPlus } from '@tabler/icons-react';
import type { YtVideo } from '../../music/youtube';
import { quietFocus, tip } from '../../ui/HoverTip';
import { useSignalStore } from '../../signals/store';
import { PLAY_TIP, compactCount, rowThumb, sortVideos } from '../ytmusic/model';
import { useYoutubeStatus } from '../ytmusic/status';
import { YtEmpty, YtState, YtThumb } from '../ytmusic/YtParts';
import { YtSortButton } from '../ytmusic/YtSort';
import { rowLine, shelfLine, shelfRows, useYtmResult, useYtmSearch } from '../ytmusic/ytmSearchStore';
import { AddMenu } from './AddToPlaylist';
import { RowName } from './ListRows';
import type { ListMode } from './listViewStore';
import { validId } from './links';
import { PlaylistMenu } from './PlaylistMenu';
import { openChannelPage, pickWatchSort, runWatchSearch, useWatchSearch } from './searchStore';
import { SongsButton } from './SongsButton';
import { useWatchStore } from './store';
import { ChannelCard, YtmLine, YtmTag, asSaved, foundVideoFacts, foundVideoMenu, leftToday } from './WatchSearch';

/** The saved items shown over the YouTube results until "Show all": one row of the large view. */
export const SAVED_FIRST = 4;
/** The YouTube Music tiles shown: one row of the large view. */
const SHOWN_YTM = 4;
/** The tallest the sort menu gets, with its gap: with less room under the heading it opens over it. */
const SORT_MENU_PX = 250;
const WAITS = 'Video waits until the call ends';
type Section = 'videos' | 'playlists' | 'ytm' | 'channel';

/** Under the saved items while words are typed: a press, as Enter, searches YouTube for them (one of the day's searches). */
export function AskRow({ words, onSearch }: { words: string; onSearch: () => void }) {
  return (
    <li className="lib-wide lib-askli">
      <button type="button" className="lib-ask" {...tip('Search YouTube for these words (uses one of the day\'s searches)')} onClick={onSearch}>
        <IconBrandYoutube size={22} stroke={1.8} aria-hidden="true" />
        <span className="lib-askwords">
          Search YouTube for <b>{words}</b>
        </span>
        <kbd aria-hidden="true">ENTER</kbd>
      </button>
    </li>
  );
}

/** What the Library shows for a search, as the items of its one scrolling list: SAVED (`saved`, already narrowed by the rail and the words), then ON YOUTUBE. */
export function LibraryResults({ mode, saved, grid, host, onError, putAway, toField, order }: { mode: ListMode; saved: ReactNode[]; grid: RefObject<HTMLElement | null>; host: HTMLElement | null; onError: (line: string) => void; /** The Library's own open menus close before a page covers it. */ putAway: () => void; /** The focus back in the search box, the history shut. */ toField: () => void; /** The head's sort and the words: the list goes back to its top when they change. */ order: string }) {
  const [all, setAll] = useState(false);
  return (
    <>
      {saved.length ? (
        <>
          <li className="lib-wide lib-sec" data-sec="saved">
            <h3 className="lib-h">Saved</h3>
            <span className="lib-hn">{saved.length} match{saved.length === 1 ? 'es' : ''}</span>
            {saved.length > SAVED_FIRST ? (
              <button type="button" className="lib-all" aria-expanded={all} onClick={() => setAll((a) => !a)}>
                {all ? 'Show fewer' : `Show all ${saved.length}`}
              </button>
            ) : null}
          </li>
          {all ? saved : saved.slice(0, SAVED_FIRST)}
        </>
      ) : null}
      <OnYouTube mode={mode} grid={grid} host={host} onError={onError} putAway={putAway} toField={toField} order={order} />
    </>
  );
}

/** How far `e` is under the top of the scroll box, in the box's own pixels. */
function under(el: HTMLElement, e: Element): number {
  const box = el.getBoundingClientRect();
  return ((e.getBoundingClientRect().top - box.top) * (el.offsetHeight || 1)) / (box.height || 1);
}

function OnYouTube({ mode, grid, host, onError, putAway, toField, order }: { mode: ListMode; grid: RefObject<HTMLElement | null>; host: HTMLElement | null; onError: (line: string) => void; putAway: () => void; /** The focus back in the search box, the history shut. */ toField: () => void; /** The head's sort and the words: the list goes back to its top when they change. */ order: string }) {
  const found = useWatchSearch((s) => s.found);
  const query = useWatchSearch((s) => s.query);
  const sort = useWatchSearch((s) => s.sort);
  const playingId = useWatchStore((s) => (s.playing?.kind === 'video' ? s.playing.id : null));
  const playingList = useWatchStore((s) => (s.playing?.kind === 'playlist' ? s.playing.id : null));
  const inCall = useSignalStore((s) => s.call !== null);
  const left = useYoutubeStatus((s) => s.status?.searchesLeft ?? null);
  const ytm = useYtmResult(query, 'all', 'watch');
  const ytmHealth = useYtmSearch((s) => s.health);
  const videos = useMemo(() => sortVideos(found?.videos ?? [], sort), [found?.videos, sort]);
  const lists = found?.playlists ?? [];
  const songs = useMemo(() => shelfRows(ytm?.items ?? [], SHOWN_YTM), [ytm]);
  const channel = found?.channel ?? null;
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement; kind: 'video' | 'playlist' } | null>(null);
  const [up, setUp] = useState(false);

  // The add menu goes when the results change or the list scrolls away under it.
  useEffect(() => setMenu(null), [found, sort, mode]);
  useEffect(() => {
    const el = grid.current;
    if (!menu || !el) return;
    const close = () => {
      // The menu takes the focused row with it: the focus goes back to its plus, where that is.
      const held = document.activeElement?.closest('.w-pop');
      setMenu(null);
      if (!held) return;
      quietFocus();
      menu.anchor.focus({ preventScroll: true });
    };
    el.addEventListener('scroll', close);
    return () => el.removeEventListener('scroll', close);
  }, [menu, grid]);

  const loading = !found || found.loading;
  const problem = found && !found.loading ? found.problem : null;
  const pills: { id: Section; words: string }[] = [];
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (videos.length) pills.push({ id: 'videos', words: n(videos.length, 'video', 'videos') });
  if (lists.length) pills.push({ id: 'playlists', words: n(lists.length, 'playlist', 'playlists') });
  if (songs.length && !loading) pills.push({ id: 'ytm', words: `${songs.length} YouTube Music` });
  if (channel) pills.push({ id: 'channel', words: '1 channel' });

  // The lit pill is the section being looked at; a pressed one stays lit until the viewer scrolls on.
  const [at, setAt] = useState<Section>('videos');
  const jumped = useRef(false);
  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    const look = () => {
      if (jumped.current) return;
      const heads = [...el.querySelectorAll<HTMLElement>('[data-sec]:not([data-sec="saved"])')].filter((h) => under(el, h) < el.clientHeight * 0.4);
      setAt((heads[heads.length - 1]?.dataset.sec as Section | undefined) ?? 'videos');
    };
    const free = () => (jumped.current = false);
    el.addEventListener('scroll', look);
    for (const by of ['wheel', 'touchstart', 'keydown'] as const) el.addEventListener(by, free, { passive: true });
    return () => {
      el.removeEventListener('scroll', look);
      for (const by of ['wheel', 'touchstart', 'keydown'] as const) el.removeEventListener(by, free);
    };
  }, [grid]);
  const jump = useCallback(
    (id: Section) => {
      const el = grid.current;
      const head = el?.querySelector<HTMLElement>(`[data-sec="${id}"]`);
      jumped.current = true;
      setAt(id);
      if (el && head) el.scrollTop += under(el, head);
    },
    [grid],
  );
  // Another view or another order of the list starts at its top: the first section is lit again.
  useEffect(() => {
    jumped.current = false;
    setAt('videos');
  }, [mode, order]);
  const lit = pills.some((p) => p.id === at) ? at : pills[0]?.id;
  // A new order starts at the first video.
  const laid = useRef(sort);
  useEffect(() => {
    if (laid.current !== sort) jump('videos');
    laid.current = sort;
  }, [sort, jump]);

  const openPage = (to: { id: string; name: string; pic?: string | null }, opener: string) => {
    setMenu(null);
    putAway();
    openChannelPage(to, opener, undefined, true);
  };
  const plus = (id: string, kind: 'video' | 'playlist', name: string) => (
    <button
      type="button"
      className="w-mini"
      aria-label={`Save or pin ${name}`}
      aria-haspopup="menu"
      aria-expanded={menu?.kind === kind && menu.id === id}
      {...tip('Save or pin')}
      onClick={(e) => {
        const anchor = e.currentTarget;
        putAway();
        setMenu((m) => (m?.kind === kind && m.id === id ? null : { id, anchor, kind }));
      }}
    >
      <IconPlus size={20} aria-hidden="true" />
    </button>
  );
  /** A found item's row, built as a saved one: what leads it, its name, and the line (or, in the list, the words at the end). */
  const face = (thumb: string | null, glyph: ReactNode, badge: string, name: string, line: ReactNode, end: string) => (
    <>
      {mode === 'list' ? (
        <span className="w-kind">{glyph}</span>
      ) : (
        <span className="w-kind w-thumb">
          <YtThumb src={thumb} className="w-thumbpic lib-foundpic" />
          {mode === 'large' && badge ? <span className="w-len">{badge}</span> : null}
        </span>
      )}
      {mode === 'list' ? (
        <RowName top={20}>{name}</RowName>
      ) : (
        <span className="w-text">
          <RowName top={18}>{name}</RowName>
          <span className="w-sub">{line}</span>
        </span>
      )}
      {mode === 'list' && end ? <span className="w-count w-when">{end}</span> : null}
    </>
  );

  const videoRow = (v: YtVideo, i: number) => {
    const { plays, len, reason, views } = foundVideoFacts(v);
    const on = playingId === v.id;
    const wait = inCall && !on;
    const byButton = !!v.channel && validId('channel', v.channelId);
    const opener = `v:${v.id}:${i}`;
    const rest = [mode === 'small' ? len : '', views].filter(Boolean).join(' · ');
    // The channel is a button of its own over the line (at the end of a list row), never inside the play button; a hidden copy keeps its place.
    const line = v.channel ? (
      <>
        {byButton ? <span className="lib-bygap">{v.channel}</span> : v.channel}
        {rest ? ` · ${rest}` : ''}
      </>
    ) : (
      rest
    );
    const shown = face(rowThumb(v), <IconBrandYoutube size={22} aria-hidden="true" />, len, v.title, line, byButton ? '' : plays ? (v.channel ?? '') : len);
    const rowMenu = plays
      ? foundVideoMenu(v, {
          onRefused: onError,
          onAdd: () => {
            const anchor = grid.current?.querySelector<HTMLElement>(`[data-i="${i}"] .w-mini`);
            if (anchor) setMenu({ id: v.id, anchor, kind: 'video' });
          },
        })
      : null;
    return (
      <li key={`${v.id}-${i}`} data-i={i} className={`w-item lib-found${byButton ? ' by' : ''}`}>
        <div className={`w-row${on ? ' on' : ''}${plays ? '' : ' off'}`}>
          {plays ? (
            <button
              type="button"
              className="w-play"
              aria-disabled={wait || undefined}
              aria-current={on ? 'true' : undefined}
              aria-label={`Play ${v.title}`}
              {...tip(wait ? WAITS : PLAY_TIP)}
              onClick={() => (wait ? undefined : useWatchStore.getState().playPinned({ kind: 'video', id: v.id }, v.title))}
              onContextMenu={rowMenu?.onContextMenu}
              onKeyDown={rowMenu ? (e) => void rowMenu.onMenuKey(e) : undefined}
            >
              {shown}
            </button>
          ) : (
            <div className="w-play" {...(reason ? tip(reason) : {})}>
              {shown}
            </div>
          )}
          {byButton ? (
            <button type="button" className="lib-by" data-opener={opener} aria-label={`Open the channel ${v.channel}`} {...tip('Open the channel page')} onClick={() => openPage({ id: v.channelId!, name: v.channel }, opener)}>
              <span>{v.channel}</span>
            </button>
          ) : null}
          {plays ? plus(v.id, 'video', v.title) : null}
        </div>
      </li>
    );
  };
  const listRow = (l: { id: string; title: string; thumb: string | null; count: number | null }, line: string, badge: string, opener: string, kind: string) => {
    const on = playingList === l.id;
    const wait = inCall && !on;
    return (
      <li key={opener} className="w-item lib-found">
        <div className={`w-row${on ? ' on' : ''}`}>
          <button
            type="button"
            className="w-play"
            aria-disabled={wait || undefined}
            aria-current={on ? 'true' : undefined}
            aria-label={`Play the ${kind} ${l.title}, ${[line, badge].filter(Boolean).join(', ')}`}
            {...tip(wait ? WAITS : `Play this ${kind} on the wall`)}
            onClick={() => (wait ? undefined : useWatchStore.getState().playPinned({ kind: 'playlist', id: l.id }, l.title))}
          >
            {face(l.thumb, <IconPlaylist size={22} aria-hidden="true" />, badge, l.title, mode === 'small' ? [badge, line].filter(Boolean).join(' · ') : line, badge)}
          </button>
          <SongsButton list={{ kind: 'playlist', id: l.id, cover: l.thumb, count: l.count, opener, from: 'library' }} name={l.title} first={() => (setMenu(null), putAway())} />
          {plus(l.id, 'playlist', `the ${kind} ${l.title}`)}
        </div>
      </li>
    );
  };

  const ytmStatus = !ytm ? 'loading' : ytm.status === 'ok' && songs.length === 0 ? 'empty' : ytm.status;
  const ytmLine = shelfLine(ytmStatus, ytmHealth);
  const menuVideo = menu?.kind === 'video' ? videos.find((v) => v.id === menu.id) : undefined;
  const menuList = menu?.kind === 'playlist' ? (lists.find((l) => l.id === menu.id) ?? songs.find((r) => r.id === menu.id)) : undefined;
  const nothing = !loading && !problem && videos.length === 0 && lists.length === 0 && !channel;
  return (
    <>
      <li className={`lib-wide lib-sec lib-yt${up ? ' up' : ''}`} data-sec="videos" onClickCapture={(e) => grid.current && setUp(grid.current.clientHeight - under(grid.current, e.currentTarget) < SORT_MENU_PX + 40)}>
        <IconBrandYoutube size={22} stroke={1.8} aria-hidden="true" className="lib-yticon" />
        <h3 className="lib-h">On YouTube</h3>
        {pills.map((p) => (
          <button key={p.id} type="button" className={`lib-pill${p.id === lit ? ' on' : ''}`} aria-current={p.id === lit ? 'true' : undefined} onClick={() => jump(p.id)}>
            {p.words}
          </button>
        ))}
        <span className="lib-left">{leftToday(left).replace(/search(es)? /, '')}</span>
        {videos.length ? <YtSortButton value={sort} onPick={pickWatchSort} labelled="plain" /> : null}
      </li>
      {loading ? (
        <li className="lib-wide lib-say" role="status">
          <YtEmpty text="Searching YouTube" />
        </li>
      ) : problem ? (
        <li className="lib-wide lib-say">
          <YtState problem={problem} onRetry={() => (toField(), void runWatchSearch(query))} />
        </li>
      ) : videos.length ? (
        videos.map(videoRow)
      ) : (
        <li className="lib-wide lib-say" role="status">
          <YtEmpty text={nothing ? 'Nothing found. Try other words.' : 'No videos that play here. Try other words.'} />
        </li>
      )}
      {lists.length ? (
        <>
          <li className="lib-wide lib-sec" data-sec="playlists">
            <h3 className="lib-h">Playlists</h3>
          </li>
          {lists.map((l) => listRow(l, l.channel ?? '', l.count != null ? `${compactCount(l.count)} ${l.count === 1 ? 'video' : 'videos'}` : '', `found:${l.id}`, 'playlist'))}
        </>
      ) : null}
      {loading ? null : (
        <>
          <li className="lib-wide lib-sec" data-sec="ytm">
            <h3 className="lib-h">YouTube Music</h3>
            <YtmTag />
          </li>
          {ytmStatus === 'loading' || ytmLine ? (
            <li className="lib-wide lib-say">{ytmLine ? <YtmLine status={ytmStatus} line={ytmLine} /> : <YtEmpty text="Searching YouTube Music" />}</li>
          ) : (
            songs.map((r) => listRow({ id: r.id, title: r.title, thumb: r.thumb, count: r.count }, r.kind === 'playlist' ? [mode === 'small' && r.by && r.count != null ? '' : 'Playlist', r.by].filter(Boolean).join(' · ') : rowLine(r), r.kind === 'playlist' && r.count != null ? `${r.count} ${r.count === 1 ? 'song' : 'songs'}` : '', `ytm:${r.id}`, r.kind))
          )}
        </>
      )}
      {channel ? (
        <>
          <li className="lib-wide lib-sec" data-sec="channel">
            <h3 className="lib-h">Channel</h3>
          </li>
          <li className="lib-chan">
            <ChannelCard channel={channel} onRefused={(line) => line && onError(line)} onOpen={() => openPage({ id: channel.id, name: channel.title, pic: channel.pic }, 'card')} />
          </li>
        </>
      ) : null}
      {menu && host && menuVideo ? createPortal(<AddMenu video={asSaved(menuVideo)} anchor={menu.anchor} host={host} limit={grid.current} maxRows={4} pinTiles onClose={() => setMenu(null)} />, host) : null}
      {menu && host && menuList ? createPortal(<PlaylistMenu list={menuList} anchor={menu.anchor} host={host} limit={grid.current} onClose={() => setMenu(null)} />, host) : null}
    </>
  );
}
