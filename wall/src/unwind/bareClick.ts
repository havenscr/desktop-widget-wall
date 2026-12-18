import { useEffect, useRef, type RefObject } from 'react';
import { CLICKABLE } from '../ribbon/DayLip';
import { overlayOwnsPointer } from '../ribbon/DrawerScrim';

/** What a bare-page click never means: fields, menus, dialogs, hover detail cards, controls with a role, and the overlay scrim. */
export const NOT_BARE =
  'input, textarea, select, label, [contenteditable="true"], [role="menu"], [role="menuitem"], [role="dialog"], [role="tooltip"], [role="slider"], [role="switch"], [role="tab"], [role="option"], [role="listbox"], .w-pop, .watt-menu, .yt-dcard, .hover-tip, .drawer-scrim';
/** A press and release further apart than this is a drag, not a click. */
export const DRAG_PX = 8;
/** A press held longer than this is a long press (it opens a row menu), not a click. */
export const LONG_PRESS_MS = 500;
/** A menu, sheet or picker drawn over the page: while one is open, the first click only closes it. */
const POPUP_OPEN = '.mu-sortmenu, .u-pop, .w-sheet, .own-ask, .u-lib-menu, .u-pin-menu, .w-pop, .w-lookpop, .w-tagedit, .w-sortmenu, [role="menu"], [role="dialog"]';

/** True when the target is bare page: not in the host, not a control, and no overlay owns the pointer. */
export function isBare(t: EventTarget | null, host: HTMLElement | null): boolean {
  return t instanceof Element && !overlayOwnsPointer() && !(host && host.contains(t)) && !t.closest(`${CLICKABLE}, ${NOT_BARE}`);
}

/**
 * While `active`, a click (press and release, the same pointer, both on bare page outside `host`) calls `onBare`.
 * Hover alone never does; a drag, a long press, a context menu, a press while a popup is open (that click closes
 * the popup only) and anything that acts on a click keep their own behaviour.
 */
export function useBareClick(active: boolean, host: RefObject<HTMLElement | null> | HTMLElement | null, onBare: () => void): void {
  const cb = useRef(onBare);
  cb.current = onBare;
  const hostEl = host && 'current' in host ? host.current : host;
  useEffect(() => {
    if (!active || !hostEl) return;
    let armed: { id: number; x: number; y: number; at: number } | null = null;
    const down = (e: PointerEvent) => {
      if (armed) return; // a second touch while one is held never arms or moves the first
      if (e.button !== 0 || e.isPrimary === false || !isBare(e.target, hostEl)) return;
      if (document.querySelector(POPUP_OPEN)) return; // this click closes the popup, not the page behind it
      armed = { id: e.pointerId, x: e.clientX, y: e.clientY, at: Date.now() };
    };
    const up = (e: PointerEvent) => {
      if (!armed || e.pointerId !== armed.id) return;
      const a = armed;
      armed = null;
      if (e.button !== 0 || !isBare(e.target, hostEl)) return;
      if (Math.hypot(e.clientX - a.x, e.clientY - a.y) > DRAG_PX) return;
      if (Date.now() - a.at > LONG_PRESS_MS) return;
      cb.current();
    };
    const cancel = (e?: Event) => {
      if (!e || !('pointerId' in e) || armed?.id === (e as PointerEvent).pointerId) armed = null;
    };
    // Past the drag distance at any moment, even if the pointer comes back, it is a drag.
    const move = (e: PointerEvent) => {
      if (armed && e.pointerId === armed.id && Math.hypot(e.clientX - armed.x, e.clientY - armed.y) > DRAG_PX) armed = null;
    };
    // On window, in capture: it runs before any menu's own document-level press handler closes the menu, so the popup is still there to be seen.
    window.addEventListener('pointerdown', down, true);
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', cancel, true);
    document.addEventListener('contextmenu', cancel, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', cancel, true);
      document.removeEventListener('contextmenu', cancel, true);
    };
  }, [active, hostEl]);
}
