import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';

/**
 * What both popovers under the clock share. Focus moves into the popover when it opens. Escape inside it, or on its
 * button, closes only the popover and gives focus back to the button (the event goes no further). A press anywhere
 * outside the popover and its button closes it too. `onClose(true)` asks the owner to put focus back on the button.
 */
export function usePopover(anchor: RefObject<HTMLElement | null>, onClose: (restore: boolean) => void) {
  const root = useRef<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Node)) return;
      if (root.current?.contains(t) || anchor.current?.contains(t)) return;
      close.current(true);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [anchor]);
  useEffect(() => {
    // Focus can fall to the page body (the focused button went away); Escape there still closes the card.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.target !== document.body) return;
      e.stopPropagation();
      e.preventDefault();
      close.current(true);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    close.current(true);
  };
  return { root, onKeyDown };
}

/** Escape on the button of an open popover closes it as well (focus is on the button when it was opened by keyboard). */
export function escapeOnButton(open: boolean, close: () => void) {
  return {
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (!open || e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      close();
    },
  };
}
