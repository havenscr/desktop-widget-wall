import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { HOLD_SLOP_PX, LONG_PRESS_MS } from '../model';

/** Where a row menu opens: at a point on the screen (a right-click or a long press), or on the row itself (the keyboard). */
export type MenuOpenAt = { x: number; y: number } | null;

/** The handlers a row's main button spreads, and the check its click makes first. */
export interface RowMenuHandlers {
  onContextMenu: (e: MouseEvent<HTMLElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  /** True when this click ends a long press (or one cancelled by a move): the click must open nothing. Clears itself. */
  swallowClick: () => boolean;
}

/**
 * Opens the row menu from a card's main button: a right-click (at the pointer, or on the row when the event carries no point inside
 * it, as a keyboard's does), the ContextMenu key or Shift+F10 (on the row), or a press held 500 ms (`LONG_PRESS_MS`) without moving
 * more than 12 px (`HOLD_SLOP_PX`). A press that became a hold, or moved past the slop, swallows the click that ends it, and only
 * that one (TaskCard's pattern). `enabled` false (a pending row, the sweep) opens nothing.
 */
export function useRowMenu(open: (at: MenuOpenAt, row: HTMLElement) => void, enabled: boolean): RowMenuHandlers {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const downAt = useRef<{ x: number; y: number } | null>(null);
  const swallow = useRef(false);
  // The keyboard path opens on keydown; the contextmenu event the same key sends after it must not open a second time.
  const keyOpened = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;

  const swallowThisPress = () => {
    swallow.current = true;
    window.addEventListener('pointerup', () => setTimeout(() => (swallow.current = false), 0), { once: true });
  };
  const stop = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    downAt.current = null;
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    onContextMenu: (e) => {
      e.preventDefault();
      if (!enabled) return;
      stop();
      if (Date.now() - keyOpened.current < 400) return;
      const row = e.currentTarget;
      const box = row.getBoundingClientRect();
      const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom && (e.clientX !== 0 || e.clientY !== 0);
      openRef.current(inside ? { x: e.clientX, y: e.clientY } : null, row);
    },
    onKeyDown: (e) => {
      if (!enabled) return;
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        keyOpened.current = Date.now();
        openRef.current(null, e.currentTarget);
      }
    },
    onPointerDown: (e) => {
      swallow.current = false;
      if (!enabled || e.button !== 0) return;
      stop();
      downAt.current = { x: e.clientX, y: e.clientY };
      const row = e.currentTarget;
      const at = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        timer.current = undefined;
        downAt.current = null;
        swallowThisPress();
        openRef.current(at, row);
      }, LONG_PRESS_MS);
    },
    // On touch the pointer is captured and pointerleave does not fire while the finger slides, so a move of more than 12 px from
    // where it went down cancels the hold (and the click it ends in, which would open the editor after a drag).
    onPointerMove: (e) => {
      const d = downAt.current;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > HOLD_SLOP_PX) {
        swallowThisPress();
        stop();
      }
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    swallowClick: () => {
      if (!swallow.current) return false;
      swallow.current = false;
      return true;
    },
  };
}
