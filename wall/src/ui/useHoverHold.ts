import { useCallback, useEffect, useRef, useState } from 'react';

/** True when the focus on `el` is a keyboard one; a mouse click's focus does not hold anything open. A browser without the selector counts every focus as keyboard. */
function keyboardFocus(el: Element): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
}

export interface HoverHoldOptions {
  /** Wait before the pointer shows it (0 shows at once). */
  openMs: number;
  /** Wait after the pointer and keyboard focus have both left before it hides. */
  closeMs: number;
  /** False keeps it off (and clears it). */
  enabled: boolean;
  /** True: keyboard focus arriving inside `el` turns it on too (as the pointer does), so a keyboard-only user can reach it (at once, with no wait). */
  focusOpens?: boolean;
  /** True keeps it on while it is on, wherever the pointer and focus are (a menu open over it); it lets go the usual wait after this turns false. */
  held?: boolean;
}

/**
 * A hold that is on while the pointer or keyboard focus is inside `el`: it turns on after `openMs`, and turns off
 * `closeMs` after the pointer and keyboard focus have both left (focus a mouse click left behind does not hold it). The Watch list card's grow, a Tasks lane's grow and Unwind's work layer share it.
 */
export function useHoverHold(el: HTMLElement | null, { openMs, closeMs, enabled, focusOpens = false, held = false }: HoverHoldOptions) {
  const [active, setActive] = useState(false);
  const holding = useRef(held);
  holding.current = held;
  const inside = useRef(false);
  const openT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = (t: typeof openT) => {
    if (t.current) clearTimeout(t.current);
    t.current = null;
  };
  const start = () => {
    if (openMs <= 0) setActive(true);
    else openT.current = setTimeout(() => ((openT.current = null), setActive(true)), openMs);
  };
  const arm = useCallback(
    (focusTo?: Element | null) => {
      clear(closeT);
      const f = focusTo === undefined ? document.activeElement : focusTo;
      if (holding.current || inside.current || (el && f && f !== document.body && el.contains(f) && keyboardFocus(f))) return;
      closeT.current = setTimeout(() => ((closeT.current = null), setActive(false)), closeMs);
    },
    [el, closeMs],
  );
  useEffect(() => {
    if (!enabled) {
      clear(openT);
      clear(closeT);
      setActive(false);
    } else if (inside.current && !openT.current) {
      // Enabled while the pointer is already inside: start the wait now.
      start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  // Held: no wait to close runs. Let go with the pointer and focus away: the usual wait, then off.
  useEffect(() => {
    if (held) clear(closeT);
    else if (active) arm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);
  useEffect(
    () => () => {
      clear(openT);
      clear(closeT);
    },
    [],
  );
  /** Turns it on now (a choice made inside it that only shows while it is on), and lets it go the usual wait after the pointer and focus leave. */
  const open = () => {
    if (!enabled) return;
    clear(openT);
    setActive(true);
    arm();
  };
  /** Turns it off now, wherever the pointer and focus are; the next time either arrives it starts again. A pointer that has just arrived keeps its wait to open. */
  const close = () => {
    clear(closeT);
    setActive(false);
  };
  /** After something inside `el` changed: a focused element that was removed sends no blur, so with nothing left holding it the wait to close starts here. */
  const recheck = () => {
    if (active && !closeT.current) arm();
  };
  /** True while keyboard focus is inside `el`. */
  const focused = () => {
    const f = document.activeElement;
    return !!el && !!f && el.contains(f) && keyboardFocus(f);
  };
  return {
    active: active && enabled,
    open,
    close,
    recheck,
    focused,
    handlers: {
      onPointerEnter: () => {
        inside.current = true;
        clear(closeT);
        if (enabled && !active && !openT.current) start();
      },
      onPointerLeave: () => {
        inside.current = false;
        clear(openT);
        if (active) arm();
      },
      onBlurCapture: (e: { relatedTarget: EventTarget | null }) => {
        if (active && !inside.current) arm(e.relatedTarget as Element | null);
      },
      onFocusCapture: (e: { target: EventTarget }) => {
        clear(closeT);
        if (focusOpens && enabled && !active && e.target instanceof Element && keyboardFocus(e.target)) (clear(openT), setActive(true));
      },
    },
  };
}
