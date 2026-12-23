import { useMemo } from 'react';
import { compactCount } from '../ytmusic/model';
import { useYoutubeStatus, youtubeReady } from '../ytmusic/status';
import { uploadsList, useChannelData, type ChannelData, type ChanVideo, type VideoPages } from './channelBrowse';
import { CHANNEL_SORTS, channelVideos, matchVideos, sortVideos, useChannelView, type ChannelSort } from './channelView';

export interface ChannelUploads {
  data: ChannelData;
  /** Signed in to YouTube: the uploads playlist, the counts and the playlists can be read. */
  ready: boolean;
  listId: string;
  pages: VideoPages | undefined;
  /** The order in use: the one picked, or Newest where the views are not known. */
  sort: ChannelSort;
  sorts: typeof CHANNEL_SORTS;
  /** Every video known, newest first, and those that show: in the order picked, with the words typed in their name. */
  all: ChanVideo[];
  shown: ChanVideo[];
  /** Another order or words need the rest of the list. */
  wantsAll: boolean;
  /** The count that goes with the channel's own videos: its own total while more can load, else what shows. Empty while nothing is known. */
  count: string;
}

/** A channel's own videos as both pages show them. `words` narrow them by name. */
export function useChannelUploads(id: string, words = ''): ChannelUploads {
  const data = useChannelData(id);
  const ready = useYoutubeStatus(youtubeReady);
  const picked = useChannelView((s) => s.sort);
  const listId = uploadsList(id);
  // Signed out, what an earlier sign-in read is not used: the page is the feed's, as its reads would be.
  const pages = ready ? data.videos[listId] : undefined;
  const full = !!pages && (pages.loaded || pages.items.length > 0);
  // The views come with the uploads playlist: without it (signed out, or a failed read) that order is not offered.
  const viewless = !ready || (!full && pages?.problem != null);
  const sort = viewless && picked === 'views' ? 'newest' : picked;
  const all = useMemo(() => channelVideos(data, pages?.items), [data, pages?.items]);
  const shown = useMemo(() => sortVideos(matchVideos(all, words), sort), [all, words, sort]);
  const more = ready && (full ? pages.next !== null || !pages.loaded : pages?.problem == null);
  const total = data.info?.videos ?? null;
  const known = data.feed.state === 'ok' || full;
  const count = more && total !== null ? compactCount(Math.max(total, all.length)) : !known ? '' : `${all.length}${more && full ? '+' : ''}`;
  return { data, ready, listId, pages, sort, sorts: viewless ? CHANNEL_SORTS.filter((s) => s.id !== 'views') : CHANNEL_SORTS, all, shown, wantsAll: sort !== 'newest' || words.trim() !== '', count };
}
