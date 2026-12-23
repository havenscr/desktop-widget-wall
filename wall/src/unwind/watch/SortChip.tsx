import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { IconArrowsSort, IconCheck, IconPencil } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { GROUP_CHOICES, SORTS, type GroupBy, type ListSort } from './listView';
import type { RestMode } from './listViewStore';

type Choices<S extends string> = readonly { id: S; label: string; short: string }[];

/** The views the card can keep while it is not hovered. */
const REST_CHOICES: { id: RestMode; label: string; tip: string }[] = [
  { id: 'list', label: 'List', tip: 'Show one line for each while you are not hovering' },
  { id: 'small', label: 'Small pictures', tip: 'Show a thumbnail beside each name while you are not hovering' },
];

/**
 * The sort chip of the Watch list's chip row: an icon and the short name of the order. It opens a menu under it of three radio groups, Order, Group by and When not hovering (a listbox of orders where the list cannot group)
 * (Enter or Space opens it, Up and Down move in a column, Left and Right change column, Home and End jump, Enter or Space picks, Escape and a press anywhere else close it, Escape
 * hands the focus back). Sorting only reorders the saved list; nothing is asked of YouTube. "Edit tags..." is the last row of the menu (Down from the last choice reaches it).
 */
export function SortChip<S extends string = ListSort>({ value, onPick, choices = SORTS as unknown as Choices<S>, hint = 'Change the order of the list', group, onGroup, rest, onRest, onEditTags }: { value: S; onPick: (sort: S) => void; /** The orders offered, the default first (the list's own when not given). */ choices?: Choices<S>; hint?: string; group?: GroupBy; onGroup?: (group: GroupBy) => void; rest?: RestMode; onRest?: (rest: RestMode) => void; onEditTags?: () => void }) {
  const grouping = onGroup !== undefined;
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  const current = choices.find((s) => s.id === value) ?? choices[0]!;

  // Labelled groups of radio items (menu) when the card can group; one listbox of orders when it cannot.
  const ITEM = grouping ? '[role="menuitemradio"]' : '[role="option"]';
  /** Every row the arrows reach: the choices and "Edit tags...". */
  const ROWS = `${ITEM}, .w-sortedit`;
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
    const all = [...(menu.current?.querySelectorAll<HTMLElement>(ROWS) ?? [])];
    const here = document.activeElement as HTMLElement | null;
    // The column the focus is in (the whole menu when there is only the one list).
    const column = grouping ? (here?.closest<HTMLElement>('.w-sortcol') ?? null) : null;
    const rows = column ? [...column.querySelectorAll<HTMLElement>(ROWS)] : all;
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
      const groups = [...(menu.current?.querySelectorAll<HTMLElement>('.w-sortcol') ?? [])];
      const to = groups[groups.indexOf(column!) + (event.key === 'ArrowRight' ? 1 : -1)];
      if (to && to !== column) (to.querySelector<HTMLElement>(`${ITEM}${CHECKED}`) ?? to.querySelector<HTMLElement>(ITEM))?.focus();
    }
  };
  const pick = (sort: S) => {
    close(true);
    if (sort !== value) onPick(sort);
  };

  const edit = onEditTags ? (
    <button
      type="button"
      role={grouping ? 'menuitem' : undefined}
      tabIndex={-1}
      className="w-sortedit"
      {...tip('Add, rename, recolour, order and delete tags')}
      onClick={() => {
        close(false);
        onEditTags();
      }}
    >
      <IconPencil size={18} aria-hidden="true" />
      <span>Edit tags...</span>
    </button>
  ) : null;
  const groupLabel = group === 'none' ? 'No grouping' : `Grouped by ${group} when the list is open`;
  return (
    <div ref={wrap} className="w-sortwrap">
      <button
        ref={button}
        type="button"
        className={`w-sortchip${value !== choices[0]!.id || (grouping && group !== 'none') ? ' on' : ''}`}
        aria-haspopup={grouping ? 'menu' : 'listbox'}
        aria-expanded={open}
        aria-label={grouping ? `Sort: ${current.label}. ${groupLabel}. Change the order or the grouping` : `Sort: ${current.label}, change the order`}
        onClick={() => setOpen((o) => !o)}
        {...tip(hint)}
      >
        <IconArrowsSort size={18} stroke={1.8} aria-hidden="true" />
        <span>{current.short}</span>
      </button>
      {open && grouping ? (
        <div ref={menu} className={`mu-sortmenu w-sortmenu two${onRest ? ' three' : ''}`} role="menu" aria-label="Sort the list" onKeyDown={onKeyDown}>
          <div role="group" aria-label="Order" className="w-sortcol">
            {choices.map((s) => (
              <button key={s.id} type="button" role="menuitemradio" aria-checked={s.id === value} tabIndex={-1} className={s.id === value ? 'hot' : undefined} onClick={() => pick(s.id)}>
                <span>{s.label}</span>
                {s.id === value ? <IconCheck size={18} stroke={2} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
          <div className="w-sortcol w-sortgroup">
            <div role="group" aria-labelledby={`${id}-g`} className="w-sortby">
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
            {edit}
          </div>
          {onRest ? (
            <div role="group" aria-labelledby={`${id}-r`} className="w-sortcol w-sortgroup w-sortrest">
              <span id={`${id}-r`} className="w-sortgroup-k">
                When not hovering
              </span>
              {REST_CHOICES.map((r) => (
                <button key={r.id} type="button" role="menuitemradio" aria-checked={r.id === rest} tabIndex={-1} className={r.id === rest ? 'hot' : undefined} {...tip(r.tip)} onClick={() => (close(true), r.id !== rest && onRest(r.id))}>
                  <span>{r.label}</span>
                  {r.id === rest ? <IconCheck size={18} stroke={2} aria-hidden="true" /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {open && !grouping ? (
        <div ref={menu} className="mu-sortmenu w-sortmenu" onKeyDown={onKeyDown}>
          <div role="listbox" aria-label="Sort the list" className="w-sortcol">
            {choices.map((s) => (
              <button key={s.id} type="button" role="option" aria-selected={s.id === value} tabIndex={-1} className={s.id === value ? 'hot' : undefined} onClick={() => pick(s.id)}>
                <span>{s.label}</span>
                {s.id === value ? <IconCheck size={18} stroke={2} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
          {edit}
        </div>
      ) : null}
    </div>
  );
}
