import { IconChevronDown } from '@tabler/icons-react';
import { TagDot } from './TagDots';
import type { WatchTag } from './tagSet';
import { TAG_COLORS } from './rowLook';

/**
 * The header of one group in the grown list: a button with a chevron, the group's name and its count. It folds and
 * unfolds the group (Enter and Space press a button), and says which with aria-expanded. A tag's group wears its icon and colour.
 */
export function GroupHeader({ name, count, open, onToggle, tag }: { name: string; count: number; open: boolean; onToggle: () => void; tag?: WatchTag }) {
  return (
    <button type="button" className={`w-ghead${open ? '' : ' folded'}`} aria-expanded={open} aria-label={`${name}, ${count}`} onClick={onToggle}>
      <IconChevronDown className="w-gchev" size={20} stroke={2} aria-hidden="true" />
      {tag ? <TagDot tag={tag} /> : null}
      <span className="w-gname" title={name} style={tag ? { color: TAG_COLORS[tag.color].css } : undefined}>{name}</span>
      <span className="w-gn">{count}</span>
    </button>
  );
}
