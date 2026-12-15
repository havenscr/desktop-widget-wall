import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { tip } from '../../ui/HoverTip';
import { useRemeasure } from '../../ui/useRemeasure';
import { TAG_COLORS, TAG_ICONS } from './rowLook';
import { useWatchStore } from './store';
import { tagsOf, type WatchTag } from './tagSet';

/** Dots a row shows at most; the rest are a "+N" after them. */
export const MAX_DOTS = 3;
/** A row dot, the gap between two, and the gap from the text before them (the CSS holds the same numbers). */
const DOT = 22;
const DOT_GAP = 4;
const TEXT_GAP = 8;

/** The colour of a tag as the CSS variable its dot, chip and header read. */
export function tagStyle(tag: WatchTag): CSSProperties {
  return { '--tag': TAG_COLORS[tag.color].css } as CSSProperties;
}

/** One tag as a round mark: its icon in its colour, inside a thin ring of it. The name is always said beside it or in the row's name. */
export function TagDot({ tag, size = DOT }: { tag: WatchTag; size?: number }) {
  const { Icon } = TAG_ICONS[tag.icon];
  return (
    <span className="w-dot" data-tag={tag.name} style={{ ...tagStyle(tag), width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.64)} stroke={2} />
    </span>
  );
}

/** The width of `n` dots, with a "+N" of `more` px after them when some are left out. */
export function dotsWidth(n: number, more: number): number {
  return n * DOT + Math.max(0, n - 1) * DOT_GAP + (more > 0 ? DOT_GAP + more : 0);
}

/** How many dots of `total` fit `room` px: up to three, fewer when the room is short; 0 when not even one does. `more` is the width of a "+N". */
export function fitDots(total: number, room: number, more: number): number {
  for (let n = Math.min(MAX_DOTS, total); n >= 1; n--) if (dotsWidth(n, total > n ? more : 0) <= room) return n;
  return 0;
}

function Dots({ tags, show }: { tags: readonly WatchTag[]; show: number }) {
  return (
    <>
      {tags.slice(0, show).map((t) => (
        <TagDot key={t.name} tag={t} />
      ))}
      {tags.length > show ? <span className="w-dotmore">+{tags.length - show}</span> : null}
    </>
  );
}

const namesOf = (tags: readonly WatchTag[]) => tags.map((t) => t.name).join(', ');

let pen: CanvasRenderingContext2D | null = null;

/**
 * The width of `text` on one line in the font of `el`, in layout pixels. Measured on a canvas, never with a probe in the page: a probe makes the
 * browser lay the whole page out again for every row, which froze a long tagged list for seconds. 0 where there is no canvas (a test).
 */
function textWidth(el: HTMLElement, text: string): number {
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return 0;
  const cs = getComputedStyle(el);
  pen.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return pen.measureText(text).width;
}

/** Measure again when a web font arrives. */
function useFontsDone(run: () => void) {
  useEffect(() => {
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    if (!fonts?.addEventListener) return;
    fonts.addEventListener('loadingdone', run);
    return () => fonts.removeEventListener('loadingdone', run);
  }, [run]);
}

/**
 * The second line of a row in the small and large views: its text, then the dots of its tags. The text is never cut for a dot: the whole text
 * with as many dots as fit beside it (three at most), else `short` in its place, so a tagged row always shows a dot. With no tags it is the text
 * alone (a text with a short form still takes that one when the line is too narrow).
 */
