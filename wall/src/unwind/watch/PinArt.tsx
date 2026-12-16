import { useState } from 'react';
import { PinGlyph, ServiceBadge } from './PinGlyph';
import { artFailed, isStandIn, markArtFailed, pinArt } from './pinArtModel';
import { useYtCover } from './PlaylistCover';
import { LOOK_ICONS, lookCss } from './rowLook';
import { artBackground, type PinShown } from './pins';

/**
 * A pin's art square: the real cover over today's gradient (a slow load shows the gradient) with a small service badge while the cover
 * shows. A saved playlist with a look (`shown.look`) draws its icon on its gradient instead, no badge and no cover read. A saved YouTube Music list draws the cover kept with it
 * (`shown.cover`), and only when that did not load what follows. A Watch list playlist (`from: 'watch'`, no stored art) takes the first picture of the cover its list row shows (`useYtCover`, signed in
 * and seen only). With no cover (Twitch, no address, a load that failed this session) it is the gradient and the kind's glyph, no badge.
 */
export function PinArtSquare({ shown, badge = true, size = 18 }: { shown: Pick<PinShown, 'key' | 'kind' | 'art'> & Partial<Pick<PinShown, 'id' | 'from' | 'look' | 'cover'>>; badge?: boolean; size?: number }) {
  const [, rerender] = useState(0);
  const look = shown.look;
  const kept = shown.cover && !artFailed(shown.cover) ? shown.cover : null;
  const watchList = !look && !kept && shown.kind === 'playlist' && shown.from === 'watch' && !shown.art && !!shown.id;
  const [read, mark] = useYtCover(shown.id ?? '', watchList);
  if (look) {
    const { Icon } = LOOK_ICONS[look.icon];
    return (
      <i className="u-pin-art u-pin-look" data-look={`${look.icon} ${look.bg}`} style={{ background: lookCss(look.bg) }}>
        <Icon size={size + 2} stroke={2} aria-hidden="true" />
      </i>
    );
  }
  const address = shown.kind === 'twitch' ? null : kept ?? shown.art ?? (watchList ? read?.thumbs[0] ?? null : null);
  const cover = address && !artFailed(address) ? address : null;
  const failed = () => {
    markArtFailed(cover!);
    rerender((n) => n + 1);
  };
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
          onError={failed}
          // Only the list's own cover: another picture here may really be 120 by 90.
          onLoad={(e) => (kept && isStandIn(e.currentTarget) ? failed() : undefined)}
        />
      ) : (
        <PinGlyph kind={shown.kind} size={size} />
      )}
      {cover && badge ? <ServiceBadge kind={shown.kind} /> : null}
    </i>
  );
}
