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

/**
 * An upload of this many seconds or fewer counts as a Short. This is a duration heuristic, not YouTube's own flag (the feed does
 * not carry one, and Shorts can now run up to three minutes): a long video is never taken for a Short, a short vertical clip
 * near the limit may be. It uses the signed-in details read the list already has (`askDetails`: cached per id, 1 quota unit per 50
 * ids); signed out there are no durations, so every upload counts. A Short is not counted as new and is not the row's Newest.
 */
export const SHORT_SECONDS = 180;

interface ChannelState {
  feeds: ChannelFeeds;
  /** Upload ids known to be Shorts (this session only: a duration is asked again next time, from the cache or one cheap call). */
  shorts: Readonly<Record<string, true>>;
  /** True once a read has finished (answered or not): before it, a channel with no copy reads "Checking", after it "No uploads found". */
  loaded: boolean;
}

export const useChannelStore = create<ChannelState>(() => ({ feeds: loadFeeds(), shorts: {}, loaded: false }));

let inflight = false;

/** The saved channels' ids, in list order. */
export function channelIds(saved: readonly SavedItem[]): string[] {
  return saved.filter((i) => i.kind === 'channel').map((i) => i.id);
}

/** Read the feeds of every saved channel once (a second call while one runs does nothing). Never throws. */
export async function refreshChannels(): Promise<void> {
  const ids = channelIds(useWatchStore.getState().saved);
  if (ids.length === 0 || inflight) return;
  inflight = true;
  try {
    let answer;
    try {
      answer = await youtube.channelFeeds(ids.slice(0, 50));
    } catch {
      return;
    }
    if (!Array.isArray(answer)) return;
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
    useChannelStore.setState({ loaded: true });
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
    void refreshChannels();
    const id = setInterval(() => void refreshChannels(), CHANNEL_REFRESH_MS);
    return () => clearInterval(id);
  }, [key]);
}

/** What a channel row shows, worked out from its feed and what is known of its uploads. */
export interface ChannelView {
  /** The upload the row plays: the newest that is not a Short. */
  newest: { id: string; title: string; at: number } | undefined;
  /** Uploads after the owner last looked, Shorts left out. */
  fresh: number;
  /** True while no read has finished and there is no copy yet. */
  checking: boolean;
}

export function channelView(item: SavedItem, feed: ChannelFeed | undefined, shorts: Readonly<Record<string, true>>, loaded: boolean): ChannelView {
  const isShort = (id: string) => shorts[id] === true;
  return { newest: newestUpload(feed, isShort), fresh: newUploads(feed, item.seenAt, isShort).length, checking: !loaded && !feed };
}

/** The feeds, the Shorts known so far and whether a read has finished; a component rerenders when any of them changes. */
export function useChannelData(): ChannelState {
  return useChannelStore();
}

/** The sort's way to date a channel: the time of its newest upload that is not a Short, in seconds. */
export function newestAtFor(state: Pick<ChannelState, 'feeds' | 'shorts'>): NewestAt {
  return (item) => newestUpload(state.feeds[item.id], (id) => state.shorts[id] === true)?.at;
}


/** Tests only. */
export function resetChannels(): void {
  inflight = false;
  useChannelStore.setState({ feeds: {}, shorts: {}, loaded: false });
}
