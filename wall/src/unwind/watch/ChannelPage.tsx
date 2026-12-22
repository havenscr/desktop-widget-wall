import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { IconChevronLeft, IconPlus } from '@tabler/icons-react';
import { youtube, type YtChannel, type YtPlaylist } from '../../music/youtube';
import { tip } from '../../ui/HoverTip';
import { useSignalStore } from '../../signals/store';
import { compactCount, videosLine, ytProblem, type YtProblem } from '../ytmusic/model';
import { readYoutubeStatus, useYoutubeStatus, youtubeReady } from '../ytmusic/status';
import { YtEmpty, YtState, YtThumb } from '../ytmusic/YtParts';
import type { YtUpload } from '../../music/youtube';
import { ChannelFace } from './ChannelRow';
import { SongsButton } from './SongsButton';
import { cleanFeed } from './channelFeeds';
import { noteChannel } from './channelOf';
import { validId } from './links';
import { PlaylistMenu } from './PlaylistMenu';
import { lengthText, ownThumb } from './OwnParts';
import { askDetails } from './ownDetails';
import { cleanText, type SavedItem } from './saved';
import { closeChannelPage, keepMixed, useWatchSearch, type ChannelPageRef } from './searchStore';
import { useWatchStore } from './store';
import { FollowButton, channelFacts } from './WatchSearch';

/** A busy feed read (Rust reads one feed at a time, and the list's refresh may hold it) is asked once more after this. */
export const BUSY_RETRY_MS = 1500;
/** The most playlists the page shows (Rust reads one page of 50). */
const MAX_LISTS = 50;
const DAY = 86_400;

type Tab = 'uploads' | 'playlists';
const TABS: Tab[] = ['uploads', 'playlists'];

type Load<T> = { state: 'loading' } | { state: 'ok'; value: T } | { state: 'failed'; problem: YtProblem };

/** "today", "1 day ago", "5 days ago", "2 weeks ago", "3 months ago", "2 years ago": how long ago an upload went up (`at` in seconds). */
export function uploadAge(at: number, nowMs: number): string {
  const days = Math.floor(Math.max(0, nowMs / 1000 - at) / DAY);
  const n = (v: number, one: string) => `${v} ${one}${v === 1 ? '' : 's'} ago`;
  if (days < 1) return 'today';
  if (days < 7) return n(days, 'day');
  if (days < 30) return n(Math.floor(days / 7), 'week');
  if (days < 365) return n(Math.floor(days / 30), 'month');
  return n(Math.floor(days / 365), 'year');
}

/** "1.2M subscribers · 340 videos": the channel's counts (a hidden or unknown count is left out). */
export function pageFacts(c: Pick<YtChannel, 'subscribers' | 'videos'>): string {
  return channelFacts(c).replace(/^Channel( · )?/, '');
}

/** The playlists of an answer that can be played: a playlist id, at least one video, a display title. */
export function keepLists(answer: unknown): { items: YtPlaylist[]; total: number } {
  const a = (answer && typeof answer === 'object' ? answer : {}) as { items?: unknown; total?: unknown };
  const seen = new Set<string>();
  const items: YtPlaylist[] = [];
  for (const p of Array.isArray(a.items) ? (a.items as Partial<YtPlaylist>[]) : []) {
    if (!p || !validId('playlist', p.id) || seen.has(p.id) || typeof p.count !== 'number' || !Number.isFinite(p.count) || p.count < 1) continue;
    seen.add(p.id);
    items.push({ id: p.id, title: cleanText(p.title, 200) || 'Untitled', count: Math.floor(p.count), thumb: typeof p.thumb === 'string' ? p.thumb : null });
    if (items.length === MAX_LISTS) break;
  }
  const said = typeof a.total === 'number' && Number.isFinite(a.total) && a.total >= 0 ? Math.floor(a.total) : 0;
  return { items, total: Math.max(said, items.length) };
}

/** Whether the text of `el` is cut: by an ellipsis on its one line, or past its last line. */
const isCut = (el: Element | null) => !!el && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);

/**
 * The hover tip of a control or a text whose name may be cut: the full name (read from the element matching `sel`, or the
 * control itself) over `line`, what a tap does. A name shown whole gives the line alone, or no tip when there is none.
 */
