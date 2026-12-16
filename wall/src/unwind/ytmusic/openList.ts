import type { YtVideo } from '../../music/youtube';
import { openList as openSongsPage } from '../watch/songsOpen';
import type { SaveRef } from './musicLists';
import { playFrom } from './queue';
import { openPlaylist } from './store';

/** What a cover stands for: an album, a playlist or one video. */
export type ListRef = SaveRef;

/** A cover's video as the queue takes it. YouTube Music's page gives no length, so it is 0 (shown as nothing). */
const toVideo = (r: ListRef): YtVideo => ({ id: r.id, title: r.title, channel: r.by ?? '', seconds: 0, thumb: r.thumb, playable: 'yes' });

/**
 * How a Saved cover opens, and every cover's Play and Shuffle. An album or a playlist opens its songs in Listen's own
 * library, the way a YouTube Music search tile does; a video plays on the wall, followed by the videos after it in `shelf`.
 */
export function openList(ref: ListRef, shelf: readonly ListRef[] = [ref], auto?: 'play' | 'shuffle'): void {
  if (ref.kind === 'video') {
    const videos = shelf.filter((r) => r.kind === 'video');
    playFrom(videos.map(toVideo), videos.findIndex((r) => r.id === ref.id), { list: 'newvideos' });
    return;
  }
  openPlaylist({ id: ref.id, title: ref.title, count: ref.count ?? 0, thumb: ref.thumb, music: true }, auto);
}

/**
 * How a Discover cover opens: an album or a playlist on the songs page of the Watch card, where nothing plays until it is
 * asked to. That brings Unwind's Watch tab up; Listen keeps the Discover tab for the way back. A video plays, as above.
 */
export function openCover(ref: ListRef, shelf?: readonly ListRef[]): void {
  if (ref.kind === 'video') openList(ref, shelf);
  else openSongsPage({ kind: 'playlist', id: ref.id, name: ref.title, cover: ref.thumb, count: ref.count });
}
