import { useSyncExternalStore } from 'react';
import { askDetails } from './ownDetails';
import { validId } from './links';

/** The most pairs kept; the oldest goes first. */
const MAX_PAIRS = 2400;

/**
 * Which channel each video belongs to, for this session only (never stored). Filled from what the wall already
 * holds (a search answer, a channel's upload played from the list), so the now-playing channel link opens with
 * no YouTube call when the pair is known. Both ids are checked before they go in.
 */
const pairs = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version += 1;
  for (const fn of listeners) fn();
}

/** Remember that a video belongs to a channel; a pair that does not pass is dropped. */
export function noteChannel(videoId: unknown, channelId: unknown): void {
  if (!validId('video', videoId) || !validId('channel', channelId)) return;
  if (pairs.get(videoId) === channelId) return;
  pairs.delete(videoId);
  pairs.set(videoId, channelId);
  while (pairs.size > MAX_PAIRS) pairs.delete(pairs.keys().next().value as string);
  changed();
}

/** Remember every pair a list of videos carries (a search answer). */
export function noteChannels(videos: readonly { id?: unknown; channelId?: unknown }[]): void {
  for (const v of videos) if (v) noteChannel(v.id, v.channelId);
}

/** The channel of a video when this session already knows it, else null. */
export function knownChannel(videoId: string | null | undefined): string | null {
  return videoId ? (pairs.get(videoId) ?? null) : null;
}

/**
 * The channel of a video: from the session's pairs (no call), else one details read (signed in only, cached for the
 * session, so a second tap sends nothing). Null when it cannot be found out.
 */
export function findChannel(videoId: string): Promise<string | null> {
  const known = knownChannel(videoId);
  if (known) return Promise.resolve(known);
  if (!validId('video', videoId)) return Promise.resolve(null);
  return new Promise((resolve) => {
    askDetails(
      [videoId],
      (id, info) => {
        if (validId('channel', info.channelId)) {
          noteChannel(id, info.channelId);
          resolve(info.channelId);
        } else resolve(null);
      },
      () => resolve(null),
    );
  });
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Whether this session knows the channel of `videoId`, kept current as pairs come in. */
export function useKnowsChannel(videoId: string | null): boolean {
  useSyncExternalStore(subscribe, () => version);
  return knownChannel(videoId) !== null;
}

/** Tests only. */
export function resetChannelOf(): void {
  pairs.clear();
  changed();
}
