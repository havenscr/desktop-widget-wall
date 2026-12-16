import type { YtVideo } from '../../music/youtube';
import type { SaveRef } from './musicLists';
import { playFrom } from './queue';
import { openPlaylist } from './store';

/** What a cover stands for: an album, a playlist or one video. */
export type ListRef = SaveRef;

/** A cover's video as the queue takes it. YouTube Music's page gives no length, so it is 0 (shown as nothing). */
const toVideo = (r: ListRef): YtVideo => ({ id: r.id, title: r.title, channel: r.by ?? '', seconds: 0, thumb: r.thumb, playable: 'yes' });

/**
 * The one place a Discover or Saved cover opens through. An album or a playlist opens its songs the way a YouTube Music
 * search tile does; a video plays on the wall, followed by the videos after it in `shelf`.
 */
export function openList(ref: ListRef, shelf: readonly ListRef[] = [ref], auto?: 'play' | 'shuffle'): void {
  if (ref.kind === 'video') {
    const videos = shelf.filter((r) => r.kind === 'video');
    playFrom(videos.map(toVideo), videos.findIndex((r) => r.id === ref.id), { list: 'newvideos' });
    return;
  }
  openPlaylist({ id: ref.id, title: ref.title, count: ref.count ?? 0, thumb: ref.thumb, music: true }, auto);
}
