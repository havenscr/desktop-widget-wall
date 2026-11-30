import { useState, type ReactNode } from 'react';
import { FitTitle } from '../../ui/FitTitle';
import { compactCount } from '../ytmusic/model';
import { kindName } from './links';
import type { ListMode } from './listViewStore';
import { ownThumb, lengthText } from './OwnParts';
import type { SavedItem } from './saved';

/** The row heights of each view, in px (the CSS holds the same numbers): list 40, small 64, large a 16:9 picture (about 221 x 124) and two text lines. */
export const ROW_TALL: Record<ListMode, number> = { list: 40, small: 64, large: 176 };

/** A video's or live stream's picture; any other kind, a picture that cannot load, or an id that is not a video shows the kind's glyph tile. */
function Picture({ item, glyph }: { item: SavedItem; glyph: ReactNode }) {
  const [bad, setBad] = useState(false);
  const url = item.kind === 'video' || item.kind === 'live' ? ownThumb.url(item.id) : null;
  if (!url || bad) return <span className="w-pic tile">{glyph}</span>;
  return <img className="w-pic" src={url} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false} onError={() => setBad(true)} />;
}

/**
 * What leads a row's button. The list shows the kind's small glyph. The small and large views show the picture (the
 * kind's tooltip stays on it), and the large view lays the length over the picture's corner.
 */
export function RowLead({ item, mode, glyph, tipProps }: { item: SavedItem; mode: ListMode; glyph: ReactNode; tipProps: Record<string, unknown> }) {
  if (mode === 'list')
    return (
      <span className="w-kind" {...tipProps}>
        {glyph}
      </span>
    );
  return (
    <span className="w-kind w-thumb" {...tipProps}>
      <Picture item={item} glyph={glyph} />
      {mode === 'large' && item.seconds !== undefined ? <span className="w-len">{lengthText(item.seconds)}</span> : null}
    </span>
  );
}

/**
 * The name of a row. In the list it is the one fitted title; in the small and large views it sits over a second line
 * (what the item is, or the count of an own playlist) in 16 px text, and the title takes 18 px.
 */
export function RowText({ item, mode, sub, children }: { item: SavedItem; mode: ListMode; sub?: string; children: string }) {
  if (mode === 'list')
    return (
      <FitTitle top={20} boxH={40} lh={1.1} className="w-label">
        {children}
      </FitTitle>
    );
  return (
    <span className="w-text">
      <FitTitle top={18} boxH={20} lh={1.1} className="w-label">
        {children}
      </FitTitle>
      <span className="w-sub">{sub ?? (mode === 'large' && item.views !== undefined ? `${kindName(item.kind)} · ${compactCount(item.views)} views` : kindName(item.kind))}</span>
    </span>
  );
}

/** The small view's right end: the length over the view count, when known. The other views show no such column. */
export function RowEnd({ item, mode }: { item: SavedItem; mode: ListMode }) {
  if (mode !== 'small') return null;
  return (
    <span className="w-end">
      <span className="w-endlen">{item.seconds !== undefined ? lengthText(item.seconds) : ''}</span>
      <span className="w-endviews">{item.views !== undefined ? compactCount(item.views) : ''}</span>
    </span>
  );
}

/** The view a row is drawn in: the chosen one while the card is grown, always the list at rest. */
export function viewFor(grown: boolean, chosen: ListMode): ListMode {
  return grown ? chosen : 'list';
}
