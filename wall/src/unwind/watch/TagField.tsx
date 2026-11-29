import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { IconCheck, IconX } from '@tabler/icons-react';
import { kindName } from './links';
import { cleanTag, cleanTags, MAX_TAGS, type SavedItem } from './saved';
import { useWatchStore } from './store';

/** What the field says when an eighth-and-one tag is typed. */
export const TAG_FULL = `At most ${MAX_TAGS} tags.`;
const SUGGESTIONS = 4;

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
  useEffect(() => {
    // The newest pill and the field stay in sight.
    const el = box.current;
    if (el) el.scrollLeft = el.scrollWidth;
    hideCut();
  }, [tags]);
  /** A pill the box cuts at an edge is never drawn half: it is hidden (still in its place) until scrolled whole into view. */
  const hideCut = () => {
    const el = box.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    const left = b.left + el.clientLeft;
    const right = left + el.clientWidth;
    for (const c of el.querySelectorAll<HTMLElement>('.w-tagon')) {
      const r = c.getBoundingClientRect();
      c.classList.toggle('cut', r.left < left - 0.5 || r.right > right + 0.5);
    }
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
        <div className="w-tagbox" ref={box} onScroll={hideCut} onClick={() => ref.current?.focus()}>
          {tags.map((t) => (
            <span key={t} className="tag w-tagon">
              {t}
              <button
                type="button"
                className="w-tagx"
                title={`Take off the tag ${t}`}
                aria-label={`Take off the tag ${t}`}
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
