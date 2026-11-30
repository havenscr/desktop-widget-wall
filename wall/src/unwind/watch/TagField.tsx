import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { IconCheck, IconX } from '@tabler/icons-react';
import { kindName } from './links';
import { cleanTag, cleanTags, MAX_TAGS, type SavedItem } from './saved';
import { useWatchStore } from './store';

/** What the field says when an eighth-and-one tag is typed. */
export const TAG_FULL = `At most ${MAX_TAGS} tags.`;
const SUGGESTIONS = 4;
/** From the box's left edge to the end of the "+N" mark: its offset (6), its width (40) and a gap (4). */
const MORE_EDGE = 50;

/** Tags already on some item of the list, most used first (each once, as first written). */
export function tagsInUse(items: readonly SavedItem[]): string[] {
  const seen = new Map<string, { name: string; n: number }>();
  for (const i of items)
    for (const t of i.tags ?? []) {
      const low = t.toLowerCase();
      const had = seen.get(low);
      if (had) had.n += 1;
      else seen.set(low, { name: t, n: 1 });
    }
  return [...seen.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).map((v) => v.name);
}

/**
 * The row of "Tag as...": the item's tags as pills and a field after them. A comma or Enter adds what is typed, Backspace
 * on an empty field takes the last tag off, Enter on an empty field (or the tick) saves, Escape keeps the old tags.
 * Under the row, tags already used elsewhere in the list are offered as one-press suggestions. At most 8 tags.
 */
