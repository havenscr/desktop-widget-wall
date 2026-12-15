import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { IconGripVertical, IconPlus, IconTrash } from '@tabler/icons-react';
import { FitTitle } from '../../ui/FitTitle';
import { tip } from '../../ui/HoverTip';
import { lookPlace } from './LookPicker';
import { TAG_COLOR_IDS, TAG_COLORS, TAG_ICON_IDS, TAG_ICONS } from './rowLook';
import { cleanTag, MAX_TAG } from './saved';
import { useWatchStore } from './store';
import { TagDot } from './TagDots';
import { MAX_SET, sameTag, tagNameError, tagOf, tagsOutside, type WatchTag } from './tagSet';

/** The sheet's width in stage px: the list of tags (540), a gap (14) and the chosen tag (440). */
export const TAG_EDITOR_W = 994;
const EDGE = 8;

/** A free name for a tag just made: "New tag", then "New tag 2" and on. */
function freeName(set: readonly WatchTag[]): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? 'New tag' : `New tag ${n}`;
    if (!set.some((t) => sameTag(t.name, name))) return name;
  }
}

/** `set` with the tag `name` moved to place `to`. */
export function moveTag(set: readonly WatchTag[], name: string, to: number): WatchTag[] {
  const from = set.findIndex((t) => sameTag(t.name, name));
  if (from < 0 || to < 0 || to >= set.length || to === from) return [...set];
  const out = set.filter((_, i) => i !== from);
  out.splice(to, 0, set[from]!);
  return out;
}

/**
 * The Edit tags sheet (approved drawing D1), opened from the tick list's foot or the sort menu: the set in two columns on the left (drag a
 * grip, or the arrow keys on it, to reorder), the chosen tag on the right (name, icon, colour, delete). An icon, a colour and the order apply at
 * once. A typed name is kept by Enter, Done, a press outside, choosing another tag and "New tag"; only Escape leaves it. A name that is empty or
 * taken says so under the field and is never kept. Under the list: tags on items that the set does not hold, to add or to take off every item.
 * `back` is asked for the opener when the sheet closes (its row may have moved); a press that focused something else keeps that focus.
 */
