import { cleanText } from './saved';
import { validId } from './links';
import type { YtChannelFeed, YtUpload } from '../../music/youtube';

/**
 * The latest feed answers, kept apart from the saved list (its own key) so the list and its v1 backup stay small.
 * Every read is strict: ids by shape, titles through `cleanText`, times in range, at most 50 channels of 15 uploads.
 */
export const FEEDS_KEY = 'wall2-watch-channel-feeds';
export const MAX_FEED_CHANNELS = 50;
export const MAX_UPLOADS = 15;
const MAX_STORED = 400_000;
const FIRST = Date.UTC(2005, 0, 1) / 1000;
const DAY = 86_400;

export interface ChannelFeed {
  name: string;
  /** The last read failed: the uploads (if any) are an older copy. */
  stale: boolean;
  /** The read ran out of time before reaching this channel: ask again soon (no copy yet reads "Checking for uploads"). */
  pending: boolean;
  uploads: YtUpload[];
}
export type ChannelFeeds = Record<string, ChannelFeed>;

function upload(v: unknown, nowSec: number): YtUpload | null {
  if (!v || typeof v !== 'object') return null;
  const { id, title, at } = v as Record<string, unknown>;
  if (!validId('video', id)) return null;
  if (typeof at !== 'number' || !Number.isInteger(at) || at < FIRST || at > nowSec + DAY) return null;
  return { id, title: cleanText(title, 200) || 'Untitled', at };
}

/** One feed answer, checked: false when the id is not a channel id. */
export function cleanFeed(id: unknown, v: unknown, nowSec: number): ChannelFeed | null {
  if (!validId('channel', id) || !v || typeof v !== 'object') return null;
  const { name, stale, pending, uploads } = v as Record<string, unknown>;
  const list: YtUpload[] = [];
  if (Array.isArray(uploads)) {
    for (const u of uploads) {
      const clean = upload(u, nowSec);
      if (clean) list.push(clean);
      if (list.length >= MAX_UPLOADS) break;
    }
  }
  list.sort((a, b) => b.at - a.at);
  return { name: cleanText(name, 100), stale: stale === true, pending: pending === true, uploads: list };
}

export function parseFeeds(raw: string | null, now = Date.now()): ChannelFeeds {
  if (!raw || raw.length > MAX_STORED) return {};
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: ChannelFeeds = {};
  for (const [id, feed] of Object.entries(v as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_FEED_CHANNELS) break;
    const clean = cleanFeed(id, feed, Math.floor(now / 1000));
    if (clean) out[id] = clean;
  }
  return out;
}

export function loadFeeds(): ChannelFeeds {
  try {
    return parseFeeds(localStorage.getItem(FEEDS_KEY));
  } catch {
    return {};
  }
}

export function saveFeeds(feeds: ChannelFeeds): void {
  try {
    localStorage.setItem(FEEDS_KEY, JSON.stringify(feeds));
  } catch {
    /* the feeds stay for this session */
  }
}

/**
 * The page's feeds after an answer: each answered channel replaces its copy; channels no longer saved are dropped. A successful
 * empty answer is accepted (the channel has no uploads); the earlier uploads are kept only when the answer is a failed or unread one
 * (`stale` or `pending`) that carries none.
 */
export function mergeFeeds(old: ChannelFeeds, answer: readonly YtChannelFeed[], savedIds: readonly string[], now = Date.now()): ChannelFeeds {
  const keep = new Set(savedIds);
  const out: ChannelFeeds = {};
  for (const id of savedIds) if (old[id]) out[id] = old[id];
  for (const a of answer) {
    if (!keep.has(a.id)) continue;
    const clean = cleanFeed(a.id, a, Math.floor(now / 1000));
    if (!clean) continue;
    const keepOld = (clean.stale || clean.pending) && clean.uploads.length === 0 && out[a.id];
    out[a.id] = { ...clean, name: clean.name || out[a.id]?.name || '', uploads: keepOld ? out[a.id]!.uploads : clean.uploads };
  }
  return out;
}

/** The channel's uploads that count as new: after `seenAt` (ms) and, when details are known, not a Short. */
export function newUploads(feed: ChannelFeed | undefined, seenAt: number | undefined, isShort: (id: string) => boolean = () => false): YtUpload[] {
  if (!feed) return [];
  return feed.uploads.filter((u) => u.at * 1000 > (seenAt ?? 0) && !isShort(u.id));
}

/** The upload a channel row plays and sorts by: its newest, a Short or not (Shorts are left out of the "N new" count only). */
export function newestUpload(feed: ChannelFeed | undefined): YtUpload | undefined {
  return feed?.uploads[0];
}
