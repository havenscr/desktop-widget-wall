import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from 'react';
import { create } from 'zustand';

/** How long the pointer rests on something before its card shows (calm, never flickering). */
export const TIP_DELAY_MS = 250;
/** A shown card is redrawn this often, so a countdown in it stays right while hovered. */
export const TIP_REFRESH_MS = 15_000;
/** A card goes when its anchor has moved more than this, design pixels. */
export const TIP_MOVE_PX = 4;
/** How often a shown card checks that its anchor is still on the page. */
export const TIP_ANCHOR_CHECK_MS = 500;
/** After a click, the focus that follows it does not reopen the card for this long. */
const FOCUS_AFTER_CLICK_MS = 600;
/** The stage's design size: the card stays inside it. */
const STAGE_W = 2560;
const STAGE_H = 720;
const EDGE = 12;
/** Space between a card and its control: room for the tail. */
const GAP = 14;

type Content = ReactNode | (() => ReactNode);

interface TipState {
  render: (() => ReactNode) | null;
  /** The anchor's box in design pixels, inside the stage. */
  box: { x: number; y: number; w: number; h: number } | null;
  anchor: Element | null;
  /** A pinned card (opened by a click) takes the pointer and stays until dismissed. */
  pinned: boolean;
  /** Beside the anchor (right, else left), top aligned with it, instead of above or below. */
  side: boolean;
  /** `start`: the card's left edge lines up with its anchor's (a control at the left edge of the wall); the default centres it. */
  align: 'center' | 'start';
  /** A box the card must not cover (the Watch card around a control): the card opens beside it (right, else left), top aligned with the anchor. */
  beside: Element | null;
}

const empty: TipState = { render: null, box: null, anchor: null, pinned: false, side: false, align: 'center', beside: null };
const useTipStore = create<TipState>(() => empty);
let timer: ReturnType<typeof setTimeout> | null = null;
let quietFocusUntil = 0;

/** The element's box in the stage's design pixels (the stage is scaled to the window). */
function designBox(el: Element): TipState['box'] {
  const r = el.getBoundingClientRect();
  const stage = el.closest('.stage');
  if (!stage) return { x: r.left, y: r.top, w: r.width, h: r.height };
  const s = stage.getBoundingClientRect();
  const scale = s.width > 0 ? s.width / STAGE_W : 1;
  return { x: (r.left - s.left) / scale, y: (r.top - s.top) / scale, w: r.width / scale, h: r.height / scale };
}

const asRender = (content: Content): (() => ReactNode) => (typeof content === 'function' ? (content as () => ReactNode) : () => content);

function show(el: Element, content: Content, delay: number, align: TipState['align'] = 'center', beside: string | null = null): void {
  if (useTipStore.getState().pinned) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (!el.isConnected || useTipStore.getState().pinned) return;
    useTipStore.setState({ render: asRender(content), box: designBox(el), anchor: el, pinned: false, side: false, align, beside: beside ? el.closest(beside) : null });
  }, delay);
}

/**
 * Hide the card at once (also cancels one about to show). A pinned card stays unless
 * `force` is set (a click elsewhere, Escape, or its anchor leaving the page).
 */
export function hideTip(force = false): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const st = useTipStore.getState();
  if (st.pinned && !force) return;
  if (st.render !== null) useTipStore.setState(empty);
}

/**
 * Show a card that takes the pointer (a list to pick from) under `el` until dismissed. With
 * `side`, it opens beside `el` instead (a details card next to a cover tile, over its neighbours).
 */
export function pinTip(el: Element, content: Content, opts: { side?: boolean } = {}): void {
  if (timer) clearTimeout(timer);
  timer = null;
  useTipStore.setState({ render: asRender(content), box: designBox(el), anchor: el, pinned: true, side: !!opts.side, align: 'center', beside: null });
}

/**
 * Hover (and keyboard focus) handlers that show a small card above an element after a
 * short rest. `content` may be a function, so it is built when shown (and redrawn while
 * it shows). One card at a time, drawn by `HoverTipLayer`. The focus that follows a click
 * does not reopen the card the click just closed. `align: 'start'` lines the card's left edge up with the
 * control's (for a control at the wall's left edge, so the card does not reach over the rail); the default
 * centres it, and every other card in the app keeps that. `beside: '<selector>'` opens the card beside the nearest
 * ancestor matching it (right, else left), top aligned with the control, so it never covers that ancestor's own text.
 */
export function tip(content: Content, opts: { align?: TipState['align']; beside?: string } = {}) {
  const align = opts.align ?? 'center';
  const beside = opts.beside ?? null;
  return {
    onMouseEnter: (e: MouseEvent) => show(e.currentTarget, content, TIP_DELAY_MS, align, beside),
    onMouseLeave: () => hideTip(),
    onFocus: (e: FocusEvent) => {
      if (Date.now() < quietFocusUntil) return;
      show(e.currentTarget, content, 0, align, beside);
    },
    onBlur: () => hideTip(),
    onMouseDown: () => {
      quietFocusUntil = Date.now() + FOCUS_AFTER_CLICK_MS;
      hideTip();
    },
  };
}

