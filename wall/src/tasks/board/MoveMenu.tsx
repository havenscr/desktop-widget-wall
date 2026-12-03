import { IconCheck } from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { LANES, type LaneId } from './model';

/** The menu's width, design pixels (the stage is 2560 by 720). */
export const MENU_W = 280;
const STAGE_W = 2560;
const STAGE_H = 720;
const EDGE = 8;

/** Where the menu goes, in design pixels inside the stage: below the Move button, or above it when the foot would pass `floor`; never off the stage. */
/** The lowest a menu may reach on the Tasks tab: 8 px above the short calendar's 104 px, which only covers the foot of the frame. Where a full ribbon stands, the menu stays above it (and above the band's 510). */
export const MENU_FLOOR = 588;

export function placeMenu(anchor: { left: number; top: number; bottom: number }, height: number, floor: number, width: number = MENU_W): { left: number; top: number } {
  const left = Math.max(EDGE, Math.min(anchor.left, STAGE_W - width - EDGE));
  let top = anchor.bottom + 6;
  if (top + height > floor) top = anchor.top - 6 - height;
  top = Math.min(top, floor - height);
  return { left, top: Math.max(EDGE, Math.min(top, STAGE_H - EDGE - height)) };
}

/**
 * The lane menu of an open row: four radio items (the row's lane checked and not selectable). It is drawn on the stage, outside the
 * lane's scrolling list, so nothing clips it; it stays clear of the timeline and inside the screen. Arrow keys, Home and End walk
 * the items, Escape closes it and gives focus back to Move, a press elsewhere closes it.
 */
export function MoveMenu({ anchor, current, onPick, onClose }: { anchor: HTMLElement; current: LaneId | null; onPick: (lane: LaneId) => void; onClose: (restore: boolean) => void }) {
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

  // Focus the first item that can be picked (the current lane cannot be). Only once the menu is placed and shown: a hidden item cannot take focus.
  const placedOnce = at !== null;
  useEffect(() => {
    if (!placedOnce) return;
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
    (items.find((b) => b.getAttribute('aria-disabled') !== 'true') ?? items[0])?.focus();
  }, [placedOnce]);

  // The menu is placed once, so the wheel over the board, or a scroll or page of a lane list that moves its button, closes it rather than leave it adrift.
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

  // A press anywhere but the menu or the Move button closes it (the button toggles it itself).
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
    if (e.key === 'Escape') {
      // The row's own Escape closes the row; this one only closes the menu.
      e.stopPropagation();
      e.preventDefault();
      onClose(true);
      return;
    }
    if (e.key === 'Tab') {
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

  const style = at ? { left: at.left, top: at.top, width: MENU_W } : { left: 0, top: 0, width: MENU_W, visibility: 'hidden' as const };
  return createPortal(
    <div ref={menu} className="tb-menu" role="menu" aria-label="Move to" style={style} onKeyDown={keys}>
      {LANES.map(({ id, title }) => {
        const here = id === current;
        return (
          <button
            key={id}
            type="button"
            role="menuitemradio"
            aria-checked={here}
            aria-disabled={here ? true : undefined}
            className={`tb-mi${here ? ' here' : ''}`}
            data-lane={id}
            onClick={here ? undefined : () => onPick(id)}
          >
            <span className="tb-mi-ck" aria-hidden="true">
              {here && <IconCheck size={18} stroke={3} />}
            </span>
            {title}
          </button>
        );
      })}
    </div>,
    stage ?? document.body,
  );
}
