import { useState, type SyntheticEvent } from 'react';
import { rowThumb, safeThumb } from '../ytmusic/model';
import { YtThumb } from '../ytmusic/YtParts';
import type { HistoryEntry } from './history';
import { ownThumb } from './OwnParts';
import { artFailed, markArtFailed } from './pinArtModel';
import { LookCover, SquareCover } from './PlaylistCover';
import type { SavedItem } from './saved';

/** YouTube answers a missing video frame with a grey 120 by 90 picture, which loads without an error; a real one is 320 by 180. */
const isPlaceholder = (img: HTMLImageElement) => img.naturalWidth === 120 && img.naturalHeight === 90;

/**
 * The picture of a Played row. A video or live stream has its own. The history keeps no picture for a playlist, so one is found as the
 * row is drawn, from what the wall already holds: the cover kept with the saved list, else the picture of the song it stopped on, else
 * the look the owner gave the saved list, else the plain music note tile. One that does not load gives way to the next (and is not
 * tried again this session). Nothing is read from YouTube for it and nothing is written to the history.
 */
export function PlayedPic({ entry, saved }: { entry: HistoryEntry; saved?: SavedItem }) {
  const [, rerender] = useState(0);
  if (entry.kind !== 'playlist') return <YtThumb src={rowThumb({ id: entry.id, thumb: entry.thumb ?? null })} className="wh-thumb" />;
  const failed = (address: string) => {
    markArtFailed(address);
    rerender((n) => n + 1);
  };
  const usable = (address: string | null | undefined) => (address && !artFailed(address) ? safeThumb(address) : null);

  const cover = usable(saved?.cover);
  const address = entry.video ? ownThumb.url(entry.video) : null;
  const frame = usable(address);
  if (cover)
    return (
      <span className="sp-cover wh-thumb" data-pic="cover">
        <SquareCover key={cover} src={cover} onFail={() => failed(saved!.cover!)} />
      </span>
    );
  if (frame)
    return (
      <span className="sp-cover wh-thumb" data-pic="song">
        <img
          key={frame}
          src={frame}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          draggable={false}
          onError={() => failed(address!)}
          onLoad={(e: SyntheticEvent<HTMLImageElement>) => {
            if (isPlaceholder(e.currentTarget)) failed(address!);
          }}
        />
      </span>
    );
  if (saved?.look)
    return (
      <span className="sp-cover wh-thumb" data-pic="look">
        <LookCover look={saved.look} />
      </span>
    );
  return <YtThumb src={null} className="wh-thumb" />;
}