export function SubLine({ text, short = text, tags: names, className = '' }: { text: string; short?: string; tags?: readonly string[]; className?: string }) {
  const set = useWatchStore((s) => s.tagSet);
  const tags = tagsOf(set, names);
  const total = tags.length;
  const line = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState({ short: false, show: MAX_DOTS });
  const measure = useCallback(() => {
    const el = line.current;
    if (!el) return;
    const box = el.getBoundingClientRect().width;
    if (box === 0) return; // hidden for the moment (a hovered row gives its room to the actions): keep the last answer
    const k = el.offsetWidth ? box / el.offsetWidth : 1;
    const room = (words: string) => box / k - textWidth(el, words);
    const whole = room(text);
    let next = { short: whole < -0.5, show: MAX_DOTS };
    if (total) {
      const more = textWidth(el, `+${total}`);
      const full = fitDots(total, whole - TEXT_GAP, more);
      next = full > 0 ? { short: false, show: full } : { short: true, show: Math.max(1, fitDots(total, room(short) - TEXT_GAP, more)) };
    }
    setFit((was) => (was.short === next.short && was.show === next.show ? was : next));
  }, [text, short, total]);
  useLayoutEffect(measure, [measure]);
  useRemeasure(line, measure);
  useFontsDone(measure);
  const words = fit.short ? short : text;
  if (!total)
    return (
      <span ref={line} className={`w-sub ${className}`.trimEnd()} data-short={fit.short ? 'y' : 'n'}>
        {words}
      </span>
    );
  return (
    <span ref={line} className={`w-sub has-dots ${className}`.trimEnd()} data-short={fit.short ? 'y' : 'n'}>
      <span className="w-subtext">{words}</span>
      <span className="w-dots" aria-hidden="true" {...tip(namesOf(tags))}>
        <Dots tags={tags} show={fit.show} />
      </span>
    </span>
  );
}

/**
 * The tag dots of a list-view row (it has no second line): laid over the empty end of the label, so the label keeps exactly the width and the
 * lines it has with no tags. Three at most, then "+N"; fewer when the label leaves less room, and none when it leaves none (the row's
 * accessible name always says every tag). The small and large views draw theirs in `SubLine`.
 */
export function TagDots({ tags: names, label, mode }: { tags: readonly string[] | undefined; label: string; mode: string }) {
  const set = useWatchStore((s) => s.tagSet);
  const tags = mode === 'list' ? tagsOf(set, names) : [];
  const total = tags.length;
  const ref = useRef<HTMLSpanElement>(null);
  const [show, setShow] = useState(MAX_DOTS);
  const measure = useCallback(() => {
    const box = ref.current;
    const play = box?.parentElement;
    const text = play?.querySelector<HTMLElement>('.w-label');
    if (!box || !play || !text || play.getClientRects().length === 0) return;
    let used = text.getBoundingClientRect().left;
    const range = document.createRange();
    range.selectNodeContents(text);
    for (const r of Array.from(range.getClientRects())) used = Math.max(used, r.right);
    const t = text.getBoundingClientRect();
    // The stage is scaled to the screen: rectangles are screen pixels, offsets and widths are layout pixels.
    const k = play.offsetWidth ? play.getBoundingClientRect().width / play.offsetWidth : 1;
    const more = textWidth(box, `+${total}`);
    setShow(text.getAttribute('data-cut') === null ? fitDots(total, (t.right - used) / k - TEXT_GAP, more) : 0);
    box.style.right = `${Math.round(((play.getBoundingClientRect().right - t.right) / k) * 10) / 10}px`;
  }, [total]);
  useLayoutEffect(measure, [measure, label]);
  useEffect(() => {
    const text = ref.current?.parentElement?.querySelector<HTMLElement>('.w-label');
    if (!text || typeof ResizeObserver === 'undefined') return;
    let width = Number.NaN;
    const ro = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width;
      if (w === width) return;
      width = w;
      measure();
    });
    ro.observe(text);
    void document.fonts?.ready?.then(measure, () => undefined);
    return () => ro.disconnect();
  }, [measure]);
  useFontsDone(measure);
  if (!total) return null;
  return (
    <span ref={ref} className="w-dots at-end" data-show={show} aria-hidden="true" {...tip(namesOf(tags))}>
      {show > 0 ? <Dots tags={tags} show={show} /> : null}
    </span>
  );
}
