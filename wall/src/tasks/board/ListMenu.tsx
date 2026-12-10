import { IconCheck } from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useRemeasure } from '../../ui/useRemeasure';
import { listColor } from './listColor';
import { MENU_FLOOR, placeMenu } from './MoveMenu';

const STAGE_W = 2560;
/** The menu's width, design pixels (v3-a). */
export const LIST_MENU_W = 300;

/**
 * The List menu of the Tasks top bar (v3-a): All lists, then each list with its dot and its count of tasks under the view and
 * Find. Radio items, the chosen one checked. Drawn on the stage under the chip; arrow keys, Home and End walk the items, Escape
 * and Tab close it and give focus back to the chip, a press elsewhere closes it.
 */
export function ListMenu({
  anchor,
  current,
  all,
  lists,
  onPick,
  onClose,
}: {
  anchor: HTMLElement;
  current: string | null;
  all: number;
  lists: readonly { name: string; count: number }[];
  onPick: (list: string | null) => void;
  onClose: (restore: boolean) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const stage = anchor.closest('.stage') as HTMLElement | null;

  useLayoutEffect(() => {
    const a = anchor.getBoundingClientRect();
    const s = stage?.getBoundingClientRect();
    const scale = s && s.width > 0 ? s.width / STAGE_W : 1;
    const ox = s?.left ?? 0;
    const oy = s?.top ?? 0;
    const height = menu.current?.offsetHeight ?? 0;
    setAt(placeMenu({ left: (a.left - ox) / scale, top: (a.top - oy) / scale, bottom: (a.bottom - oy) / scale }, height, MENU_FLOOR, LIST_MENU_W));
  }, [anchor, stage]);

  // Focus the chosen item once the menu is placed and shown.
  const placedOnce = at !== null;
  useEffect(() => {
    if (!placedOnce) return;
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
    (items.find((b) => b.getAttribute('aria-checked') === 'true') ?? items[0])?.focus();
  }, [placedOnce]);

  // A press anywhere but the menu or the chip closes it (the chip toggles it itself).
  useEffect(() => {
    const away = (e: Event) => {
      const t = e.target as Node | null;
      if (t && (menu.current?.contains(t) || anchor.contains(t))) return;
      closeRef.current(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [anchor]);

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.stopPropagation();
      e.preventDefault();
      onClose(true);
      return;
    }
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = (i + 1) % items.length;
    else if (e.key === 'ArrowUp') next = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    items[next]?.focus();
  };

  const entries: { key: string; name: string | null; label: string; count: number }[] = [
    { key: '\u0000all', name: null, label: 'All lists', count: all },
    ...lists.map((l) => ({ key: l.name, name: l.name, label: l.name, count: l.count })),
  ];
  const style = at ? { left: at.left, top: at.top, width: LIST_MENU_W } : { left: 0, top: 0, width: LIST_MENU_W, visibility: 'hidden' as const };
  return createPortal(
    <div ref={menu} className="tb-menu tb-list-menu" role="menu" aria-label="Show list" style={style} onKeyDown={keys}>
      {entries.map((e) => {
        const on = e.name === current;
        const dot = e.name === null ? null : listColor(e.name);
        return (
          <button
            key={e.key}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            className={`tb-mi tb-mi-list${on ? ' on' : ''}`}
            data-list={e.name ?? ''}
            aria-label={`${e.label}, ${e.count}`}
            title={e.name ?? undefined}
            onClick={() => onPick(e.name)}
          >
            <span className="tb-mi-ck" aria-hidden="true">
              {on && <IconCheck size={18} stroke={3} />}
            </span>
            {e.name !== null && <span className="tb-ldot" style={dot ? ({ '--ldot': dot } as CSSProperties) : undefined} aria-hidden="true" />}
            <ListName name={e.label} />
            <span className="tb-mi-count">{e.count}</span>
          </button>
        );
      })}
    </div>,
    stage ?? document.body,
  );
}

/** The menu's line height for a list name, design pixels (two lines at most). */
const NAME_LINE = 22;

/**
 * A list's name in the menu: two lines at most. One that runs past line two fades out at the end of line two, as a card title does
 * (a mask, never dots); the item's accessible name and its title carry the whole name.
 */
function ListName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  // Where the fade ends: the right edge of line two's last text, px from the name's left edge (null while it fits).
  const [fadeEnd, setFadeEnd] = useState<number | null>(null);
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    if (el.scrollHeight <= el.clientHeight + 1) {
      setFadeEnd(null);
      return;
    }
    const box = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    let end = 0;
    for (const r of typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : []) {
      const top = r.top - box.top;
      if (r.width > 0 && top >= NAME_LINE - 4 && top < 2 * NAME_LINE - 4) end = Math.max(end, r.right - box.left);
    }
    setFadeEnd(Math.round(Math.min(end > 0 ? end : box.width, box.width)));
  };
  useLayoutEffect(measure, [name]);
  useRemeasure(ref, measure);
  return (
    <span ref={ref} className={`tb-mi-lname${fadeEnd !== null ? ' clip' : ''}`} style={fadeEnd !== null ? ({ '--fade-end': `${fadeEnd}px` } as CSSProperties) : undefined}>
      {name}
    </span>
  );
}
