import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { useToolsStore } from '../../tools/store';
import { youtube, type YtChannel, type YtPlaylist, type YtUpload, type YtVideo } from '../../music/youtube';
import { ytProblem, type YtProblem } from '../ytmusic/model';
import { readYoutubeStatus, useYoutubeStatus, youtubeReady } from '../ytmusic/status';
import { cleanFeed } from './channelFeeds';
import { validId } from './links';
import { askDetails } from './ownDetails';
import { cleanText } from './saved';
import { keepMixed, useWatchSearch } from './searchStore';

/**
 * What a channel's page reads, in one place for the small card and the big panel: the public feed (the newest 15), the
 * channel's name and counts, its playlists, its uploads playlist and any playlist picked in the panel. Kept by channel id for
 * as long as a page of that channel is open anywhere, so going wide or back reads nothing again, and an answer for a channel
 * nobody looks at any more is dropped. A page of 50 costs about 2 quota units: one is read only when somebody asked for it.
 */

/** A busy feed read (Rust reads one feed at a time, and the list's refresh may hold it) is asked once more after this. */
export const BUSY_RETRY_MS = 1500;
/** The most videos read of one list: ten pages of 50. */
export const MAX_VIDEOS = 500;
const MAX_LIST_PAGES = MAX_VIDEOS / 50;
/** The most playlists a page shows (Rust reads one page of 50). */
const MAX_LISTS = 50;

export type Load<T> = { state: 'loading' } | { state: 'ok'; value: T } | { state: 'failed'; problem: YtProblem };

/** One video of a channel. `at` is when it went up (seconds since 1970); what is not known is null. */
export interface ChanVideo {
  id: string;
  title: string;
  at: number | null;
  seconds: number | null;
  views: number | null;
  /** Why it will not play on the wall: left out by its owner's settings or this country; null when it can. */
  off: 'embed' | 'region' | null;
}

/** A playlist read page by page. */
export interface VideoPages {
  items: ChanVideo[];
  /** The ids YouTube gave as private or removed: the feed may still name them, and they do not show. */
  gone: string[];
  next: string | null;
  pages: number;
  loading: boolean;
  loaded: boolean;
  problem: YtProblem | null;
  /** The token of the next page is dead: the next read starts from the first page, and what it brings takes the place of all this. */
  restart: boolean;
}

export interface ChannelData {
  info: YtChannel | null;
  feed: Load<{ name: string; list: YtUpload[] }>;
  /** Lengths and views of the feed's videos (signed in), until the uploads playlist answers. */
  known: Record<string, { seconds?: number; views?: number }>;
  lists: Load<{ items: YtPlaylist[]; total: number }>;
  /** By playlist id: the uploads playlist, and the playlists picked in the panel. */
  videos: Record<string, VideoPages>;
}

const noPages = (): VideoPages => ({ items: [], gone: [], next: null, pages: 0, loading: false, loaded: false, problem: null, restart: false });
const NO_PAGES = noPages();
const blank = (): ChannelData => ({ info: null, feed: { state: 'loading' }, known: {}, lists: { state: 'loading' }, videos: {} });
const BLANK = blank();

export const useChannelBrowse = create<{ channels: Record<string, ChannelData> }>(() => ({ channels: {} }));

/** The playlist YouTube keeps of everything a channel put up: `UU` and the channel's id without its `UC`. */
export const uploadsList = (channelId: string): string => `UU${channelId.slice(2)}`;