/**
 * Focus about to move to an anchor by the program (a menu giving focus back after a choice): that
 * focus does not open its card, the same as the focus that follows a click.
 */
export function quietFocus(): void {
  quietFocusUntil = Date.now() + FOCUS_AFTER_CLICK_MS;
}

/** Tests only: forget any card. */
export function resetTip(): void {
  quietFocusUntil = 0;
  hideTip(true);
}

/**
 * The one hover card, inside the stage so it scales with it: centred above its anchor (below
 * when there is no room above), or beside it (right, else left) when pinned with `side`, kept
 * inside the stage, never over its anchor, with a pixel tail pointing at it. One look for the
 * whole wall: Watt's speech bubble shape (square corners, a 2 px ring, a pixel tail) in the wall's
 * dark with his lavender as the ring. It shows after a short rest (at once for keyboard focus) and
 * goes on a click or a scroll. A hover card lets the pointer
 * through; a pinned one takes it and closes on a click elsewhere or Escape. Either closes
 * when its anchor leaves the page (a card that went away on a poll), and its content is
 * redrawn every 15 seconds while it shows.
 */
export function HoverTipLayer() {
  const { render, box, anchor, pinned, side, align, beside } = useTipStore();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean; side?: 'right' | 'left'; tail: number } | null>(null);
  const [, setTick] = useState(0);
  useLayoutEffect(() => {
    if (!render || !box || !ref.current) {
      setPos(null);
      return;
    }
    const w = ref.current.offsetWidth;
    const h = ref.current.offsetHeight;
    const around = beside && beside.isConnected ? designBox(beside) : null;
    if (side || around) {
      // Beside its control (right, else left), top aligned, with the tail at the control's middle. With `beside`, beside
      // that box instead, still level with the control.
      const edge = around ?? box;
      const right = edge.x + edge.w + GAP;
      const onRight = right + w <= STAGE_W - EDGE;
      const top = Math.min(STAGE_H - EDGE - h, Math.max(EDGE, box.y));
      const tail = Math.min(h - 22, Math.max(10, box.y + box.h / 2 - top - 6));
      setPos({ left: onRight ? right : Math.max(EDGE, edge.x - w - GAP), top, below: false, side: onRight ? 'right' : 'left', tail });
      return;
    }
    const left = Math.min(STAGE_W - EDGE - w, Math.max(EDGE, align === 'start' ? box.x : box.x + box.w / 2 - w / 2));
    // Above its control, with a gap for the tail; below when there is no room above. Never over it.
    const above = box.y - h - GAP;
    const below = above < EDGE;
    // The tail points at the control's middle, kept off the card's corners.
    const tail = Math.min(w - 22, Math.max(10, box.x + box.w / 2 - left - 6));
    setPos({ left, top: below ? box.y + box.h + GAP : above, below, tail });
  }, [render, box, side, align, beside]);
  // Scrolling (any scroller, the wall's lists included) takes a hover card down; a pinned one stays.
  useEffect(() => {
    if (!render || pinned) return;
    const onScroll = () => hideTip();
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('wheel', onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('wheel', onScroll, { capture: true });
    };
  }, [render, pinned]);
  useEffect(() => {
    if (!render) return;
    const check = setInterval(() => {
      if (anchor && !anchor.isConnected) {
        hideTip(true);
        return;
      }
      // An anchor that moved (Watt walking on, a list scrolling) leaves its card behind: it goes. One that moved and still
      // has the pointer or the keyboard focus (Unwind's row lifting while it is in use) takes its card along.
      const now = anchor ? designBox(anchor) : null;
      if (now && box && (Math.abs(now.x - box.x) > TIP_MOVE_PX || Math.abs(now.y - box.y) > TIP_MOVE_PX)) {
        if (anchor && (anchor.matches(':hover') || anchor.contains(document.activeElement))) useTipStore.setState({ box: now });
        else hideTip(true);
      }
    }, TIP_ANCHOR_CHECK_MS);
    const refresh = setInterval(() => setTick((n) => n + 1), TIP_REFRESH_MS);
    return () => {
      clearInterval(check);
      clearInterval(refresh);
    };
  }, [render, anchor, box]);
  useEffect(() => {
    if (!pinned) return;
    const down = (e: Event) => {
      const t = e.target as Node | null;
      if (t && (ref.current?.contains(t) || anchor?.contains(t))) return;
      hideTip(true);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hideTip(true);
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [pinned, anchor]);
  if (!render || !box) return null;
  return (
    <div
      ref={ref}
      className={`hover-tip${pinned ? ' pinned' : ''}`}
      role={pinned ? 'dialog' : 'tooltip'}
      data-side={pos?.side ?? (pos?.below ? 'below' : 'above')}
      style={pos ? { left: pos.left, top: pos.top, ['--tail' as string]: `${pos.tail}px` } : { left: -9999, top: 0 }}
    >
      {render()}
    </div>
  );
}
