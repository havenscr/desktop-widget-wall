import { useState, type MouseEvent, type ReactNode } from 'react';
import { FitTitle } from '../../ui/FitTitle';
import { tip } from '../../ui/HoverTip';
import { compactCount } from '../ytmusic/model';
import { kindName } from './links';
import type { ListMode, RestMode } from './listViewStore';
import { ownThumb, lengthText } from './OwnParts';
import { SubLine } from './TagDots';
import { LookCover, OwnCoverLead, YtCoverLead } from './PlaylistCover';
import type { SavedItem } from './saved';

/** The row heights of each view, in px (the CSS holds the same numbers): list 40, small 64, large a 229 x 129 picture (16:9) over a one-line title (24) and a line (20), with an 8 px gap. */
export const ROW_H: Record<ListMode, number> = { list: 40, small: 64, large: 181 };

/** A video's or live stream's picture; any other kind, a picture that cannot load, or an id that is not a video shows the kind's glyph tile. */
function Picture({ item, glyph }: { item: SavedItem; glyph: ReactNode }) {
  const [bad, setBad] = useState(false);
  const url = item.kind === 'video' || item.kind === 'live' ? ownThumb.url(item.id) : null;
  if (!url || bad) return <span className="w-thumbpic tile">{glyph}</span>;
  return <img className="w-thumbpic" src={url} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false} onError={() => setBad(true)} />;
}

/**
 * What leads a row's button. The list shows the kind's small glyph. The small and large views show the picture (the
 * kind's tooltip stays on it), and the large view lays the length over the picture's corner.
 */
export function RowLead({ item, mode, glyph, tipProps, badge = null }: { item: SavedItem; mode: ListMode; glyph: ReactNode; tipProps: Record<string, unknown>; badge?: string | null }) {
  // A channel leads with its picture or an initials tile (`glyph` is that face), in a round 28 px mark in the list and a tile in the picture views; the picture views carry the "N new" badge on the tile (top left in the large view, under the face in the small one).
  if (item.kind === 'channel')
    return mode === 'list' ? (
      <span className="w-kind w-chlead" {...tipProps}>
        {glyph}
      </span>
    ) : (
      <span className="w-kind w-thumb" {...tipProps}>
        <span className="w-thumbpic tile w-chtile">{glyph}</span>
        {badge ? <span className="w-newbadge on-tile">{badge}</span> : null}
      </span>
    );
  if (mode === 'list')
    return (
      <span className="w-kind" {...tipProps}>
        {glyph}
      </span>
    );
  // Own playlists and YouTube playlists lead with their look when the owner gave them one, else a cover (a YouTube Music list's own when it was kept, otherwise a mosaic of their first videos once four are known) in both picture views.
  const cover = item.look && (item.kind === 'own' || item.kind === 'playlist') ? <LookCover look={item.look} size={mode === 'large' ? 56 : 28} /> : item.kind === 'own' ? <OwnCoverLead id={item.id} glyph={glyph} badge={mode === 'large'} /> : item.kind === 'playlist' ? <YtCoverLead id={item.id} cover={item.cover} glyph={glyph} badge={mode === 'large'} /> : null;
  return (
    <span className="w-kind w-thumb" {...tipProps}>
      {cover ?? <Picture item={item} glyph={glyph} />}
      {mode === 'large' && !cover && item.seconds !== undefined ? <span className="w-len">{lengthText(item.seconds)}</span> : null}
    </span>
  );
}

/** The line under a title: the small view gives the length and the views beside each other (the date takes the views' place there, the line has no room for three) (the large view has the length on the picture), else what the item is. */
function subLine(item: SavedItem, mode: ListMode, when?: string | null): string {
  const parts = [when ?? '', mode === 'small' && item.seconds !== undefined ? lengthText(item.seconds) : '', item.views !== undefined && !(mode === 'small' && when) ? `${compactCount(item.views)} views` : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : kindName(item.kind);
}

/**
 * A row's name: always one line. It steps down to 16 px, and a name that still does not fit fades at its right edge and has
 * the whole of it in a hover tip (no tip while it shows in full).
 */
export function RowName({ top, children }: { top: number; children: string }) {
  const whole = tip(children);
  return (
    <FitTitle top={top} boxH={22} lh={1.1} className="w-label one" {...whole} onMouseEnter={(e: MouseEvent) => e.currentTarget.hasAttribute('data-cut') && whole.onMouseEnter(e)}>
      {children}
    </FitTitle>
  );
}

/**
 * The text of a row. In the list, and in any view of the card at rest, it is the name alone; in the small and large views the
 * name sits over a second line (what the item is, or the count of an own playlist) in 16 px text.
 */
export function RowText({ item, mode, sub, tags, when, rest = false, children }: { item: SavedItem; mode: ListMode; sub?: string; /** The item's tags, as dots after the line (left out where a row shows none). */ tags?: readonly string[]; when?: string | null; /** The card is at rest: no second line. */ rest?: boolean; children: string }) {
  if (mode === 'list' || rest) return <RowName top={20}>{children}</RowName>;
  const line = sub !== undefined ? [when, sub].filter(Boolean).join(' · ') : subLine(item, mode, when);
  return (
    <span className="w-text">
      <RowName top={18}>{children}</RowName>
      {/* Beside dots a narrow line keeps its first part (the date, else the length). */}
      {tags?.length ? <SubLine text={line} short={line.split(' · ')[0]!} tags={tags} /> : <span className="w-sub">{line}</span>}
    </span>
  );
}

/** The view the card draws its rows in: the hover pick while it is grown or closing (`shown`), the rest pick at rest. */
export function viewFor(shown: boolean, hover: ListMode, rest: RestMode): ListMode {
  return shown ? hover : rest;
}

/** The date at the end of a list-view row (the slot the YouTube tag of a playlist uses); the picture views carry it in the sub line instead. */
export function RowWhen({ when, mode }: { when?: string | null; mode: ListMode }) {
  return mode === 'list' && when ? <span className="w-count w-when">{when}</span> : null;
}
