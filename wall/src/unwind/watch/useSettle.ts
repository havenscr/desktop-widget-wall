import { useEffect } from 'react';

/** A channel page's list; the history has a box of the same class. */
const CHANNEL_BOX = '.ws-scroll';
/** What a scroll box in the Library rests on: the rows of each kind of list. */
const BOXES: readonly [box: string, rows: string][] = [
  ['.lib-grid', ':scope > li'],
  ['.lib-rail', ':scope > *'],
  ['.yt-rowscroll', '.yt-list > li'],
  ['.lib-hist .wh-scroll, .lib-hist .ws-scroll', '.wh-item, .whs-item'],
  [CHANNEL_BOX, '.wcp-item'],
];
/** A gap a row may have to the top edge and still count as resting on it. */
const NEAR_PX = 1.5;

/** The tops of the rows in the box, from the start of its content, in the box's own pixels (the stage is scaled), each once and in order. */
function rowTops(el: HTMLElement, rows: string): number[] {
  const box = el.getBoundingClientRect();
  const scale = el.offsetHeight > 0 && box.height > 0 ? box.height / el.offsetHeight : 1;
  const tops = [...el.querySelectorAll<HTMLElement>(rows)].map((r) => (r.getBoundingClientRect().top - box.top) / scale + el.scrollTop);
  return tops.sort((a, b) => a - b).filter((t, i) => i === 0 || t - tops[i - 1]! > NEAR_PX);
}

/** The row the box comes to rest on from `at`: the next one the way it was going, the first or the last when there is none. */
export function restAt(tops: readonly number[], at: number, down: boolean): number {
  if (tops.length === 0 || tops[0]! >= at - NEAR_PX) return 0;
  const on = tops.find((t) => Math.abs(t - at) <= NEAR_PX);
  if (on !== undefined) return on;
  return (down ? tops.find((t) => t > at) : [...tops].reverse().find((t) => t < at)) ?? tops[tops.length - 1]!;
}

/** The space under the last row that lets the scroll end with a row's top on the edge, for content `height` tall in a box of `room`. */
export function endSpace(tops: readonly number[], height: number, room: number): number {
  const over = height - room;
  if (over <= NEAR_PX) return 0;
  const stop = tops.find((t) => t >= over - NEAR_PX);
  return stop === undefined ? 0 : Math.max(0, Math.ceil(stop - over));
}

/**
 * No tile, row or border in the Library is left cut by the edge of the box it scrolls in: every scroll comes to rest with the
 * top of a row on the top edge, and while more is below the foot fades (`data-more`). One listener on the panel serves the
 * saved list and the results, the rail, the history, and the pages of a channel and of a playlist's songs.
 */
export function useSettle(panel: HTMLElement | null): void {
  useEffect(() => {
    if (!panel) return;
    const last = new WeakMap<Element, { at: number; down: boolean }>();
    const boxes = () => BOXES.flatMap(([box, rows]) => [...panel.querySelectorAll<HTMLElement>(box)].filter((el) => box !== CHANNEL_BOX || !el.closest('.lib-hist')).map((el) => [el, rows] as const));
    const upright = (el: HTMLElement) => el.scrollHeight - el.clientHeight > NEAR_PX && getComputedStyle(el).overflowY !== 'hidden';
    const mark = (el: HTMLElement) => el.toggleAttribute('data-more', upright(el) && el.scrollHeight - el.scrollTop - el.clientHeight > 2);
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        for (const [el, rows] of boxes()) {
          const had = parseFloat(el.style.paddingBottom) || 0;
          const need = upright(el) ? endSpace(rowTops(el, rows), el.scrollHeight - had, el.clientHeight) : 0;
          if (need !== had) el.style.paddingBottom = need ? `${need}px` : '';
          mark(el);
        }
      });
    };
    const onScroll = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      const was = last.get(el)?.at ?? 0;
      if (el.scrollTop !== was) last.set(el, { at: el.scrollTop, down: el.scrollTop > was });
      mark(el);
    };
    const onEnd = (e: Event) => {
      const row = boxes().find(([el]) => el === e.target);
      if (!row || !upright(row[0])) return;
      const [el, rows] = row;
      const to = restAt(rowTops(el, rows), el.scrollTop, last.get(el)?.down ?? true);
      if (Math.abs(to - el.scrollTop) > NEAR_PX) el.scrollTo({ top: to, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    measure();
    panel.addEventListener('scroll', onScroll, true);
    panel.addEventListener('scrollend', onEnd, true);
    const seen = new MutationObserver(measure);
    seen.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
      panel.removeEventListener('scroll', onScroll, true);
      panel.removeEventListener('scrollend', onEnd, true);
    };
  }, [panel]);
}
