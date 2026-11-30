import { IconChevronDown } from '@tabler/icons-react';

/**
 * The header of one group in the grown list: a button with a chevron, the group's name and its count. It folds and
 * unfolds the group (Enter and Space press a button), and says which with aria-expanded.
 */
export function GroupHeader({ name, count, open, onToggle }: { name: string; count: number; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={`w-ghead${open ? '' : ' folded'}`} aria-expanded={open} aria-label={`${name}, ${count}`} onClick={onToggle}>
      <IconChevronDown className="w-gchev" size={20} stroke={2} aria-hidden="true" />
      <span className="w-gname" title={name}>{name}</span>
      <span className="w-gn">{count}</span>
    </button>
  );
}