function nameTip(full: string, line?: string, sel?: string) {
  const at = (el: Element) => {
    const cut = isCut(sel ? el.querySelector(sel) : el);
    if (!cut && !line) return null;
    return tip(cut ? <div className="sp-tipline"><b>{full}</b>{line ? <span>{line}</span> : null}</div> : line, { beside: '.w-card, .lib' });
  };
  return {
    ...tip(line),
    onMouseEnter: (e: MouseEvent) => at(e.currentTarget)?.onMouseEnter(e),
    onFocus: (e: FocusEvent) => at(e.currentTarget)?.onFocus(e),
  };
}

/**
 * A channel's page inside the Watch card, opened from a found channel's chevron, a channel name on a found video, or the
 * now-playing channel line. One head row holds Back, the channel's face, name and counts, and Follow; then two tabs of
 * picture tiles, two in a row. Uploads is the channel's public feed (no sign-in, no search spent; lengths take one details
 * read when signed in). Playlists is one signed-in read when the page opens, kept an hour; the tab counts the playlists that
 * can be played. A tap on a tile plays it on the wall. Back and Escape go back the way the page came.
 */
export function ChannelPage({ page, covered = false }: { page: ChannelPageRef; /** A songs page shows over it: it stays drawn, hidden. */ covered?: boolean }) {
  const { id } = page;
  const ready = useYoutubeStatus(youtubeReady);
  const unread = useYoutubeStatus((s) => s.status === null && !s.failed);
  const inCall = useSignalStore((s) => s.call !== null);
  const playing = useWatchStore((s) => s.playing);
  const found = useWatchSearch((s) => (s.found?.channel?.id === id ? s.found.channel : null));
  const [info, setInfo] = useState<YtChannel | null>(found);
  const [uploads, setUploads] = useState<Load<{ name: string; list: YtUpload[] }>>({ state: 'loading' });
  const [secs, setSecs] = useState<Record<string, number>>({});
  const [lists, setLists] = useState<Load<{ items: YtPlaylist[]; total: number }>>({ state: 'loading' });
  const [listsTry, setListsTry] = useState(0);
  const [uploadsTry, setUploadsTry] = useState(0);
  const [tab, setTab] = useState<Tab>('uploads');
  const [refused, setRefused] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  // The menu of a playlist tile (its plus), drawn in the card; it goes with a change of tab or a scroll of the tiles.
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  // The menu goes when the tab changes or the playlists are read again (the same id coming back never reopens it).
  useEffect(() => setMenu(null), [tab, lists]);
  useEffect(() => {
    const el = scroll.current;
    if (!menu || !el) return;
    const close = () => setMenu(null);
    el.addEventListener('scroll', close);
    return () => el.removeEventListener('scroll', close);
  }, [menu]);
  // The page takes the focus as it opens (from the card's chevron, a video's channel name or the now-playing line), so Escape and Tab start here.
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);

  // Whether YouTube is signed in is read once if nothing has asked yet.
  useEffect(() => {
    if (unread) void readYoutubeStatus();
  }, [unread]);

  // The channel's name and counts (signed in): free for a channel the search found, else one read under the hour's cap.
  useEffect(() => {
    if (!ready) return;
    let gone = false;
    youtube.channelInfo(id).then(
      (c) => {
        const kept = keepMixed({ channel: c }).channel;
        if (!gone && kept) setInfo(kept);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [id, ready]);

  // The uploads, from the public feed: a busy answer (one feed read at a time) is asked once more.
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setUploads({ state: 'loading' });
    const read = (again: boolean) => {
      youtube.channelFeeds([id]).then(
        (answer) => {
          if (gone) return;
          const clean = cleanFeed(id, Array.isArray(answer) ? answer.find((a) => a?.id === id) : null, Math.floor(Date.now() / 1000));
          const unreadFeed = !clean || ((clean.pending || clean.stale) && clean.uploads.length === 0);
          if (unreadFeed && again && clean?.pending) timer = setTimeout(() => read(false), BUSY_RETRY_MS);
          else if (unreadFeed) setUploads({ state: 'failed', problem: 'down' });
          else setUploads({ state: 'ok', value: { name: clean.name, list: clean.uploads } });
        },
        (e) => {
          if (gone) return;
          const problem = ytProblem(e);
          if (problem === 'busy' && again) timer = setTimeout(() => read(false), BUSY_RETRY_MS);
          else setUploads({ state: 'failed', problem });
        },
      );
    };
    read(true);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [id, uploadsTry]);

  // The uploads' lengths: one details read when signed in (cached for the session); signed out the tiles show the age only.
  const uploadIds = uploads.state === 'ok' ? uploads.value.list.map((u) => u.id).join(',') : '';
  useEffect(() => {
    if (!ready || !uploadIds) return;
    let gone = false;
    askDetails(uploadIds.split(','), (vid, d) => {
      if (!gone && typeof d.seconds === 'number' && d.seconds > 0) setSecs((m) => (m[vid] === d.seconds ? m : { ...m, [vid]: d.seconds! }));
    });
    return () => {
      gone = true;
    };
  }, [uploadIds, ready]);

  // The playlists (signed in): read when the page opens, so the tab can say how many.
  useEffect(() => {
    if (!ready) return;
    let gone = false;
    setLists({ state: 'loading' });
    youtube.channelPlaylists(id).then(
      (answer) => !gone && setLists({ state: 'ok', value: keepLists(answer) }),
      (e) => !gone && setLists({ state: 'failed', problem: ytProblem(e) }),
    );
    return () => {
      gone = true;
    };
  }, [id, ready, listsTry]);

  const name = info?.title || page.name || (uploads.state === 'ok' ? uploads.value.name : '') || 'Channel';
  const pic = info?.pic ?? page.pic;
  const face = { kind: 'channel', id, label: name, ...(pic ? { pic } : {}) } as SavedItem;
  const facts = info ? pageFacts(info) : '';
  const playingVideo = playing?.kind === 'video' ? playing.id : null;
  const playingList = playing?.kind === 'playlist' ? playing.id : null;

  const inLibrary = page.from === 'library';
  const overResults = useWatchSearch((s) => s.open);
  const backTo = page.from === 'results' || (inLibrary && overResults) ? 'Back to the search results' : inLibrary ? 'Back to the library' : 'Back to the watch list. The video keeps playing.';

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.w-pop, .u-lib-menu')) {
      e.preventDefault();
      e.stopPropagation();
      closeChannelPage();
    }
  };
  const tabKey = (ev: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const to = ev.key === 'ArrowRight' ? (i + 1) % TABS.length : ev.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : ev.key === 'Home' ? 0 : ev.key === 'End' ? TABS.length - 1 : -1;
    if (to < 0) return;
    ev.preventDefault();
    setTab(TABS[to]!);
    root.current?.querySelector<HTMLElement>(`#wcp-tab-${TABS[to]}`)?.focus();
  };
  const count = (t: Tab): string => {
    if (t === 'uploads') return uploads.state === 'ok' ? String(uploads.value.list.length) : '';
    return lists.state === 'ok' ? compactCount(lists.value.items.length) : '';
  };
  const tabButton = (t: Tab) => {
    const on = tab === t;
    return (
      <button key={t} id={`wcp-tab-${t}`} type="button" role="tab" className={`wcp-tab${on ? ' on' : ''}`} aria-selected={on} aria-controls={on ? `wcp-panel-${t}` : undefined} tabIndex={on ? 0 : -1} onClick={() => setTab(t)} onKeyDown={tabKey}>
        {t === 'uploads' ? 'Uploads' : 'Playlists'} <span className="wcp-tn">{count(t)}</span>
      </button>
    );
  };

  const uploadTile = (u: YtUpload) => {
    const on = playingVideo === u.id;
    const wait = inCall && !on;
    const len = secs[u.id] ? lengthText(secs[u.id]!) : '';
    const age = uploadAge(u.at, Date.now());
    return (
      <li key={u.id} className={`wcp-item${on ? ' on' : ''}`}>
        <button
          type="button"
          className="wcp-play"
          aria-disabled={wait || undefined}
          aria-current={on ? 'true' : undefined}
          aria-label={`Play ${u.title}, ${[age, len].filter(Boolean).join(' · ')}`}
          {...nameTip(u.title, wait ? 'Video waits until the call ends' : 'Play on the wall', '.wcp-title')}
          onClick={() => {
            if (wait) return;
            noteChannel(u.id, id);
            useWatchStore.getState().playPinned({ kind: 'video', id: u.id }, u.title);
          }}
        >
          <span className="wcp-pic">
            <YtThumb src={ownThumb.url(u.id)} className="wcp-thumb" />
            {len ? <span className="wcp-chip">{len}</span> : null}
          </span>
          <span className="wcp-text">
            <span className="wcp-title">{u.title}</span>
            <span className="wcp-meta">{age}</span>
          </span>
        </button>
      </li>
    );
  };
  const listTile = (p: YtPlaylist) => {
    const on = playingList === p.id;
    const wait = inCall && !on;
    return (
      <li key={p.id} className={`wcp-item${on ? ' on' : ''}`}>
        <button
          type="button"
          className="wcp-play"
          aria-disabled={wait || undefined}
          aria-current={on ? 'true' : undefined}
          aria-label={`Play the playlist ${p.title}, ${videosLine(p.count)}`}
          {...nameTip(p.title, wait ? 'Video waits until the call ends' : 'Play this playlist on the wall', '.wcp-title')}
          onClick={() => (wait ? undefined : useWatchStore.getState().playPinned({ kind: 'playlist', id: p.id }, p.title))}
        >
          <span className="wcp-pic">
            <YtThumb src={p.thumb} className="wcp-thumb" />
            <span className="wcp-chip">{videosLine(p.count)}</span>
          </span>
          <span className="wcp-text">
            <span className="wcp-title">{p.title}</span>
          </span>
        </button>
        <SongsButton list={{ kind: 'playlist', id: p.id, cover: p.thumb, count: p.count, opener: `chlist:${p.id}`, ...(inLibrary ? { from: 'library' as const } : {}) }} name={p.title} className="wcp-songs" />
        <button
          type="button"
          className="ws-add wcp-add"
          aria-label={`Save or pin the playlist ${p.title}`}
          aria-haspopup="menu"
          aria-expanded={menu?.id === p.id}
          {...tip('Save or pin', { beside: '.w-card, .lib' })}
          onClick={(e) => {
            const anchor = e.currentTarget;
            setMenu((m) => (m?.id === p.id ? null : { id: p.id, anchor }));
          }}
        >
          <IconPlus size={20} aria-hidden="true" />
        </button>
      </li>
    );
  };

  const menuList = menu && lists.state === 'ok' ? lists.value.items.find((p) => p.id === menu.id) : undefined;
  const host = root.current?.closest<HTMLElement>('.w-card, .lib') ?? null;
  let panel;
  if (tab === 'uploads') {
    if (uploads.state === 'loading') panel = <YtEmpty text="Reading the uploads" />;
    else if (uploads.state === 'failed') panel = <YtState problem={uploads.problem} onRetry={() => setUploadsTry((n) => n + 1)} />;
    else if (uploads.value.list.length === 0) panel = <YtEmpty text="No uploads yet." />;
    else panel = <ol className="wcp-list">{uploads.value.list.map(uploadTile)}</ol>;
  } else if (!ready) panel = <YtEmpty text="Sign in to YouTube in Tools to see this channel's playlists." />;
  else if (lists.state === 'loading') panel = <YtEmpty text="Reading the playlists" />;
  else if (lists.state === 'failed') panel = <YtState problem={lists.problem} onRetry={() => setListsTry((n) => n + 1)} />;
  else if (lists.value.items.length === 0) panel = <YtEmpty text="No public playlists." />;
  else panel = <ol className="wcp-list">{lists.value.items.map(listTile)}</ol>;

  return (
    <div ref={root} hidden={covered} className="ws wcp" role="region" aria-label={`Channel ${name}`} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="wcp-head">
        <button type="button" className="wcp-back" aria-label={backTo} {...tip(backTo, { beside: '.w-card, .lib' })} onClick={closeChannelPage}>
          <IconChevronLeft size={20} stroke={2.4} aria-hidden="true" />
        </button>
        <ChannelFace key={`${id}:${pic ?? ''}`} item={face} />
        <span className="wcp-who">
          {/* A name or counts read late are a new element, so an open tip with the old ones closes. */}
          <span key={`name:${name}`} className="wcp-name" {...nameTip(name)}>
            {name}
          </span>
          {facts ? (
            <span key={`facts:${facts}`} className="wcp-facts" {...nameTip(facts)}>
              {facts}
            </span>
          ) : null}
        </span>
        <FollowButton channel={{ id, title: name, pic: pic ?? null }} onRefused={setRefused} className="wcp-follow" />
      </div>
      <div className="wcp-tabs" role="tablist" aria-label="Channel">
        {TABS.map(tabButton)}
      </div>
      <div ref={scroll} className="ws-scroll wcp-scroll" role="tabpanel" id={`wcp-panel-${tab}`} aria-labelledby={`wcp-tab-${tab}`} tabIndex={0}>
        {panel}
      </div>
      {menu && menuList && host ? <PlaylistMenu list={menuList} anchor={menu.anchor} host={host} limit={scroll.current} onClose={() => setMenu(null)} /> : null}
      {refused ? (
        <div className="w-err" role="alert">
          {refused}
        </div>
      ) : null}
    </div>
  );
}
