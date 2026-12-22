import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useHoverHold } from '../../ui/useHoverHold';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../../unwind/spotify/model';

/** How tall a grown lane is (`.tb-lane.grown` in tasks.css). */
export const LANE_GROWN_PX = 588;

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

/** The room a list `height` px tall needs under its last row to keep its scroll offset; 0 when the rows reach far enough. */
function footNeeded(list: HTMLElement, height: number): number {
  const last = list.lastElementChild;
  if (!(last instanceof HTMLElement) || list.scrollTop <= 0) return 0;
  return Math.max(0, Math.ceil(list.scrollTop + height - (last.offsetTop + last.offsetHeight)));
}
const footOf = (list: HTMLElement): number => parseFloat(list.style.paddingBottom) || 0;
const setFoot = (list: HTMLElement, px: number): void => {
  list.style.paddingBottom = px > 0 ? `${px}px` : '';
};

/**
 * Keeps the rows still while the lane changes height. A list near its end would be scrolled back by the browser once it is taller, and
 * the rows would slide under a still pointer, so blank room goes under the last row first. It only ever gets smaller after that: as the
 * rows are scrolled down into view, and as the lane shrinks back.
 */
function useStillRows(lane: HTMLElement | null, list: HTMLElement | null, tall: boolean) {
  const isTall = useRef(tall);
  isTall.current = tall;
  /** Before the lane grows: the room its full height will need. */
  const hold = () => {
    if (lane && list) setFoot(list, footNeeded(list, LANE_GROWN_PX - (lane.offsetHeight - list.clientHeight)));
  };
  const trim = useCallback(() => {
    if (!lane || !list || footOf(list) === 0) return;
    const atRest = !isTall.current && lane.offsetHeight <= (lane.parentElement?.clientHeight ?? 0);
    const height = isTall.current ? LANE_GROWN_PX - (lane.offsetHeight - list.clientHeight) : list.clientHeight;
    setFoot(list, atRest ? 0 : Math.min(footOf(list), footNeeded(list, height)));
  }, [lane, list]);
  // The lane eases back over 400 ms, so the room goes a little with each step of it.
  useEffect(() => {
    if (!list || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(trim);
    ro.observe(list);
    return () => ro.disconnect();
  }, [list, trim]);
  return { hold, trim };
}

/**
 * A lane with more rows than fit grows while the pointer rests on it or keyboard focus is inside, with the wait, the hold and the ease
 * of the Watch list card. An open row menu or checklist pop-out keeps its lane as it is, and keeps the other lanes from growing under it.
 */
export function useLaneGrow(id: string, lane: HTMLElement | null, list: HTMLElement | null, deps: readonly unknown[], { grown, setGrown, held, covered }: LaneGrow) {
  const [over, setOver] = useState(false);
  const measure = useCallback(() => setOver(overAtRest(lane, list)), [lane, list]);
  const was = useRef(false);
  const mine = held === id;
  const { active, open, close, recheck, focused, handlers } = useHoverHold(lane, {
    openMs: TALL_OPEN_MS,
    closeMs: TALL_CLOSE_MS,
    // A grown lane whose rows now all fit still waits for its open menu or checklist to close: that part lies over its rows.
    enabled: (over || (mine && was.current)) && !covered && (held === null || was.current),
    focusOpens: true,
    held: mine,
  });
  was.current = active;
  const { hold, trim } = useStillRows(lane, list, active);
  useEffect(() => {
    measure();
    trim();
    recheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);
  // Runs before the lane is drawn grown (the board has not heard of it yet), while the list still has its resting scroll offset.
  useLayoutEffect(() => {
    if (active) hold();
    else trim();
    setGrown((g) => (active ? id : g === id ? null : g));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, id, setGrown]);
  // Another lane took over (the pointer rested on it while keyboard focus held this one): let go, and grow again once it is back at rest.
  const other = grown !== null && grown !== id;
  useEffect(() => {
    if (other) close();
    else if (grown === null && focused()) open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [other, grown === null]);
  return {
    grown: active && grown === id,
    onScroll: trim,
    handlers: { ...handlers, onPointerEnter: () => (measure(), handlers.onPointerEnter()) },
  };
}
