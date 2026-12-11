import { useEffect, useRef } from 'react';
import { useHoverHold } from '../../ui/useHoverHold';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../spotify/model';

/** How long the card takes to shrink back after it stops growing. The one source: the card gets it as `--w-collapse` (the height transition) and the keys row waits that long before coming back. */
export const CARD_COLLAPSE_MS = 400;

/** The search row (the field and its Save button). Growing moves it down the card, so resting on it never grows the card. */
const CALM = '.w-field';
const onCalm = (t: EventTarget | null) => t instanceof Element && !!t.closest(CALM);

/**
 * The Watch list card grows while the pointer rests on it, the way Listen's card does: it opens after the same
 * wait (TALL_OPEN_MS) and closes the same moment after the pointer and keyboard focus have both left (TALL_CLOSE_MS).
 * Keyboard focus arriving inside the card grows it at once, so a keyboard user reaches the longer list. `open` grows it at once (a view or grouping chosen at rest only shows grown).
 * `enabled` is false in the editor, the follow view, search and the empty card, which keep their own sizes.
 * The search row is calm: while the card is not grown, the pointer on it counts as outside the card (it neither starts
 * nor keeps the wait), so the box never drops away under a click. A card already grown stays grown there, and shrinks
 * as usual once the pointer leaves the card.
 */
export function useListGrow(card: HTMLElement | null, enabled: boolean) {
  const { active, open, handlers } = useHoverHold(card, { openMs: TALL_OPEN_MS, closeMs: TALL_CLOSE_MS, enabled, focusOpens: true });
  const calm = useRef(false);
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
        if (!calm.current) handlers.onPointerEnter();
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
        if (!now) handlers.onPointerEnter();
        else if (!active) handlers.onPointerLeave();
      },
    },
  };
}
