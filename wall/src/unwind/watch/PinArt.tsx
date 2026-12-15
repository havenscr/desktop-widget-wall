import { useState } from 'react';
import { PinGlyph, ServiceBadge } from './PinGlyph';
import { artFailed, markArtFailed, pinArt } from './pinArtModel';
import { useYtCover } from './PlaylistCover';
import { artBackground, type PinShown } from './pins';

/**
 * A pin's art square: the real cover over today's gradient (a slow load shows the gradient) with a small service badge while the cover
 * shows. A Watch list playlist (`from: 'watch'`, no stored art) takes the first picture of the cover its list row shows (`useYtCover`, signed in
 * and seen only). With no cover (Twitch, no address, a load that failed this session) it is the gradient and the kind's glyph, no badge.
 */
export function PinArtSquare({ shown, badge = true, size = 18 }: { shown: Pick<PinShown, 'key' | 'kind' | 'art'> & Partial<Pick<PinShown, 'id' | 'from'>>; badge?: boolean; size?: number }) {
  const [, rerender] = useState(0);
  const watchList = shown.kind === 'playlist' && shown.from === 'watch' && !shown.art && !!shown.id;
  const [read, mark] = useYtCover(shown.id ?? '', watchList);
  const address = shown.kind === 'twitch' ? null : shown.art ?? (watchList ? read?.thumbs[0] ?? null : null);
  const cover = address && !artFailed(address) ? address : null;
  return (
    <i className="u-pin-art" ref={watchList ? mark : undefined} style={{ background: artBackground(shown.key) }}>
      {cover ? (
        <img
          src={pinArt.src(cover)}
          alt=""
          decoding="async"
          loading="eager"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => {
            markArtFailed(cover);
            rerender((n) => n + 1);
          }}
        />
      ) : (
        <PinGlyph kind={shown.kind} size={size} />
      )}
      {cover && badge ? <ServiceBadge kind={shown.kind} /> : null}
    </i>
  );
}
