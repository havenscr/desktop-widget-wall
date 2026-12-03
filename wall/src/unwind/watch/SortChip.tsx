import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { IconArrowsSort, IconCheck } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { GROUP_CHOICES, SORTS, type GroupBy, type ListSort } from './listView';

/**
 * The sort chip of the Watch list's chip row: an icon and the short name of the order. It opens a menu under it of two radio groups, Order and Group by (a listbox of orders where the list cannot group)
 * (Enter or Space opens it, Up and Down move in a column, Left and Right change column, Home and End jump, Enter or Space picks, Escape and a press anywhere else close it, Escape
 * hands the focus back). Sorting only reorders the saved list; nothing is asked of YouTube.
 */
export function SortChip({ value, onPick, group, onGroup }: { value: ListSort; onPick: (sort: ListSort) => void; group?: GroupBy; onGroup?: (group: GroupBy) => void }) {
  const grouping = onGroup !== undefined;
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  const current = SORTS.find((s) => s.id === value) ?? SORTS[0]!;

  // Two labelled groups of radio items (menu) when the card can group; one listbox of orders when it cannot.
  const ITEM = grouping ? '[role="menuitemradio"]' : '[role="option"]';
  const CHECKED = grouping ? '[aria-checked="true"]' : '[aria-selected="true"]';
  useEffect(() => {
    if (!open) return;
    const el = menu.current;
    (el?.querySelector<HTMLElement>(`${ITEM}${CHECKED}`) ?? el?.querySelector<HTMLElement>(ITEM))?.focus();
    const away = (event: Event) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = (restore: boolean) => {
    setOpen(false);
    if (restore) button.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const all = [...(menu.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])];
    const here = document.activeElement as HTMLElement | null;
    // The column the focus is in (the whole menu when there is only the one list).
    const column = grouping ? (here?.closest<HTMLElement>('[role="group"]') ?? null) : null;
    const rows = column ? [...column.querySelectorAll<HTMLElement>(ITEM)] : all;
    const at = here ? rows.indexOf(here) : -1;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      // The focus goes back to the chip first, so Tab carries on from the chip and not from a menu that is gone.
      close(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length) rows[(at + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]!.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      rows[event.key === 'Home' ? 0 : rows.length - 1]?.focus();
    } else if (grouping && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      const groups = [...(menu.current?.querySelectorAll<HTMLElement>('[role="group"]') ?? [])];
      const to = groups[event.key === 'ArrowRight' ? 1 : 0];
      if (to && to !== column) (to.querySelector<HTMLElement>(`${ITEM}${CHECKED}`) ?? to.querySelector<HTMLElement>(ITEM))?.focus();
    }
  };
  const pick = (sort: ListSort) => {
    close(true);
    if (sort !== value) onPick(sort);
  };

  const groupLabel = group === 'none' ? 'No grouping' : `Grouped by ${group} when the list is open`;
  return (
    <div ref={wrap} className="w-sortwrap">
      <button
        ref={button}
        type="button"
        className={`w-sortchip${value !== 'recent' || (grouping && group !== 'none') ? ' on' : ''}`}
        aria-haspopup={grouping ? 'menu' : 'listbox'}
        aria-expanded={open}
        aria-label={grouping ? `Sort: ${current.label}. ${groupLabel}. Change the order or the grouping` : `Sort: ${current.label}, change the order`}
        onClick={() => setOpen((o) => !o)}
        {...tip('Change the order of the list')}
      >
        <IconArrowsSort size={18} stroke={1.8} aria-hidden="true" />
        <span>{current.short}</span>
      </button>
      {open && grouping ? (
        <div ref={menu} className="mu-sortmenu w-sortmenu two" role="menu" aria-label="Sort the list" onKeyDown={onKeyDown}>
          <div role="group" aria-label="Order" className="w-sortcol">
            {SORTS.map((s) => (
              <button key={s.id} type="button" role="menuitemradio" aria-checked={s.id === value} tabIndex={-1} className={s.id === value ? 'hot' : undefined} onClick={() => pick(s.id)}>
                <span>{s.label}</span>
                {s.id === value ? <IconCheck size={18} stroke={2} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
          <div role="group" aria-labelledby={`${id}-g`} className="w-sortcol w-sortgroup">
            <span id={`${id}-g`} className="w-sortgroup-k">
              Group by
            </span>
            {[{ id: 'none' as GroupBy, label: 'None', tip: 'Show no groups' }, ...GROUP_CHOICES].map((g) => (
              <button
                key={g.id}
                type="button"
                role="menuitemradio"
                aria-checked={g.id === group}
                tabIndex={-1}
                className={g.id === group ? 'hot' : undefined}
                {...tip(g.tip)}
                onClick={() => (close(true), g.id !== group && onGroup?.(g.id))}
              >
                <span>{g.label}</span>
                {g.id === group ? <IconCheck size={18} stroke={2} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {open && !grouping ? (
        <div ref={menu} className="mu-sortmenu w-sortmenu" role="listbox" aria-label="Sort the list" onKeyDown={onKeyDown}>
          {SORTS.map((s) => (
            <button key={s.id} type="button" role="option" aria-selected={s.id === value} tabIndex={-1} className={s.id === value ? 'hot' : undefined} onClick={() => pick(s.id)}>
              <span>{s.label}</span>
              {s.id === value ? <IconCheck size={18} stroke={2} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
