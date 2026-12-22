import { useCallback, useEffect, useRef, useState } from 'react';
import { useHoverHold } from '../../ui/useHoverHold';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../../unwind/spotify/model';

/** What the board tells each lane about growing: which lane is grown now, and what is open over the board. */
export interface LaneGrow {
  /** The lane grown now, or null. Only one is at a time. */
  grown: string | null;
  setGrown: (next: (current: string | null) => string | null) => void;
  /** The lane whose row menu or checklist pop-out is open, or null. */
  held: string | null;
  /** The editor covers the board: every lane goes back to rest. */
  covered: boolean;
}

/** True when the rows need more room than the lane has at rest. Read from the rows, not the list's own overflow, so a lane whose rows all fit once grown does not shrink again. */
export function overAtRest(lane: HTMLElement | null, list: HTMLElement | null): boolean {
  const last = list?.lastElementChild;
  if (!lane || !list || !(last instanceof HTMLElement)) return false;
  const room = (lane.parentElement?.clientHeight ?? 0) - (lane.offsetHeight - list.clientHeight);
  return last.offsetTop + last.offsetHeight - room > 1;
}

/**
 * A lane with more rows than fit grows while the pointer rests on it or keyboard focus is inside, with the wait, the hold and the ease
 * of the Watch list card. An open row menu or checklist pop-out keeps its lane as it is, and keeps the other lanes from growing under it.
 */
export function useLaneGrow(id: string, lane: HTMLElement | null, list: HTMLElement | null, deps: readonly unknown[], { grown, setGrown, held, covered }: LaneGrow) {
  const [over, setOver] = useState(false);
  const measure = useCallback(() => setOver(overAtRest(lane, list)), [lane, list]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(measure, [measure, ...deps]);
  const was = useRef(false);
  const { active, close, handlers } = useHoverHold(lane, {
    openMs: TALL_OPEN_MS,
    closeMs: TALL_CLOSE_MS,
    enabled: over && !covered && (held === null || was.current),
    focusOpens: true,
    held: held === id,
  });
  was.current = active;
  useEffect(() => {
    setGrown((g) => (active ? id : g === id ? null : g));
  }, [active, id, setGrown]);
  // Another lane took over (the pointer rested on it while keyboard focus held this one): let go.
  const other = grown !== null && grown !== id;
  useEffect(() => {
    if (other) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [other]);
  return {
    grown: active && grown === id,
    handlers: { ...handlers, onPointerEnter: () => (measure(), handlers.onPointerEnter()) },
  };
}
