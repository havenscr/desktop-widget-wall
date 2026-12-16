import { create } from 'zustand';
import { refKey, type WatchRef } from './links';

/** Where a playlist is taken up again: the video by its id (shuffle changes the rows), the seconds into it, and shuffle. */
export interface PlaylistPlace {
  video: string;
  /** Whole seconds into that video; 0 is its start. */
  at: number;
  shuffle: boolean;
}

/**
 * The title of the video a YouTube playlist in Watch's frame is on, as the player reported it (`videoData.title`).
 * The store's `report.title` holds a single video's or live stream's title only (history, the shown title and the
 * saved label read it), so a playlist's current video is kept here, apart, under the playlist's key. Listen reads it to
 * know that the Windows session (titled with the current video, not the playlist's name) is Watch's own.
 *
 * A title is taken only from a report for the playlist's own video at the index the player is on (its ids come with
 * the player's reports), so an advert's report or a late one for the video before is never taken. The store is
 * cleared when the play ends or changes (a stop, another item, the same item started again) and in `resetWatch`
 * (`store.ts` calls `clearPlaylistNow`), so a new play never shows the old title before its first report.
 */
interface PlaylistNow {
  /** The playlist this belongs to (`playlist:id`), or null. */
  key: string | null;
  /** The playlist's video ids in order, as the player last reported them (null where one had no id's shape). */
  ids: (string | null)[] | null;
  title: string | null;
}

const EMPTY: PlaylistNow = { key: null, ids: null, title: null };

export const usePlaylistNow = create<PlaylistNow>(() => EMPTY);

export function clearPlaylistNow(): void {
  const cur = usePlaylistNow.getState();
  if (cur.key !== null || cur.ids !== null || cur.title !== null) usePlaylistNow.setState(EMPTY);
}

/**
 * One player report for a playlist: its ids (when it carries them) are kept, and its title is taken only when the
 * report names the video at `index` in those ids. Anything else (no ids yet, no video id, another video) takes nothing.
 */
export function takePlaylistReport(item: WatchRef, report: { ids?: (string | null)[]; videoId?: string; title?: string }, index: number): void {
  if (item.kind !== 'playlist') return;
  const key = refKey(item);
  let cur = usePlaylistNow.getState();
  if (cur.key !== key) cur = { ...EMPTY, key };
  const ids = report.ids ?? cur.ids;
  const title = report.title && report.videoId && ids && ids[index] === report.videoId ? report.title : cur.title;
  if (cur.key === usePlaylistNow.getState().key && ids === cur.ids && title === cur.title) return;
  usePlaylistNow.setState({ key, ids, title });
}

/** The current video's title for this item when it is the playlist the title was reported for; null otherwise. */
export function playlistTitleFor(item: WatchRef | null | undefined, now: Pick<PlaylistNow, 'key' | 'title'>): string | null {
  return item && item.kind === 'playlist' && now.key === refKey(item) ? now.title : null;
}