const get = (id: string): ChannelData | undefined => useChannelBrowse.getState().channels[id];
/** Change one channel's data, only while it is still kept as `from` (an answer for a channel left and opened again is dropped). */
function patch(id: string, change: (c: ChannelData) => Partial<ChannelData>): void {
  const c = get(id);
  if (c) useChannelBrowse.setState((s) => ({ channels: { ...s.channels, [id]: { ...c, ...change(c) } } }));
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const dayAt = (day: unknown): number | null => {
  const t = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  return Number.isFinite(t) ? t / 1000 : null;
};

const isGone = (v: Partial<YtVideo>): boolean => v.playable === 'private' || v.playable === 'removed';
const rowsOf = (items: unknown): Partial<YtVideo>[] => (Array.isArray(items) ? (items as Partial<YtVideo>[]) : []);
/** The ids of a page that are private or removed. */
const goneIds = (items: unknown): string[] => rowsOf(items).flatMap((v) => (v && validId('video', v.id) && isGone(v) ? [v.id] : []));

/** The videos of a page that may show: a real id, not private and not removed. */
export function keepVideos(items: unknown): ChanVideo[] {
  return rowsOf(items).flatMap((v) => {
    if (!v || !validId('video', v.id) || isGone(v)) return [];
    return [{ id: v.id, title: cleanText(v.title, 200) || 'Untitled', at: dayAt(v.published), seconds: num(v.seconds) || null, views: num(v.views), off: v.playable === 'embed' || v.playable === 'region' ? v.playable : null }];
  });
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

/** How many pages of a channel are open, by channel id, and which opening its data belongs to. */
const viewers = new Map<string, number>();
const turns = new Map<string, number>();
let turn = 0;
/** True while the data an answer was asked for is still the data kept. */
const still = (id: string) => {
  const mine = turns.get(id);
  return () => mine !== undefined && turns.get(id) === mine;
};

/** Which sign-in the signed-in reads of a channel belong to. Gone with a sign-out or with the channel, so an answer still out then goes nowhere. */
const signed = new Map<string, number>();
const stillSigned = (id: string) => {
  const mine = signed.get(id);
  return () => mine !== undefined && signed.get(id) === mine;
};

/** Read the feed: a busy answer (one feed read at a time) is asked once more. */
export function readFeed(id: string, again = true): void {
  const here = still(id);
  patch(id, () => ({ feed: { state: 'loading' } }));
  const failed = (problem: YtProblem) => {
    if (problem === 'busy' && again) setTimeout(() => here() && readFeed(id, false), BUSY_RETRY_MS);
    else patch(id, () => ({ feed: { state: 'failed', problem } }));
  };
  youtube.channelFeeds([id]).then(
    (answer) => {
      if (!here()) return;
      const clean = cleanFeed(id, Array.isArray(answer) ? answer.find((a) => a?.id === id) : null, Math.floor(Date.now() / 1000));
      if (!clean || ((clean.pending || clean.stale) && clean.uploads.length === 0)) return failed(clean?.pending ? 'busy' : 'down');
      patch(id, () => ({ feed: { state: 'ok', value: { name: clean.name, list: clean.uploads } } }));
    },
    (e) => here() && failed(ytProblem(e)),
  );
}

function readInfo(id: string): void {
  const here = stillSigned(id);
  youtube.channelInfo(id).then(
    (c) => {
      const kept = keepMixed({ channel: c }).channel;
      if (here() && kept) patch(id, () => ({ info: kept }));
    },
    () => undefined,
  );
}

export function readLists(id: string): void {
  const here = stillSigned(id);
  patch(id, () => ({ lists: { state: 'loading' } }));
  youtube.channelPlaylists(id).then(
    (answer) => here() && patch(id, () => ({ lists: { state: 'ok', value: keepLists(answer) } })),
    (e) => here() && patch(id, () => ({ lists: { state: 'failed', problem: ytProblem(e) } })),
  );
}

/** Whether more of a list can be read: a next page, room under 500, and nothing out or failed. */
export const canRead = (p: VideoPages): boolean => !p.loading && !p.problem && (!p.loaded || (p.next !== null && p.pages < MAX_LIST_PAGES));
/** True when a list holds more than the 500 read of it. */
export const isCapped = (p: VideoPages): boolean => p.next !== null && p.pages >= MAX_LIST_PAGES;

/** Read the first page of a channel's list, or its next one. One read at a time; nothing past 500 videos. `retry` asks again for a page that failed. */
export async function readVideos(id: string, listId: string, retry = false): Promise<void> {
  const cur = get(id)?.videos[listId] ?? NO_PAGES;
  if (!get(id) || !canRead(retry ? { ...cur, problem: null } : cur)) return;
  const here = stillSigned(id);
  // What is shown stays until the answer is in, also when that answer starts the list again.
  const from = cur.restart ? NO_PAGES : cur;
  const put = (change: Partial<VideoPages>) => patch(id, (c) => ({ videos: { ...c.videos, [listId]: { ...(c.videos[listId] ?? NO_PAGES), ...change } } }));
  put({ loading: true, problem: null });
  try {
    const page = await youtube.items(listId, from.next);
    if (!here()) return;
    const have = new Set(from.items.map((v) => v.id));
    const more = keepVideos(page?.items).filter((v) => !have.has(v.id) && have.add(v.id));
    put({ items: [...from.items, ...more].slice(0, MAX_VIDEOS), gone: [...from.gone, ...goneIds(page?.items)], next: typeof page?.next === 'string' && page.next ? page.next : null, pages: from.pages + 1, loading: false, loaded: true, restart: false });
  } catch (e) {
    if (!here()) return;
    const problem = ytProblem(e);
    // `invalid` on a later page means its token is dead: Retry starts from the first page again.
    put({ loading: false, problem, ...(problem === 'invalid' && from.next ? { restart: true } : {}) });
    if (problem === 'needsSignIn' || problem === 'broken' || problem === 'notsetup') void readYoutubeStatus();
  }
}

/** Make the signed-in reads of a channel, once for each sign-in. */
function signIn(id: string): void {
  if (!get(id) || signed.has(id)) return;
  signed.set(id, ++turn);
  readInfo(id);
  readLists(id);
  void readVideos(id, uploadsList(id));
}

/** Signed out: what the sign-in read of the channel's lists goes, and the feed's videos stay. */
function signOut(id: string): void {
  if (signed.delete(id)) patch(id, () => ({ lists: { state: 'loading' }, videos: {} }));
}

/** Keep a channel's data while a page of it is open, and make its reads. */
export function useChannelData(id: string): ChannelData {
  const ready = useYoutubeStatus(youtubeReady);
  const unread = useYoutubeStatus((s) => s.status === null && !s.failed);
  const data = useChannelBrowse((s) => s.channels[id]);
  // Whether YouTube is signed in is read once if nothing has asked yet.
  useEffect(() => {
    if (unread) void readYoutubeStatus();
  }, [unread]);
  // A sign-in or a sign-out happens in the Tools drawer: ask once as it closes.
  const drawerOpen = useToolsStore((s) => s.open);
  const wasOpen = useRef(drawerOpen);
  useEffect(() => {
    if (wasOpen.current && !drawerOpen) void readYoutubeStatus();
    wasOpen.current = drawerOpen;
  }, [drawerOpen]);
  useEffect(() => {
    viewers.set(id, (viewers.get(id) ?? 0) + 1);
    if (!get(id)) {
      turns.set(id, ++turn);
      const found = useWatchSearch.getState().found?.channel;
      useChannelBrowse.setState((s) => ({ channels: { ...s.channels, [id]: { ...blank(), info: found?.id === id ? found : null } } }));
      readFeed(id);
    }
    return () => {
      viewers.set(id, (viewers.get(id) ?? 1) - 1);
      // A moment later: a development build runs a page's first effects twice.
      setTimeout(() => {
        if ((viewers.get(id) ?? 0) > 0) return;
        viewers.delete(id);
        turns.delete(id);
        signed.delete(id);
        useChannelBrowse.setState((s) => {
          const { [id]: _gone, ...channels } = s.channels;
          return { channels };
        });
      }, 0);
    };
  }, [id]);
  useEffect(() => {
    if (ready) signIn(id);
    else signOut(id);
  }, [id, ready]);
  // The feed's lengths and views: one details read when signed in (kept for the session), so the tiles are whole before the uploads answer.
  const feedIds = data?.feed.state === 'ok' ? data.feed.value.list.map((u) => u.id).join(',') : '';
  useEffect(() => {
    if (!ready || !feedIds) return;
    const here = still(id);
    askDetails(feedIds.split(','), (vid, d) => {
      if (here()) patch(id, (c) => ({ known: { ...c.known, [vid]: { ...(d.seconds ? { seconds: d.seconds } : {}), ...(d.views !== undefined ? { views: d.views } : {}) } } }));
    });
  }, [id, feedIds, ready]);
  return data ?? BLANK;
}

/** Tests only. */
export function resetChannelBrowse(): void {
  viewers.clear();
  turns.clear();
  signed.clear();
  useChannelBrowse.setState({ channels: {} });
}
