import { create } from 'zustand';
import type { YtUpload } from '../../music/youtube';
import { MAX_VIDEOS, type ChannelData, type ChanVideo, type VideoPages } from './channelBrowse';
import { isMode, type ListMode } from './listViewStore';

/** How a channel's videos are ordered and drawn, shared by the small card and the big panel, and kept apart from the list's own. */
export const CHANNEL_VIEW_KEY = 'wall2-watch-channel-view';
export type ChannelSort = 'newest' | 'oldest' | 'views' | 'longest';
export const CHANNEL_SORTS: readonly { id: ChannelSort; label: string; short: string }[] = [
  { id: 'newest', label: 'Newest', short: 'Newest' },
  { id: 'oldest', label: 'Oldest', short: 'Oldest' },
  { id: 'views', label: 'Most watched', short: 'Watched' },
  { id: 'longest', label: 'Longest', short: 'Longest' },
];
/** A playlist's videos stand in its own order until another is picked, so the first choice says so there. */
export const LIST_SORTS: typeof CHANNEL_SORTS = [{ id: 'newest', label: 'Playlist order', short: 'Playlist' }, ...CHANNEL_SORTS.slice(1)];

interface Saved { sort: ChannelSort; mode: ListMode }

export function parseChannelView(raw: string | null): Saved {
  const out: Saved = { sort: 'newest', mode: 'large' };
  try {
    const v = JSON.parse(raw ?? 'null') as Record<string, unknown> | null;
    const sort = CHANNEL_SORTS.find((s) => s.id === v?.sort);
    if (sort) out.sort = sort.id;
    if (isMode(v?.mode)) out.mode = v.mode;
  } catch {
    /* the defaults */
  }
  return out;
}

function load(): Saved {
  try {
    return parseChannelView(localStorage.getItem(CHANNEL_VIEW_KEY));
  } catch {
    return parseChannelView(null);
  }
}

export const useChannelView = create<Saved>(() => load());

function keep(change: Partial<Saved>): void {
  useChannelView.setState(change);
  try {
    const { sort, mode } = useChannelView.getState();
    localStorage.setItem(CHANNEL_VIEW_KEY, JSON.stringify({ sort, mode }));
  } catch {
    /* kept for this session */
  }
}
export const pickChannelSort = (sort: ChannelSort): void => keep({ sort });
export const pickChannelMode = (mode: ListMode): void => keep({ mode });

/** Tests only: read the kept choice again. */
export const resetChannelView = (): void => useChannelView.setState(load());

/** The videos in an order. `list` comes newest first (a playlist: in its own order); what an order needs and a video lacks sorts last, and equals keep their place. */
export function sortVideos(list: readonly ChanVideo[], sort: ChannelSort): ChanVideo[] {
  if (sort === 'newest') return [...list];
  if (sort === 'oldest') {
    const day = (v: ChanVideo) => v.at ?? Number.MAX_VALUE;
    return [...list].reverse().sort((a, b) => day(a) - day(b));
  }
  const of = (v: ChanVideo) => (sort === 'views' ? v.views : v.seconds) ?? -1;
  return [...list].sort((a, b) => of(b) - of(a));
}

/** The videos whose name holds every word typed. */
export function matchVideos(list: readonly ChanVideo[], words: string): ChanVideo[] {
  const all = words.toLowerCase().split(/\s+/).filter(Boolean);
  return all.length ? list.filter((v) => all.every((w) => v.title.toLowerCase().includes(w))) : [...list];
}

const fromFeed = (u: YtUpload, known: ChannelData['known']): ChanVideo => ({ id: u.id, title: u.title, at: u.at, seconds: known[u.id]?.seconds ?? null, views: known[u.id]?.views ?? null, off: null });

/**
 * A channel's own videos, newest first: the uploads playlist once its first page is in, else the feed's newest 15. The feed's
 * exact time of a video stays, so the ages do not change as the playlist takes over, and a video newer than all the playlist
 * knows (Rust keeps a page an hour) stays on top. One the playlist gives as private or removed never comes back from the feed.
 */
export function channelVideos(data: ChannelData, pages: Pick<VideoPages, 'items' | 'gone'> | undefined): ChanVideo[] {
  const feed = data.feed.state === 'ok' ? data.feed.value.list : [];
  const { items: uploads, gone } = pages ?? { items: [], gone: [] };
  if (uploads.length + gone.length === 0) return feed.map((u) => fromFeed(u, data.known));
  const at = new Map(feed.map((u) => [u.id, u.at]));
  const have = new Set([...gone, ...uploads.map((v) => v.id)]);
  const first = feed.findIndex((u) => have.has(u.id));
  const newer = first > 0 ? feed.slice(0, first) : [];
  return [...newer.map((u) => fromFeed(u, data.known)), ...uploads.map((v) => (at.has(v.id) ? { ...v, at: at.get(v.id)! } : v))].slice(0, MAX_VIDEOS);
}
