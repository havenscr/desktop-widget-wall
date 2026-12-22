import { IconChevronRight } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import type { SavedItem } from './saved';
import { openList, type ListRef } from './songsOpen';

/** The key of a saved row's chevron: the row in the card, its menu and its place in the Library all give the focus back to it. */
export const rowOpener = (id: string) => `songs:${id}`;

/**
 * The chevron beside a playlist that opens its songs page (drawing 2A); the playlist's own button still plays it. `first` runs
 * before the page opens (the card and the Library put their open menus away).
 */
export function SongsButton({ list, name, className = '', first }: { list: ListRef & { opener: string }; name: string; className?: string; first?: () => void }) {
  return (
    <button
      type="button"
      className={`w-songsbtn${className ? ` ${className}` : ''}`}
      data-opener={list.opener}
      aria-label={`Songs in ${name}`}
      {...tip('See its songs', { beside: '.w-card, .lib' })}
      onClick={() => {
        first?.();
        openList({ ...list, name });
      }}
    >
      <IconChevronRight size={20} stroke={2} aria-hidden="true" />
    </button>
  );
}

/** "Songs" in a saved playlist's menu. */
export function openRowSongs(item: SavedItem, from?: 'library'): void {
  if (item.kind === 'playlist' || item.kind === 'own') openList({ kind: item.kind, id: item.id, name: item.label, opener: rowOpener(item.id), from });
}
