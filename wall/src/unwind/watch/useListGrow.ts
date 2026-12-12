import { useEffect, useRef } from 'react';
import { useHoverHold } from '../../ui/useHoverHold';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../spotify/model';

/** How long the card takes to shrink back after it stops growing. The one source: the card gets it as `--w-collapse` (the height transition) and the keys row waits that long before coming back. */
export const CARD_COLLAPSE_MS = 400;

/** The search row (the field and its Save button), right under the card head. A click there opens the history in place, so resting on it never grows the card under the pointer. */
const CALM = '.w-field';
const onCalm = (t: EventTarget | null) => t instanceof Element && !!t.closest(CALM);
/** A focus this soon after a press on the search row came from that press, not the keyboard. */
const PRESS_FOCUS_MS = 1000;

/**
 * The Watch list card grows while the pointer rests on it, the way Listen's card does: it opens after the same
 * wait (TALL_OPEN_MS) and closes the same moment after the pointer and keyboard focus have both left (TALL_CLOSE_MS).
 * Keyboard focus arriving inside the card grows it at once, so a keyboard user reaches the longer list. `open` grows it at once (a view or grouping chosen at rest only shows grown).
 * `held` (a row menu open) keeps a grown card grown wherever the pointer goes. `enabled` is false in the editor, the follow view, search and the empty card, which keep their own sizes.
 * The search row is calm: while the card is not grown, the pointer on it counts as outside the card (it neither starts
 * nor keeps the wait), so the box never drops away under a click. A card already grown stays grown there (also when the
 * pointer comes back onto the row while the card is about to shrink), and shrinks as usual once the pointer leaves the card.
 * A text box matches :focus-visible after a mouse click too, so a press on the row never grows the card through
 * keyboard focus either; Tab into the row still does.
 */
export function useListGrow(card: HTMLElement | null, enabled: boolean, held = false) {
  const { active, open, handlers } = useHoverHold(card, { openMs: TALL_OPEN_MS, closeMs: TALL_CLOSE_MS, enabled, focusOpens: true, held });
  const calm = useRef(false);
  const pressAt = useRef(-Infinity);
  // Not grown with the pointer on the search row (also after the card stopped growing there, e.g. the history opened): drop any wait.
  useEffect(() => {
    if (calm.current && !active) handlers.onPointerLeave();
  });
  return {
    grown: active,
    open,
    handlers: {
      ...handlers,
      onPointerEnter: (e: { target: EventTarget | null }) => {
        calm.current = onCalm(e.target);
        // Grown (perhaps waiting to shrink): back inside keeps it, wherever the pointer came in.
        if (!calm.current || active) handlers.onPointerEnter();
      },
      onPointerLeave: () => {
        calm.current = false;
        handlers.onPointerLeave();
      },
      /** Moves between the search row and the rest of the card (pointerover bubbles from the element entered). */
      onPointerOver: (e: { target: EventTarget | null }) => {
        const now = onCalm(e.target);
        if (now === calm.current) return;
        calm.current = now;
        if (!now || active) handlers.onPointerEnter();
        else handlers.onPointerLeave();
      },
      onPointerDownCapture: (e: { target: EventTarget | null }) => {
        pressAt.current = onCalm(e.target) ? Date.now() : -Infinity;
      },
      onFocusCapture: (e: { target: EventTarget }) => {
        const pressed = Date.now() - pressAt.current < PRESS_FOCUS_MS;
        pressAt.current = -Infinity;
        if (pressed && !active && onCalm(e.target)) return;
        handlers.onFocusCapture(e);
      },
    },
  };
}
