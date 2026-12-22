import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useHoverHold } from '../../ui/useHoverHold';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../../unwind/spotify/model';

/** The most a lane grows by: from its 430 px at rest to 588, just above the thin day line. */
export const LANE_GROW_PX = 158;

/** What the board tells each lane about growing: which lane is grown now, and what is open over the board. */
export interface LaneGrow {
  /** The lane grown now, or null. Only one is at a time. */
  grown: string | null;
  setGrown: (next: (current: string | null) => string | null) => void;
  /** The lane the pointer rests on, when it is one that can grow; or null. */
  pointed: string | null;
  setPointed: (next: (current: string | null) => string | null) => void;
  /** The lane whose row menu or checklist pop-out is open, or null. */
  held: string | null;
  /** The editor covers the board: every lane goes back to rest. */
  covered: boolean;
}

/** How far the rows run past the foot of the lane at rest, seen from scroll offset `from`. Read from the rows, not the list's own overflow, so a lane whose rows all fit once grown does not shrink again. */
function restOverflow(lane: HTMLElement | null, list: HTMLElement | null, from: number): number {
  const last = list?.lastElementChild;
  if (!lane || !list || !(last instanceof HTMLElement)) return 0;
  const room = (lane.parentElement?.clientHeight ?? 0) - (lane.offsetHeight - list.clientHeight);
  return last.offsetTop + last.offsetHeight - from - room;
}

/** What a lane may grow by where it is scrolled now: the part of its rows still hidden below, so no blank shows under the last row and the scroll offset stays valid at both heights. */
export function growthOf(lane: HTMLElement | null, list: HTMLElement | null): number {
  const hidden = Math.floor(restOverflow(lane, list, list?.scrollTop ?? 0));
  return hidden > 1 ? Math.min(LANE_GROW_PX, hidden) : 0;
}

/**
 * A lane with more rows than fit grows while the pointer rests on it or keyboard focus is inside, with the wait, the hold and the ease
 * of the Watch list card, by what is still hidden below (nothing at the end of its rows). An open row menu or checklist pop-out keeps its lane as it is, and keeps the other lanes from growing under it.
 */
export function useLaneGrow(id: string, lane: HTMLElement | null, list: HTMLElement | null, deps: readonly unknown[], { grown, setGrown, pointed, setPointed, held, covered }: LaneGrow) {
  const [over, setOver] = useState(false);
  const measure = useCallback(() => setOver(restOverflow(lane, list, 0) > 1), [lane, list]);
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
  const [px, setPx] = useState(0);
  /** While the lane is held it follows the rows up (scrolled up, more are hidden below) and never down, so its foot does not move away from the pointer. */
  const follow = () => {
    if (active) setPx((now) => Math.max(now, growthOf(lane, list)));
  };
  useEffect(() => {
    measure();
    follow();
    recheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);
  // Layout effects, so the lane is never drawn held at a height from an earlier hold.
  useLayoutEffect(() => {
    if (active) follow();
    else setPx(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, id]);
  // A lane scrolled to the end of its rows has nothing to grow by, so it leaves the one grown place to the lane that has it.
  const grows = active && px > 0;
  useLayoutEffect(() => {
    setGrown((g) => (grows ? id : g === id ? null : g));
  }, [grows, id, setGrown]);
  // Another lane took over (the pointer rested on it while keyboard focus held this one): let go, and grow again once it is back at rest,
  // unless the pointer has moved on to a lane that is about to grow.
  const other = grown !== null && grown !== id;
  const waits = pointed !== null && pointed !== id;
  useEffect(() => {
    if (other) close();
    else if (grown === null && !waits && focused()) open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [other, waits, grown === null]);
  // Rows went away and this lane can no longer grow: the lane with keyboard focus need not wait for it.
  useEffect(() => {
    if (!over) setPointed((p) => (p === id ? null : p));
  }, [over, id, setPointed]);
  return {
    /** The px the lane is taller by now; 0 at rest. */
    growPx: active && grown === id ? px : 0,
    onScroll: follow,
    handlers: {
      ...handlers,
      onPointerEnter: () => {
        measure();
        if (growthOf(lane, list) > 0) setPointed(() => id);
        handlers.onPointerEnter();
      },
      onPointerLeave: () => {
        setPointed((p) => (p === id ? null : p));
        handlers.onPointerLeave();
      },
    },
  };
}
