import { useEffect } from 'react';

/** What may hold the panel's keys while the focus is nowhere: a menu or a small dialog opened from it. */
const POPOVERS = '[role="menu"], [role="dialog"]:not(.own-ask), .mu-sortmenu';
/** Long enough for the browser to let go of a control that was turned off, and for a caller to put the focus where it belongs. */
const LOOK_MS = 40;

/**
 * A control that leaves the page with the focus drops it on `body`, where Escape and Tab no longer reach the Library. While the
 * panel is open and no popover of its own is, the focus then goes back inside: to the search box while the history stands
 * under it, else to the panel itself. Nothing scrolls and nothing opens.
 */
export function useFocusInside(panel: HTMLElement | null): void {
  useEffect(() => {
    if (!panel) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      timer = undefined;
      const at = document.activeElement;
      if ((at && at !== document.body) || panel.closest('[inert]')) return;
      if ([...document.querySelectorAll(POPOVERS)].some((e) => !e.contains(panel) && !e.closest('[inert]'))) return;
      const field = panel.querySelector('.lib-hist') && panel.querySelector<HTMLElement>('.lib-filter');
      (field || panel).focus({ preventScroll: true });
    };
    // A library menu is drawn outside the panel, so the whole page is watched.
    const seen = new MutationObserver(() => (timer ??= setTimeout(look, LOOK_MS)));
    seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    return () => {
      seen.disconnect();
      clearTimeout(timer);
    };
  }, [panel]);
}