export function TagField({ item, icon, onDone }: { item: SavedItem; icon: ReactNode; onDone: (key: string) => void }) {
  const key = `${item.kind}:${item.id}`;
  const [tags, setTags] = useState<string[]>(item.tags ?? []);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const saved = useWatchStore((s) => s.saved);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const [cutN, setCutN] = useState(0);
  useEffect(() => {
    // The newest pill and the field stay in sight.
    const el = box.current;
    if (el) el.scrollLeft = el.scrollWidth;
    hideCut();
  }, [tags]);
  useEffect(() => {
    // A new width (the card grows or shrinks, the wall is resized) moves the box's edges: the cut pills are found again.
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => hideCut());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    // A vertical wheel over the box scrolls it sideways (it has no scrollbar to drag). React's wheel listener is passive,
    // so the list behind would scroll first; a native listener that is not passive keeps the wheel in the box while it
    // can still move that way, and hands it on at either end.
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      // scrollWidth and clientWidth are whole pixels while scrollLeft can stop half a pixel short of the end.
      const max = el.scrollWidth - el.clientWidth - 1;
      if ((e.deltaY > 0 && el.scrollLeft >= max) || (e.deltaY < 0 && el.scrollLeft <= 0)) return;
      e.preventDefault();
      // Firefox can count the wheel in lines or pages rather than pixels.
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  /**
   * A pill the box cuts at an edge is never drawn half: it is made see-through (`cut`, still in its place, still in the
   * reading and tab order, and a focus brings it whole into view). The ones cut at the left are counted in a "+N" mark
   * that sits over their place, and a pill under that mark counts as cut too.
   */
  const hideCut = () => {
    const el = box.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    const left = b.left + el.clientLeft;
    const right = left + el.clientWidth;
    const pills = [...el.querySelectorAll<HTMLElement>('.w-tagon')].map((c) => ({ c, r: c.getBoundingClientRect() }));
    const marked = pills.some(({ r }) => r.left < left - 0.5);
    const from = marked ? left + MORE_EDGE : left;
    let n = 0;
    for (const { c, r } of pills) {
      const lcut = r.left < from - 0.5;
      if (lcut) n += 1;
      c.classList.toggle('cut', lcut || r.right > right + 0.5);
    }
    setCutN(n);
  };
  /** A cut pill's remove button took focus (Tab or Shift+Tab): the box scrolls to bring the pill whole into view. */
  const reveal = (pill: HTMLElement | null) => {
    const el = box.current;
    if (!el || !pill) return;
    const b = el.getBoundingClientRect();
    const left = b.left + el.clientLeft;
    const right = left + el.clientWidth;
    const r = pill.getBoundingClientRect();
    if (r.left < left + MORE_EDGE) el.scrollLeft -= left + MORE_EDGE - r.left;
    else if (r.right > right) el.scrollLeft += r.right - right + 6;
    pill.classList.remove('cut');
    hideCut();
    pill.classList.remove('cut');
  };

  /** Add each comma-separated piece. `rest` is what was refused (from the first refused piece on), null when all went in. */
  const add = (raw: string): { list: string[]; rest: string | null } => {
    let next = tags;
    let rest: string | null = null;
    const pieces = raw.split(',');
    for (let i = 0; i < pieces.length; i++) {
      const tag = cleanTag(pieces[i]);
      if (!tag) continue;
      if (next.some((t) => t.toLowerCase() === tag.toLowerCase())) continue;
      if (next.length >= MAX_TAGS) {
        rest = pieces.slice(i).join(',');
        break;
      }
      next = cleanTags([...next, tag]) ?? next;
    }
    setError(rest === null ? null : TAG_FULL);
    setTags(next);
    return { list: next, rest };
  };
  const save = (list: string[]) => {
    useWatchStore.getState().setTags(key, list);
    onDone(key);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (text.trim()) {
        // A refused add keeps what was typed, with the error under the field.
        setText(add(text).rest ?? '');
      } else save(tags);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onDone(key);
    } else if (e.key === 'Backspace' && text === '' && tags.length > 0) {
      e.preventDefault();
      setTags(tags.slice(0, -1));
      setError(null);
    }
  };
  const onChange = (value: string) => {
    if (value.includes(',')) {
      const at = value.lastIndexOf(',');
      const rest = add(value.slice(0, at)).rest;
      setText([rest, value.slice(at + 1)].filter((x) => x).join(','));
    } else {
      setText(value);
      setError(null);
    }
  };
  const typed = text.trim().toLowerCase().replace(/^#+/, '');
  const offers = tagsInUse(saved)
    .filter((t) => !tags.some((x) => x.toLowerCase() === t.toLowerCase()) && t.toLowerCase().includes(typed))
    .slice(0, SUGGESTIONS);
  return (
    <div className="w-link-row w-tagfield">
      <div className="w-row editing">
        <span className="w-kind" title={kindName(item.kind)}>
          {icon}
        </span>
        <div className="w-tagwrap">
          {cutN > 0 && (
            <span
              className="w-tagmore"
              aria-hidden="true"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (box.current) box.current.scrollLeft = 0;
                hideCut();
              }}
            >
              +{cutN}
            </span>
          )}
          <div className="w-tagbox" ref={box} onScroll={hideCut} onClick={() => ref.current?.focus()}>
            {tags.map((t) => (
              <span key={t} className="tag w-tagon">
                {t}
                <button
                  type="button"
                  className="w-tagx"
                  title={`Take off the tag ${t}`}
                  aria-label={`Take off the tag ${t}`}
                  onFocus={(e) => reveal(e.currentTarget.closest<HTMLElement>('.w-tagon'))}
                  onClick={(e) => {
                    e.stopPropagation();
                    setTags(tags.filter((x) => x !== t));
                    setError(null);
                    ref.current?.focus();
                  }}
                >
                  <IconX size={14} aria-hidden="true" />
                </button>
              </span>
            ))}
            <input
              ref={ref}
              className="w-tagin"
              value={text}
              spellCheck={false}
              autoComplete="off"
              placeholder={tags.length === 0 ? 'Add a tag' : ''}
              aria-label={`Tags for ${item.label}`}
              aria-invalid={error ? true : undefined}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={onKey}
            />
          </div>
        </div>
        <button type="button" className="w-mini" title="Save the tags" aria-label="Save the tags" onClick={() => save(text.trim() ? add(text).list : tags)}>
          <IconCheck size={20} aria-hidden="true" />
        </button>
      </div>
      {error ? (
        <div className="w-err" role="alert">
          {error}
        </div>
      ) : offers.length > 0 ? (
        <div className="w-suggest" role="group" aria-label="Tags already in use">
          {offers.map((t) => (
            <button
              key={t}
              type="button"
              className="tag w-suggest-tag"
              title={`Add the tag ${t}`}
              onClick={() => {
                add(t);
                ref.current?.focus();
              }}
            >
              {t}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
