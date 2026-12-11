import { IconCheck, IconChevronDown, IconChevronRight, IconX } from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { TaskItem } from '../model';
import { CHECKLIST_CHANGED, CHECKLIST_UNCONFIRMED, checkAnnouncement, checkLine, firstOpen, foldsOf, readChecklist, readShowAll, writeShowAll, type ChecklistItem, type ChecklistView } from './checklistTask';
import { menuFloor } from './MoveMenu';
import { swallowNextClick } from './TaskMenu';

/** The pop-out's width, design pixels (the stage is 2560 by 720). */
export const CHECK_POP_W = 480;
const STAGE_W = 2560;
const STAGE_H = 720;
const EDGE = 8;
/** The gap between the card and the pop-out. */
const GAP = 8;

/**
 * Where the pop-out goes beside its card, design pixels inside the stage: its left edge 8 px right of the card, level with the card's
 * top; flipped to the card's left when it would pass the stage's right edge (2552); moved up when its foot would pass `limit` (the
 * menu floor, or the stage's foot for a list with no groups). Never off the stage.
 */
export function placeChecklist(card: { left: number; right: number; top: number }, width: number, height: number, limit: number): { left: number; top: number; flipped: boolean } {
  let left = card.right + GAP;
  let flipped = false;
  if (left + width > STAGE_W - EDGE) {
    left = card.left - GAP - width;
    flipped = true;
  }
  left = Math.max(EDGE, Math.min(left, STAGE_W - EDGE - width));
  const top = Math.min(card.top, limit - height);
  return { left, top: Math.max(EDGE, Math.min(top, STAGE_H - EDGE - height)), flipped };
}

/**
 * The checklist pop-out of a Tasks board card (votes cl-b, d-c and l-b): opened from the card's count pill, drawn on the stage beside
 * the card. It reads the checklist fresh, shows only the open items unless the task is set to All (kept per task), folds `## Group`
 * sections (the first group with an open item opens), and ticks one item at a time through `wall2_task_check_line` under the task's
 * shared lock. An item ticked here stays in view until the pop-out closes, so the focus never jumps. Escape, the close button, a
 * press away, the wheel or a lane scroll outside it closes it.
 */
