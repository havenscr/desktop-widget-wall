import { refKey } from './links';
import type { OwnVideo } from './ownLists';
import { makeLibraryPin, pinKey, pinnedAt, usePins } from './pins';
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

/**
 * Pin a searched video in place `index` and keep it in the Watch list: saved first (unless it already is), then pinned by its
 * saved key so the pin shows the list's label. A full list pins it as a library pin anyway and says so. Replacing or removing
 * the pin later leaves the saved item where it is. Returns an error line, or null.
 */
export function pinSearched(index: number, video: OwnVideo): string | null {
  const key = videoKey(video.id);
  const pins = usePins.getState();
  const had = savedKey(video.id);
  if (had) {
    pins.pin(index, had);
    return null;
  }
  const refused = saveVideo(video);
  if (!refused) {
    pins.pin(index, key);
    return null;
  }
  const entry = makeLibraryPin({ kind: 'video', id: video.id, name: video.title ?? '' });
  if (!entry) return refused;
  // A library pin of the same key elsewhere moves here (the pins hold a key once).
  const at = pinnedAt(pins.places, pinKey(entry));
  if (at >= 0 && at !== index) usePins.getState().unpin(at);
  usePins.getState().pinLibrary(index, entry);
  return `${refused} Pinned only.`;
}
