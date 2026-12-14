import { create } from 'zustand';
import { refKey, type WatchRef } from './links';

/**
 * The title of the video a YouTube playlist in Watch's frame is on, as the player reported it (`videoData.title`).
 * The store's `report.title` holds a single video's or live stream's title only (history, the shown title and the
 * saved label read it), so a playlist's current video is kept here, apart, under the playlist's key. Listen reads it to
 * know that the Windows session (titled with the current video, not the playlist's name) is Watch's own.
 */
interface PlaylistNow {
  /** The playlist this title belongs to (`playlist:id`), or null. */
  key: string | null;
  title: string | null;
}

export const usePlaylistNow = create<PlaylistNow>(() => ({ key: null, title: null }));

/** The player's report for a playlist's current video: kept only for a playlist, only when the title changed. */
export function takePlaylistTitle(item: WatchRef, title: string | undefined): void {
  if (item.kind !== 'playlist' || !title) return;
  const key = refKey(item);
  const cur = usePlaylistNow.getState();
  if (cur.key === key && cur.title === title) return;
  usePlaylistNow.setState({ key, title });
}

/** The current video's title for this item when it is the playlist the title was reported for; null otherwise. */
export function playlistTitleFor(item: WatchRef | null | undefined, now: PlaylistNow): string | null {
  return item && item.kind === 'playlist' && now.key === refKey(item) ? now.title : null;
}
