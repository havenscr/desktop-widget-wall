import { useCallback, useEffect, useState } from 'react';

/** Whether a list is cut off below, and whether it is scrolled to its end (within 4 px). Blank room a list was given under its last row (tasks/board/useLaneGrow.ts) is not content. */
export function edgeOf(el: HTMLElement): { over: boolean; end: boolean } {
  const rows = el.scrollHeight - (parseFloat(el.style.paddingBottom) || 0);
  const over = rows - el.clientHeight > 1;
  return { over, end: !over || rows - el.scrollTop - el.clientHeight < 4 };
}

/**
 * Drives the `.sb-fade-bottom` mask (ui/scrollbar.css) for a scrolling list: `over` while the list overflows, `end` once it
 * is scrolled to its foot. It re-reads on scroll, whenever `deps` change and whenever the list is resized, so a resize that
 * makes every row fit drops the fade and one that overflows brings it back. A list that also takes `sb-fade-top` fades along its head while `scrolled`. Spread `attach` on the list as `ref` and
 * `onScroll`; `className` is the class string to add.
 */
export function useListEdge(deps: readonly unknown[]) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [state, setState] = useState({ over: false, end: false, top: false });
  const check = useCallback(() => {
    if (!el) return;
    // The scroll bar's real width (0 where bars are overlays), so the mask keeps only that much solid at the right.
    el.style.setProperty('--sb-bar', `${Math.max(0, el.offsetWidth - el.clientWidth)}px`);
    const next = { ...edgeOf(el), top: el.scrollTop > 4 };
    setState((s) => (s.over === next.over && s.end === next.end && s.top === next.top ? s : next));
  }, [el]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(check, [check, ...deps]);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, check]);
  return {
    ref: setEl,
    onScroll: check,
    className: `sb-fade-bottom${state.over ? ' over' : ''}${state.end ? ' end' : ''}${state.top ? ' scrolled' : ''}`,
  };
}
