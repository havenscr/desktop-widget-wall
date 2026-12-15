import { refKey } from './links';
import type { OwnVideo } from './ownLists';
import { makeLibraryPin, pinKey, pinnedAt, usePins, validPlaylistArt } from './pins';
import { useWatchStore } from './store';

/** The key a searched video has in the Watch list and in the pins. */
export function videoKey(id: string): string {
  return refKey({ kind: 'video', id });
}

/** The Watch list key this video is saved under: a pasted /live/ link saves it as a live stream, a search result as a video. Null when it is not saved. */
export function savedKey(id: string): string | null {
  const keys = [videoKey(id), refKey({ kind: 'live', id })];
  return keys.find((k) => useWatchStore.getState().saved.some((i) => refKey(i) === k)) ?? null;
}

/** True when the video is in the Watch list (as a video or as a live stream). */
export function isSaved(id: string): boolean {
  return savedKey(id) !== null;
}

/** Save the video in the Watch list with its title, length and views; an error line when the list refuses it, else null. */
export function saveVideo(video: OwnVideo): string | null {
  const st = useWatchStore.getState();
  const refused = st.addRef({ kind: 'video', id: video.id }, false, { seconds: video.seconds, views: video.views ?? undefined, uploaded: video.published });
  if (refused) return refused;
  if (video.title) st.fillLabel(videoKey(video.id), video.title);
  return null;
}

/** The Save to Watch list toggle: out of the list when it is in, in when it is not. An error line, or null. */
export function toggleSaved(video: OwnVideo): string | null {
  const had = savedKey(video.id);
  if (had) {
    useWatchStore.getState().unsave(had);
    return null;
  }
  return saveVideo(video);
}

/** What `pinRef` can pin: a found video or a found playlist. */
export type PinnableRef = { kind: 'video' | 'playlist'; id: string };

/** The Watch list key this video or playlist is saved under, or null when it is not saved. */
export function savedRefKey(ref: PinnableRef): string | null {
  if (ref.kind === 'video') return savedKey(ref.id);
  const key = refKey(ref);
  return useWatchStore.getState().saved.some((i) => refKey(i) === key) ? key : null;
}

/** The end of the line `pinRef` returns when a full list pinned the item as a library pin only (a pin that went through). */
export const PINNED_ONLY = 'Pinned only.';

/**
 * Save a found playlist in the Watch list with its title; an error line when the list refuses it, else null. The title goes
 * on as a found name (`fillPlaylistName`), never as a typed one, and no open name field is touched. `art` is the picture the result
 * showed: kept as the row's cover when it is a YouTube Music list's own (`goodCover`).
 */
export function savePlaylist(id: string, title: string, art?: string | null): string | null {
  const st = useWatchStore.getState();
  const refused = st.addRef({ kind: 'playlist', id }, false, { cover: art });
  if (refused) return refused;
  if (title) st.fillPlaylistName(refKey({ kind: 'playlist', id }), title);
  return null;
}

/**
 * Pin a found video or playlist in place `index` and keep it in the Watch list: saved first (unless it already is, by `save`),
 * then pinned by its saved key so the pin shows the list's label. A full list pins it as a library pin anyway (with `art` when
 * it is a playlist picture in the checked shape) and says so. Replacing or removing the pin later leaves the saved item where it
 * is. Returns an error line, or null.
 */
export function pinRef(index: number, ref: PinnableRef, title: string, art: string | null | undefined, save: () => string | null): string | null {
  const pins = usePins.getState();
  const had = savedRefKey(ref);
  if (had) {
    if (ref.kind === 'playlist') useWatchStore.getState().fillCovers([{ id: ref.id, thumb: art }]);
    pins.pin(index, had);
    return null;
  }
  const refused = save();
  if (!refused) {
    pins.pin(index, refKey(ref));
    return null;
  }
  const entry = makeLibraryPin({ kind: ref.kind, id: ref.id, name: title, ...(ref.kind === 'playlist' && validPlaylistArt(art) ? { art } : {}) });
  if (!entry) return refused;
  // A library pin of the same key elsewhere moves here (the pins hold a key once).
  const at = pinnedAt(pins.places, pinKey(entry));
  if (at >= 0 && at !== index) usePins.getState().unpin(at);
  usePins.getState().pinLibrary(index, entry);
  return `${refused} ${PINNED_ONLY}`;
}

/** Pin a searched video in place `index` (see `pinRef`): saved with its title, length and views. */
export function pinSearched(index: number, video: OwnVideo): string | null {
  return pinRef(index, { kind: 'video', id: video.id }, video.title ?? '', null, () => saveVideo(video));
}
