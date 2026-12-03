import { useEffect } from 'react';
import { create } from 'zustand';
import { youtube } from '../../music/youtube';
import { loadFeeds, mergeFeeds, newestUpload, newUploads, saveFeeds, type ChannelFeed, type ChannelFeeds } from './channelFeeds';
import type { NewestAt } from './listView';
import { askDetails } from './ownDetails';
import type { SavedItem } from './saved';
import { useWatchStore } from './store';

/** The feeds are read when the card opens and then this often, only while a channel is saved (Rust serves a read under 30 minutes old from its cache). */
export const CHANNEL_REFRESH_MS = 30 * 60 * 1000;
/** Asked again this soon when a read ran out of time before reaching some channel (Rust marks it `pending`). */
export const CHANNEL_PENDING_RETRY_MS = 2 * 60 * 1000;
/** Asked again this soon when Rust answered that a read was already running. */
export const CHANNEL_BUSY_RETRY_MS = 10 * 1000;

/**
 * An upload of this many seconds or fewer counts as a Short. This is a duration heuristic, not YouTube's own flag (the feed does
 * not carry one, and Shorts can now run up to three minutes): a long video is never taken for a Short, a short vertical clip
 * near the limit may be. It uses the signed-in details read the list already has (`askDetails`: cached per id, 1 quota unit per 50
 * ids); signed out there are no durations, so every upload counts. A Short is not counted as new; it still plays and sorts as the
 * channel's newest upload (a channel with only Shorts plays its newest and shows no new count).
 */
export const SHORT_SECONDS = 180;

interface ChannelState {
  feeds: ChannelFeeds;
  /** Upload ids known to be Shorts (this session only: a duration is asked again next time, from the cache or one cheap call). */
  shorts: Readonly<Record<string, true>>;
  /** True once a read has finished (answered or not): before it, a channel with no copy reads "Checking", after it "No uploads found". */
  loaded: boolean;
  /** True while a read runs or another is queued behind it: a channel with no copy yet reads "Checking", not "Could not check". */
  busy: boolean;
}

export const useChannelStore = create<ChannelState>(() => ({ feeds: loadFeeds(), shorts: {}, loaded: false, busy: false }));

let inflight = false;
/** A refresh was asked for while one ran: it runs once more when that one ends (the ids are read fresh then). */
let again = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** False once the Watch card has gone: a read still in flight then arms no retry timer. */
let live = true;

function clearRetry(): void {
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
}

function retryIn(ms: number): void {
  clearRetry();
  if (!live) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void refreshChannels();
  }, ms);
}

/** The saved channels' ids, in list order. */
export function channelIds(saved: readonly SavedItem[]): string[] {
  return saved.filter((i) => i.kind === 'channel').map((i) => i.id);
}

/**
 * Read the feeds of every saved channel. A call while one runs is not dropped: it runs once more when the first ends, with the ids
 * read again then (a channel added mid-read is not left on "No uploads found"). Never throws.
 */
export async function refreshChannels(): Promise<void> {
  if (inflight) {
    again = true;
    return;
  }
  const ids = channelIds(useWatchStore.getState().saved);
  if (ids.length === 0) return;
  inflight = true;
  useChannelStore.setState({ busy: true });
  try {
    let answer;
    try {
      answer = await youtube.channelFeeds(ids.slice(0, 50));
    } catch (e) {
      // Rust runs one read at a time: when it says so, ask again shortly.
      if (/busy/i.test(String((e as { message?: unknown } | null)?.message ?? e))) retryIn(CHANNEL_BUSY_RETRY_MS);
      return;
    }
    if (!Array.isArray(answer)) return;
    if (answer.some((a) => a?.pending === true)) retryIn(CHANNEL_PENDING_RETRY_MS);
    const st = useWatchStore.getState();
    const now = channelIds(st.saved);
    const feeds = mergeFeeds(useChannelStore.getState().feeds, answer, now);
    saveFeeds(feeds);
    useChannelStore.setState({ feeds });
    // A channel is named from its feed once, unless the owner named it.
    for (const id of now) if (feeds[id]?.name) st.fillChannelName(`channel:${id}`, feeds[id]!.name);
    // Signed in, the durations tell Shorts from videos; signed out nothing is asked and every upload counts.
    const uploads = now.flatMap((id) => feeds[id]?.uploads.map((u) => u.id) ?? []);
    if (uploads.length > 0) {
      askDetails(uploads, (id, info) => {
        if (info.seconds === undefined || info.seconds <= 0 || info.seconds > SHORT_SECONDS) return;
        const cur = useChannelStore.getState().shorts;
        if (!cur[id]) useChannelStore.setState({ shorts: { ...cur, [id]: true } });
      });
    }
  } finally {
    inflight = false;
    const next = again && live;
    again = false;
    useChannelStore.setState({ loaded: true, busy: next });
    if (next) void refreshChannels();
  }
}

/**
 * Keeps the feeds fresh for the Watch card: a read when the card mounts or a channel is added, then every 30 minutes, all of it
 * only while at least one channel is saved (nothing is read, and no timer runs, otherwise).
 */
export function useChannelRefresh(): void {
  const key = useWatchStore((s) => channelIds(s.saved).join(','));
  useEffect(() => {
    if (!key) return;
    live = true;
    void refreshChannels();
    const id = setInterval(() => void refreshChannels(), CHANNEL_REFRESH_MS);
    return () => {
      clearInterval(id);
      live = false;
      clearRetry();
    };
  }, [key]);
}

/** What a channel row shows, worked out from its feed and what is known of its uploads. */
export interface ChannelView {
  /** The upload the row plays: the newest, a Short or not. */
  newest: { id: string; title: string; at: number } | undefined;
  /** Uploads after the owner last looked, Shorts left out. */
  fresh: number;
  /** What a row without an upload says: still reading, could not read, or read and none there. */
  state: 'ok' | 'checking' | 'failed' | 'empty';
  /** True while no read has finished and there is no copy yet. */
  checking: boolean;
}

export function channelView(item: SavedItem, feed: ChannelFeed | undefined, shorts: Readonly<Record<string, true>>, loaded: boolean, busy = false): ChannelView {
  const isShort = (id: string) => shorts[id] === true;
  const newest = newestUpload(feed);
  // A missing feed is failed only once a read has finished without it; while one runs or waits it is still being checked.
  const checking = !newest && ((!feed && (!loaded || busy)) || feed?.pending === true);
  const state = newest ? 'ok' : checking ? 'checking' : !feed || feed.stale ? 'failed' : 'empty';
  return { newest, fresh: newUploads(feed, item.seenAt, isShort).length, state, checking };
}

/** The feeds, the Shorts known so far and whether a read has finished; a component rerenders when any of them changes. */
export function useChannelData(): ChannelState {
  return useChannelStore();
}

/** The sort's way to date a channel: the time of its newest upload (a Short counts), in seconds. */
export function newestAtFor(state: Pick<ChannelState, 'feeds'> & Partial<Pick<ChannelState, 'shorts'>>): NewestAt {
  return (item) => newestUpload(state.feeds[item.id])?.at;
}


/** Tests only. */
export function resetChannels(): void {
  inflight = false;
  again = false;
  clearRetry();
  live = true;
  useChannelStore.setState({ feeds: {}, shorts: {}, loaded: false, busy: false });
}