export function ChecklistPop({
  task,
  pill,
  busy,
  save,
  onCounts,
  onOpenTask,
  onClose,
}: {
  task: TaskItem;
  /** The count pill that opened it: the pop-out sits beside its card and focus goes back to it. */
  pill: HTMLElement;
  /** True while another write for this task runs (the editor's Save, a menu write). */
  busy: boolean;
  /** Runs one tick under the task's lock and settles its outcome on the board even after the pop-out closes (`alive` false then);
   * null when the task is busy. */
  save: (run: () => Promise<ChecklistView>, alive: () => boolean) => Promise<ChecklistView> | null;
  /** The checklist's counts after a read, for the card's pill (a tick's counts go through `save`). */
  onCounts: (c: { done: number; total: number }) => void;
  onOpenTask: () => void;
  onClose: (restore: boolean) => void;
}) {
  const id = task.id;
  const [view, setView] = useState<ChecklistView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [pending, setPending] = useState<{ index: number; done: boolean } | null>(null);
  const [showAll, setShowAll] = useState(() => readShowAll(id));
  const [open, setOpen] = useState<Set<string> | null>(null);
  // Items ticked while the pop-out is open stay in view in Open mode until it closes.
  const [kept, setKept] = useState<ReadonlySet<number>>(new Set());
  const [pos, setPos] = useState<{ left: number; top: number; flipped: boolean; maxHeight: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  // True from a tick's click to its outcome: a second click before the next render is dropped quietly.
  const flying = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const countsRef = useRef(onCounts);
  countsRef.current = onCounts;
  const stage = pill.closest('.stage') as HTMLElement | null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = () => {
    setError(null);
    setNote(null);
    readChecklist(id).then(
      (v) => {
        if (!mounted.current) return;
        setView(v);
        setKept(new Set());
        setOpen((cur) => cur ?? firstOpen(foldsOf(v.items)));
        countsRef.current({ done: v.done, total: v.total });
      },
      (e: unknown) => mounted.current && setError(e instanceof Error ? e.message : 'Could not read the checklist'),
    );
  };
  useEffect(load, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const folds = view ? foldsOf(view.items) : [];
  const grouped = folds.some((f) => f.name !== null);
  const named = folds.filter((f) => f.name !== null);
  const openSet = open ?? new Set<string>();
  const allOpen = named.every((f) => openSet.has(f.key));
  const shows = (it: ChecklistItem) => showAll || !it.done || kept.has(it.index);
  const hidden = view ? view.items.filter((it) => !shows(it)).length : 0;

  // Placed after every change of its content: beside the card, flipped near the right edge, capped above the floor (or, with no
  // groups, the stage's foot) and scrolling past it.
  useLayoutEffect(() => {
    const el = root.current;
    const card = pill.closest<HTMLElement>('.tb-row') ?? pill;
    if (!el) return;
    const s = stage?.getBoundingClientRect();
    const scale = s && s.width > 0 ? s.width / STAGE_W : 1;
    const ox = s?.left ?? 0;
    const oy = s?.top ?? 0;
    const limit = grouped || !view ? menuFloor(oy, scale) : STAGE_H - EDGE;
    const maxHeight = limit - EDGE;
    el.style.maxHeight = `${maxHeight}px`;
    const h = el.getBoundingClientRect().height / scale;
    const r = card.getBoundingClientRect();
    const p = placeChecklist({ left: (r.left - ox) / scale, right: (r.right - ox) / scale, top: (r.top - oy) / scale }, CHECK_POP_W, h, limit);
    setPos((cur) => (cur && cur.left === p.left && cur.top === p.top && cur.maxHeight === maxHeight ? cur : { ...p, maxHeight }));
  });

  // Focus goes into the pop-out once it is placed.
  const placed = pos !== null;
  useEffect(() => {
    if (placed) root.current?.focus({ preventScroll: true });
  }, [placed]);

  // A press away (not on the pill, which closes it by its own tap), the wheel or a scroll outside it closes it.
  useEffect(() => {
    const inside = (e: Event) => {
      const t = e.target as Node | null;
      return !!t && (!!root.current?.contains(t) || pill.contains(t));
    };
    const away = (e: Event) => {
      if (inside(e)) return;
      if (e.type === 'pointerdown') swallowNextClick();
      closeRef.current(false);
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('wheel', away, true);
    document.addEventListener('scroll', away, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('wheel', away, true);
      document.removeEventListener('scroll', away, true);
    };
  }, [pill]);

  const choose = (all: boolean) => {
    setShowAll(all);
    writeShowAll(id, all);
  };

  const tick = (it: ChecklistItem) => {
    if (!view || flying.current || pending || busy) return;
    const done = !it.done;
    const block = view.block_hash;
    flying.current = true;
    setPending({ index: it.index, done });
    setNote(null);
    const job = save(() => checkLine(id, it, block, done), () => mounted.current);
    if (job === null) {
      flying.current = false;
      setPending(null);
      setNote('Another change to this task is saving');
      return;
    }
    job
      .then(
        (v) => {
          if (!mounted.current) return;
          setView(v);
          // The ticked item stays in view; when the block moved (the notes changed too) the old indexes mean nothing, so none stay.
          setKept((k) => (v.block_hash === block ? new Set(k).add(it.index) : new Set()));
          setSaid(checkAnnouncement(done));
          if (v.warning) setNote(v.warning);
        },
        (e: unknown) => {
          if (mounted.current) setNote(e instanceof Error ? e.message : 'Could not save the tick');
        },
      )
      .finally(() => {
        flying.current = false;
        if (mounted.current) setPending(null);
      });
  };

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    }
    // A dialog: Tab and Shift+Tab wrap inside it.
    if (e.key === 'Tab' && root.current) {
      const list = Array.from(root.current.querySelectorAll<HTMLElement>('button:not([disabled])')).filter((b) => b.tabIndex >= 0);
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === root.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || at === root.current)) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const title = task.title.trim() === '' ? 'Untitled task' : task.title;
  const done = view?.done ?? task.checklist?.done ?? 0;
  const total = view?.total ?? task.checklist?.total ?? 0;
  const saving = pending !== null || busy;

  const item = (it: ChecklistItem) => {
    const shown = pending?.index === it.index ? pending.done : it.done;
    return (
      <li key={it.index} className={`cl-it${shown ? ' done' : ''}`} data-index={it.index} style={it.depth > 0 ? { paddingLeft: it.depth * 24 } : undefined}>
        <button
          type="button"
          role="checkbox"
          aria-checked={shown}
          aria-disabled={saving || undefined}
          aria-busy={pending?.index === it.index || undefined}
          className="cl-box"
          onClick={() => tick(it)}
        >
          <i className="cl-ck" aria-hidden="true">
            {shown && <IconCheck size={18} stroke={3} />}
          </i>
          <span className="cl-tx">{it.text === '' ? '(blank item)' : it.text}</span>
        </button>
      </li>
    );
  };

  const toggleFold = (key: string) =>
    setOpen((cur) => {
      const next = new Set(cur ?? []);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const changed = note === CHECKLIST_CHANGED || note === CHECKLIST_UNCONFIRMED;
  return createPortal(
    <div
      ref={root}
      className={`cl-pop${grouped ? ' grouped' : ''}`}
      role="dialog"
      aria-label={`Checklist for ${title}`}
      tabIndex={-1}
      data-flipped={pos?.flipped ? '' : undefined}
      data-task={id}
      onKeyDown={keys}
      style={pos ? { left: pos.left, top: pos.top, width: CHECK_POP_W, maxHeight: pos.maxHeight } : { left: 0, top: 0, width: CHECK_POP_W, visibility: 'hidden' }}
    >
      <div className="cl-hd">
        <span className="cl-title">{title}</span>
        <span className="cl-sw" role="group" aria-label="Show">
          <button type="button" aria-pressed={!showAll} onClick={() => choose(false)}>
            Open
          </button>
          <button type="button" aria-pressed={showAll} onClick={() => choose(true)}>
            All
          </button>
        </span>
        <i className="cl-bar" aria-hidden="true">
          <i style={{ width: `${total > 0 ? Math.round((done / total) * 100) : 0}%` }} />
        </i>
        <span className="cl-n" aria-label={`${done} of ${total} done`}>
          {done}/{total}
        </span>
        <button type="button" className="cl-x" aria-label="Close checklist" onClick={() => onClose(true)}>
          <IconX size={22} stroke={2} aria-hidden="true" />
        </button>
      </div>
      <div className="cl-body">
        {error !== null ? (
          <div className="cl-msg" role="alert">
            <span>{error}</span>
            <button type="button" className="cl-link" onClick={load}>
              Try again
            </button>
          </div>
        ) : view === null ? (
          <div className="cl-msg">Reading the checklist</div>
        ) : (
          <>
            {folds.map((f) =>
              f.name === null ? (
                <ul key={f.key} className="cl-list">
                  {f.items.filter(shows).map(item)}
                </ul>
              ) : (
                <section key={f.key} className="cl-grp">
                  <button type="button" className="cl-gh" aria-expanded={openSet.has(f.key)} onClick={() => toggleFold(f.key)}>
                    {openSet.has(f.key) ? <IconChevronDown size={18} stroke={2} aria-hidden="true" /> : <IconChevronRight size={18} stroke={2} aria-hidden="true" />}
                    <span className="cl-gn">{f.name === '' ? 'Untitled group' : f.name}</span>
                    <span className="cl-gc" aria-label={`${f.done} of ${f.items.length} done`}>
                      {f.done}/{f.items.length}
                    </span>
                  </button>
                  {openSet.has(f.key) && <ul className="cl-list">{f.items.filter(shows).map(item)}</ul>}
                </section>
              ),
            )}
            {!showAll && hidden > 0 && (
              <div className="cl-hid">
                <IconCheck size={18} stroke={2} aria-hidden="true" />
                <span>{hidden} done, hidden</span>
                <button type="button" className="cl-link" onClick={() => choose(true)}>
                  Show
                </button>
              </div>
            )}
            {view.total > view.items.length && <div className="cl-more">The first {view.items.length} of {view.total} items; the rest are in the task.</div>}
          </>
        )}
      </div>
      {note !== null && (
        <div className="cl-note" role="alert">
          <span>{note}</span>
          {changed ? (
            <button type="button" className="cl-link" onClick={load}>
              Read again
            </button>
          ) : (
            <button type="button" className="cl-link" aria-label={`${note}. Clear`} onClick={() => setNote(null)}>
              OK
            </button>
          )}
        </div>
      )}
      <div className="cl-ft">
        {named.length > 1 && (
          <button type="button" className="cl-link quiet" onClick={() => setOpen(allOpen ? new Set() : new Set(named.map((f) => f.key)))}>
            {allOpen ? 'Shut all groups' : 'Open all groups'}
          </button>
        )}
        {saving && <span className="cl-saving">Saving</span>}
        <button type="button" className="cl-link cl-open" onClick={onOpenTask}>
          Open task
        </button>
      </div>
      <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true">
        {said}
      </span>
    </div>,
    stage ?? document.body,
  );
}