export function TagEditor({ host, near, back, onClose }: { host: HTMLElement; near: HTMLElement; back: () => HTMLElement | null; onClose: () => void }) {
  const set = useWatchStore((s) => s.tagSet);
  const saved = useWatchStore((s) => s.saved);
  const [chosen, setChosen] = useState<string | null>(set[0]?.name ?? null);
  const [name, setName] = useState(chosen ?? '');
  /** The delete key was pressed once for a tag that is on items: the next press deletes. */
  const [armed, setArmed] = useState(false);
  /** The order while a grip is dragged; written once, on release. */
  const [order, setOrder] = useState<WatchTag[] | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  /** Focus to place after the next draw: a grip that moved, a row, or the name field of a new tag. */
  const want = useRef<{ what: 'grip' | 'pick' | 'field'; tag: string } | null>(null);

  const tags = order ?? set;
  const tag = chosen === null ? undefined : set.find((t) => sameTag(t.name, chosen));
  const error = tag ? tagNameError(set, name, tag.name) : null;
  const uses = (n: string) => saved.filter((i) => i.tags?.some((t) => sameTag(t, n))).length;
  const used = tag ? uses(tag.name) : 0;
  const outside = tagsOutside(saved, set);

  /** Keep the typed name when it can be one; the chosen tag's name after that. */
  const keepName = (): string | null => {
    if (!tag) return null;
    const clean = cleanTag(name);
    if (!useWatchStore.getState().renameTag(tag.name, clean)) return tag.name;
    setChosen(clean);
    setName(clean);
    return clean;
  };
  const choose = (next: string | null) => {
    setChosen(next);
    setName(next ?? '');
    setArmed(false);
  };

  const finish = (keep: boolean, focus: 'opener' | 'press') => {
    if (keep) keepName();
    onClose();
    setTimeout(() => {
      const now = document.activeElement;
      if (focus === 'press' && now && now !== document.body && now.isConnected && !box.current?.contains(now)) return;
      back()?.focus();
    }, 0);
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useLayoutEffect(() => {
    const put = () => {
      const h = box.current?.offsetHeight ?? 0;
      // Beside the card on the stage; inside the library, which it nearly fills, in the middle.
      const p = host === near ? { left: Math.max(EDGE, (host.offsetWidth - TAG_EDITOR_W) / 2), top: Math.max(EDGE, (host.offsetHeight - h) / 2) } : lookPlace(host, near, h, TAG_EDITOR_W);
      setAt((was) => (was && was.left === p.left && was.top === p.top ? was : p));
    };
    put();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(put);
    watch.observe(host);
    if (box.current) watch.observe(box.current);
    return () => watch.disconnect();
  }, [host, near]);

  useEffect(() => {
    (box.current?.querySelector<HTMLElement>('.w-tagpick.on') ?? box.current?.querySelector<HTMLElement>('.w-tagnew'))?.focus();
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || box.current?.contains(e.target)) return;
      finishRef.current(true, 'press');
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, []);

  // A moved, renamed or new row is another place in the page: the focus follows it.
  useLayoutEffect(() => {
    const w = want.current;
    if (!w) return;
    want.current = null;
    if (w.what === 'field') {
      field.current?.focus();
      field.current?.select();
      return;
    }
    const row = [...(box.current?.querySelectorAll<HTMLElement>('.w-tagrow') ?? [])].find((r) => sameTag(r.dataset.tag ?? '', w.tag));
    row?.querySelector<HTMLElement>(w.what === 'grip' ? '.w-taggrip' : '.w-tagpick')?.focus();
  });

  const change = (part: Partial<WatchTag>) => tag && useWatchStore.getState().setTagSet(set.map((t) => (t === tag ? { ...t, ...part } : t)));

  const addNew = () => {
    keepName();
    const now = useWatchStore.getState().tagSet;
    if (now.length >= MAX_SET) return;
    // The colour the set uses least, so a new tag tells itself apart.
    const color = [...TAG_COLOR_IDS].sort((a, b) => now.filter((t) => t.color === a).length - now.filter((t) => t.color === b).length)[0]!;
    const made = freeName(now);
    useWatchStore.getState().setTagSet([...now, { name: made, icon: 'tag', color }]);
    choose(made);
    want.current = { what: 'field', tag: made };
  };
  const adopt = (n: string) => {
    keepName();
    useWatchStore.getState().setTagSet([...useWatchStore.getState().tagSet, tagOf([], n)]);
    choose(n);
    want.current = { what: 'pick', tag: n };
  };
  const remove = () => {
    if (!tag) return;
    if (used > 0 && !armed) return setArmed(true);
    const i = set.indexOf(tag);
    const next = (set[i + 1] ?? set[i - 1])?.name ?? null;
    useWatchStore.getState().deleteTag(tag.name);
    choose(next);
    if (next) want.current = { what: 'pick', tag: next };
    else box.current?.querySelector<HTMLElement>('.w-tagnew')?.focus();
  };

  const gripKey = (e: KeyboardEvent, n: string, i: number) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    if (i + step < 0 || i + step >= set.length) return;
    want.current = { what: 'grip', tag: n };
    useWatchStore.getState().setTagSet(moveTag(set, n, i + step));
  };
  const dragEnd = useRef<(() => void) | null>(null);
  useEffect(() => () => dragEnd.current?.(), []);
  const startDrag = (e: ReactPointerEvent, n: string) => {
    if (e.button !== 0) return;
    let now = [...set];
    setDrag(n);
    const move = (p: PointerEvent) => {
      const over = document.elementFromPoint(p.clientX, p.clientY)?.closest<HTMLElement>('.w-tagrow');
      if (!over || !box.current?.contains(over) || sameTag(over.dataset.tag ?? '', n)) return;
      now = moveTag(now, n, now.findIndex((t) => sameTag(t.name, over.dataset.tag ?? '')));
      setOrder(now);
    };
    const end = (keep: boolean) => () => {
      dragEnd.current?.();
      if (keep) {
        want.current = { what: 'grip', tag: n };
        useWatchStore.getState().setTagSet(now);
      }
      setOrder(null);
      setDrag(null);
    };
    const up = end(true);
    const cancel = end(false);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    dragEnd.current = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      dragEnd.current = null;
    };
  };

  // Escape is the sheet's own and stops here; every other key goes on (Tab reaches the Library's focus wrap).
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (drag !== null) {
      dragEnd.current?.();
      setOrder(null);
      setDrag(null);
      return;
    }
    finish(false, 'opener');
  };
  const full = set.length >= MAX_SET;
  const maxHeight = host.offsetHeight > 0 ? host.offsetHeight - EDGE * 2 : undefined;
  const style = at ? { left: at.left, top: at.top, width: TAG_EDITOR_W } : { left: 0, top: 0, width: TAG_EDITOR_W, visibility: 'hidden' as const };

  return createPortal(
    <div ref={box} className="w-tagedit" role="dialog" aria-label="Edit tags" tabIndex={-1} style={style} onKeyDown={onKey}>
      <section className="w-tagpane list" style={{ maxHeight }} aria-label="Tags in the set">
        <div className="w-taghead">
          <span className="w-tagtitle">Edit tags</span>
          <span className="w-tagnote">{`${set.length} of ${MAX_SET} · drag to reorder`}</span>
        </div>
        <div className="w-tagscroll">
          <ul className="w-taggrid">
            {tags.map((t, i) => {
              const on = tag !== undefined && sameTag(t.name, tag.name);
              return (
                <li key={t.name.toLowerCase()} className={`w-tagrow${on ? ' on' : ''}${drag !== null && sameTag(drag, t.name) ? ' drag' : ''}`} data-tag={t.name}>
                  <button type="button" className="w-taggrip" aria-label={`Move ${t.name}, ${i + 1} of ${tags.length}`} {...tip('Drag to reorder, or press the arrow keys')} onPointerDown={(e) => startDrag(e, t.name)} onKeyDown={(e) => gripKey(e, t.name, i)}>
                    <IconGripVertical size={20} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`w-tagpick${on ? ' on' : ''}`}
                    aria-pressed={on}
                    {...tip(`Change the name, icon and colour of ${t.name}`)}
                    onClick={() => {
                      if (on) return;
                      keepName();
                      choose(t.name);
                    }}
                  >
                    <TagDot tag={t} size={28} />
                    <FitTitle top={18} boxH={40} lh={1.1} className="w-tickname">
                      {t.name}
                    </FitTitle>
                  </button>
                </li>
              );
            })}
          </ul>
          {outside.length > 0 ? (
            <>
              <div className="w-looklb">Not in the set</div>
              <ul className="w-tagout">
                {outside.map((t) => (
                  <li key={t.name.toLowerCase()} className="w-tagoutrow" data-tag={t.name}>
                    <TagDot tag={tagOf([], t.name)} size={28} />
                    <FitTitle top={18} boxH={40} lh={1.1} className="w-tickname">
                      {t.name}
                    </FitTitle>
                    <button type="button" className="w-lookvids" disabled={full} {...tip(full ? `The set holds at most ${MAX_SET} tags` : `Put ${t.name} in the set`)} aria-label={`Add ${t.name} to the set`} onClick={() => adopt(t.name)}>
                      Add
                    </button>
                    <button
                      type="button"
                      className="w-lookreset"
                      aria-label={`Remove ${t.name} from all ${t.count}`}
                      {...tip(`Take ${t.name} off every item that has it`)}
                      onClick={() => {
                        useWatchStore.getState().deleteTag(t.name);
                        box.current?.querySelector<HTMLElement>('.w-tagnew')?.focus();
                      }}
                    >
                      Remove from all {t.count}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
        <div className="w-tagfoot">
          <button type="button" className="w-lookvids w-tagnew" aria-disabled={full ? 'true' : undefined} {...tip(full ? `The set holds at most ${MAX_SET} tags` : 'Make a new tag')} onClick={addNew}>
            <IconPlus size={20} aria-hidden="true" />
            <span>New tag</span>
          </button>
          <span className="w-tagnote">Also in the sort menu and a row&apos;s Tags</span>
        </div>
      </section>
      {tag ? (
        <section className="w-tagpane one" aria-label={`The tag ${tag.name}`}>
          <input
            ref={field}
            className="w-lookname"
            value={name}
            maxLength={MAX_TAG}
            aria-label="Name of this tag"
            aria-invalid={error !== null}
            aria-describedby={error ? 'w-tagerr' : undefined}
            {...tip('The name of this tag; Enter keeps it')}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              keepName();
            }}
          />
          <div className="w-looklb" id="w-tagicons">
            Icon
          </div>
          <div className="w-lookicons" role="group" aria-labelledby="w-tagicons">
            {TAG_ICON_IDS.map((id) => {
              const { Icon, name: label } = TAG_ICONS[id];
              const on = tag.icon === id;
              return (
                <button key={id} type="button" className={`w-lookicon${on ? ' on' : ''}`} aria-pressed={on} aria-label={label} data-icon={id} {...tip(`${label} icon`)} onClick={() => change({ icon: id })}>
                  <Icon size={24} stroke={2} aria-hidden="true" />
                </button>
              );
            })}
          </div>
          <div className="w-looklb" id="w-tagcolors">
            Colour
          </div>
          <div className="w-lookbgs" role="group" aria-labelledby="w-tagcolors">
            {TAG_COLOR_IDS.map((id) => {
              const on = tag.color === id;
              const label = TAG_COLORS[id].name;
              return (
                <button key={id} type="button" className={`w-lookbg${on ? ' on' : ''}`} aria-pressed={on} aria-label={`${label} colour`} data-color={id} {...tip(`${label} colour`)} onClick={() => change({ color: id })}>
                  <i style={{ background: TAG_COLORS[id].css }} aria-hidden="true" />
                </button>
              );
            })}
          </div>
          <div className="w-tagerr" id="w-tagerr" role="status">
            {error}
          </div>
          <div className="w-lookfoot">
            <button type="button" className={`w-lookreset${armed ? ' armed' : ''}`} {...tip(used > 0 ? `Take this tag out of the set and off ${used === 1 ? 'the item' : `all ${used} items`} that ${used === 1 ? 'has' : 'have'} it` : 'Take this tag out of the set')} onClick={remove}>
              <IconTrash size={20} aria-hidden="true" />
              <span>{armed ? `Delete and untag ${used}?` : 'Delete'}</span>
            </button>
            <button type="button" className="w-lookdone" {...tip('Keep the name and close')} onClick={() => finish(true, 'opener')}>
              Done
            </button>
          </div>
        </section>
      ) : null}
    </div>,
    host,
  );
}
