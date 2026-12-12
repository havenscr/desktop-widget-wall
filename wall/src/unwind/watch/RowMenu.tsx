import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconExternalLink, IconLink, IconPlaylistAdd, IconTag, IconX } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { MENU_WIDTH, place } from './AddToPlaylist';
import { kindName } from './links';
import type { SavedItem } from './saved';
import { useMenuLife } from './useMenuLife';

export interface RowMenuProps {
  item: SavedItem;
  /** The row the menu opens under. */
  anchor: HTMLElement;
  host: HTMLElement;
  onEdit: () => void;
  onTag: () => void;
  onOpen: () => void;
  /** The library adds these two, so touch reaches what its rows show on hover only: "Add to a playlist" (videos) and "Remove from the list". */
  onAdd?: () => void;
  onRemove?: () => void;
  /** Closes the menu; `restore` is true when focus should go back to the row. */
  onClose: (restore: boolean) => void;
  byKeyboard?: boolean;
  /** A box inside `host` whose foot (plus 8 px) the menu may not pass: it opens upward instead (see `place`). */
  limit?: HTMLElement | null;
  /** A box above the rows (the search box) that an upward menu may not cover: it opens downward instead (see `place`). */
  ceiling?: HTMLElement | null;
  /** The menu fits neither above nor below inside `host` (a middle row of the resting Watch card): the card grows for it, and the menu follows the host's size until it fits. */
  onCramped?: () => void;
}

/**
 * The menu of one Watch list row (right-click, or Shift+F10 or the Menu key on a focused row): "Edit link", "Open on YouTube" and
 * "Tag as...", nothing else. A playlist made on the wall has no link to edit or open: its menu is "Tag as..." alone. Its life is the pin menu's (`useMenuLife`): Escape, a press elsewhere, a choice
 * and a few seconds with the pointer away close it.
 */
export function RowMenu({ item, anchor, host, onEdit, onTag, onOpen, onAdd, onRemove, onClose, byKeyboard = false, limit, ceiling, onCramped }: RowMenuProps) {
  const menu = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const onKeyDown = useMenuLife(menu, onClose, byKeyboard, 'root');
  const cramped = useRef(onCramped);
  cramped.current = onCramped;
  useLayoutEffect(() => {
    const put = () => {
      const p = place(host, anchor, 'anchor', menu.current?.offsetHeight ?? 0, limit, MENU_WIDTH, ceiling);
      // Only a real move re-renders: the observer fires on every step of the card growing, most of them place it where it is.
      setAt((was) => (was && was.left === p.left && was.top === p.top ? was : { left: p.left, top: p.top }));
      if (p.cramped) cramped.current?.();
    };
    put();
    // The host growing (or shrinking) moves the row: the menu is placed again on every step of it.
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(put);
    watch.observe(host);
    return () => watch.disconnect();
  }, [host, anchor, limit, ceiling]);
  const site = item.kind === 'twitch' ? 'Twitch' : 'YouTube';
  const style = at ? { left: at.left, top: at.top, width: MENU_WIDTH } : { left: 0, top: 0, width: MENU_WIDTH, visibility: 'hidden' as const };
  const choose = (act: () => void, restore: boolean) => () => {
    act();
    onClose(restore);
  };
  return createPortal(
    <div ref={menu} className="u-pin-menu w-rowmenu" role="menu" aria-label={`Options for ${item.label}`} style={style} onKeyDown={onKeyDown}>
      {item.kind === 'own' ? null : (
        <>
          <button type="button" role="menuitem" {...tip(`Change the link of this ${kindName(item.kind).toLowerCase()}`)} onClick={choose(onEdit, false)}>
            <IconLink size={20} aria-hidden="true" />
            <span>Edit link</span>
          </button>
          {item.kind === 'channel' ? null : (
            <button type="button" role="menuitem" {...tip(`Open this page on ${site} in your browser`)} onClick={choose(onOpen, true)}>
              <IconExternalLink size={20} aria-hidden="true" />
              <span>Open on {site}</span>
            </button>
          )}
        </>
      )}
      <button type="button" role="menuitem" {...tip(`Give this ${kindName(item.kind).toLowerCase()} tags, to find it under a chip`)} onClick={choose(onTag, false)}>
        <IconTag size={20} aria-hidden="true" />
        <span>Tag as...</span>
      </button>
      {onAdd && item.kind === 'video' ? (
        <button type="button" role="menuitem" {...tip('Put this video in a playlist made on the wall')} onClick={choose(onAdd, false)}>
          <IconPlaylistAdd size={20} aria-hidden="true" />
          <span>Add to a playlist</span>
        </button>
      ) : null}
      {onRemove ? (
        <button type="button" role="menuitem" {...tip(item.kind === 'own' ? 'Delete this playlist made on the wall' : `Take this ${kindName(item.kind).toLowerCase()} out of the list`)} onClick={choose(onRemove, false)}>
          <IconX size={20} aria-hidden="true" />
          <span>{item.kind === 'own' ? 'Delete this playlist' : 'Remove from the list'}</span>
        </button>
      ) : null}
    </div>,
    host,
  );
}
