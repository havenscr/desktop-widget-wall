import { IconCheck, IconX } from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ESTIMATES, type EstimateChoice } from './estimateTask';
import { MENU_W, placeMenu, MENU_FLOOR } from './MoveMenu';
import type { TaskItem } from '../model';

const STAGE_W = 2560;

/**
 * The estimate menu of an open row: 15 min, 30 min, 45 min, 1 hr or more (the row's current one checked and not selectable) and, only
 * when the task has an estimate, Clear estimate. Drawn on the stage like the Due menu. Arrow keys, Home and End walk the items, Escape
 * closes the menu only, a press elsewhere closes it.
 */
export function EstimateMenu({
  anchor,
  current,
  onPick,
  onClose,
}: {
  anchor: HTMLElement;
  current: TaskItem['est'];
  onPick: (choice: EstimateChoice) => void;
  onClose: (restore: boolean) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const placed = useRef<{ left: number; top: number } | null>(null);
  const stage = anchor.closest('.stage') as HTMLElement | null;

  useLayoutEffect(() => {
    const el = menu.current;
    const a = anchor.getBoundingClientRect();
    const s = stage?.getBoundingClientRect();
    const scale = s && s.width > 0 ? s.width / STAGE_W : 1;
    const ox = s?.left ?? 0;
    const oy = s?.top ?? 0;
    const rib = document.querySelector('.rib');
    const floorPx = rib ? Math.min(510, (rib.getBoundingClientRect().top - oy) / scale - 8) : MENU_FLOOR;
    placed.current = { left: a.left, top: a.top };
    const height = el?.offsetHeight ?? 0;
    setAt(placeMenu({ left: (a.left - ox) / scale, top: (a.top - oy) / scale, bottom: (a.bottom - oy) / scale }, height, floorPx));
  }, [anchor, stage]);

  const placedOnce = at !== null;
  useEffect(() => {
    if (!placedOnce) return;
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? []);
    (items.find((b) => b.getAttribute('aria-disabled') !== 'true') ?? items[0])?.focus();
  }, [placedOnce]);

  useEffect(() => {
    const outside = (e: Event) => {
      const t = e.target as Node | null;
      return !(t && menu.current?.contains(t));
    };
    const wheel = (e: Event) => {
      if (outside(e)) closeRef.current(false);
    };
    const scroll = (e: Event) => {
      if (!outside(e)) return;
      const a = anchor.getBoundingClientRect();
      const p = placed.current;
      if (!p || Math.abs(a.left - p.left) > 0.5 || Math.abs(a.top - p.top) > 0.5) closeRef.current(false);
    };
    document.addEventListener('scroll', scroll, true);
    document.addEventListener('wheel', wheel, true);
    return () => {
      document.removeEventListener('scroll', scroll, true);
      document.removeEventListener('wheel', wheel, true);
    };
  }, [anchor]);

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
      // The row's own Escape closes the row; this one only closes the menu.
      e.stopPropagation();
      e.preventDefault();
      onClose(true);
      return;
    }
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? []);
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

  const style = at ? { left: at.left, top: at.top, width: MENU_W } : { left: 0, top: 0, width: MENU_W, visibility: 'hidden' as const };
  return createPortal(
    <div ref={menu} className="tb-menu tb-est-menu" role="menu" aria-label="Estimate" style={style} onKeyDown={keys}>
      {ESTIMATES.map(({ id, label }) => {
        const here = id === current;
        return (
          <button
            key={id}
            type="button"
            role="menuitemradio"
            aria-checked={here}
            aria-disabled={here ? true : undefined}
            className={`tb-mi${here ? ' here' : ''}`}
            data-est={id}
            onClick={here ? undefined : () => onPick(id)}
          >
            <span className="tb-mi-ck" aria-hidden="true">
              {here && <IconCheck size={18} stroke={3} />}
            </span>
            {label}
          </button>
        );
      })}
      {current && (
        <button type="button" role="menuitem" className="tb-mi tb-mi-clear" data-est="clear" onClick={() => onPick('clear')}>
          <IconX size={18} stroke={2} aria-hidden="true" />
          Clear estimate
        </button>
      )}
    </div>,
    stage ?? document.body,
  );
}
