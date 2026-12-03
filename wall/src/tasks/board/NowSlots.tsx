import { IconCheck, IconClockExclamation, IconX } from '@tabler/icons-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent } from 'react';
import { estText, type RowMark, type TaskItem } from '../model';
import { UNDO_TIP, undoClick } from '../pendingTick';
import { TickWait } from '../TaskCard';
import { tip } from '../../ui/HoverTip';
import { dueChip } from './BoardRow';
import { useRemeasure } from '../../ui/useRemeasure';
import { NOW_MAX } from './nowSlots';
import { pageLane } from './pageLane';

/** Height of the "plus N more" row under the slots, and the gap above it (together they share the lane's room). */
export const SLOTS_MORE_PX = 40;
export const SLOTS_MORE_GAP = 6;

/** The words an empty slot shows. */
export const EMPTY_SLOT = 'Free slot: open a task and tap Now';

function Slot({
  n,
  task,
  now,
  mark,
  pending,
  onDone,
  onUndo,
  onOut,
  focusTrack,
}: {
  n: number;
  task: TaskItem | null;
  now: number;
  mark: RowMark;
  pending: boolean;
  onDone: () => void;
  onUndo: () => void;
  onOut: () => void;
  focusTrack?: { onFocus: () => void; onBlur: (e: FocusEvent) => void };
}) {
  if (task === null) {
    return (
      <li className="tb-slot empty" data-slot={n}>
        <b className="tb-slot-n" aria-hidden="true">
          {n}
        </b>
        <span className="tb-slot-free">{EMPTY_SLOT}</span>
      </li>
    );
  }
  const title = task.title.trim() === '' ? 'Untitled task' : task.title;
  const at = new Date(now);
  const chip = dueChip(task, at);
  const est = estText(task.est);
  const ticked = mark === 'done' || pending;
  return (
    <li className={`tb-slot${mark === 'done' ? ' done' : ''}${pending ? ' pending' : ''}`} data-slot={n} data-task={task.id} onFocus={focusTrack?.onFocus} onBlur={focusTrack?.onBlur}>
      <button
        type="button"
        className={`tb-check${ticked ? ' on' : ''}`}
        aria-label={pending ? `Undo: ${title}` : `Mark done: ${title}`}
        disabled={ticked && !pending}
        onClick={pending ? undoClick(onUndo) : onDone}
        {...(pending ? tip(UNDO_TIP) : {})}
      >
        <i className="ck" aria-hidden="true">
          {ticked && <IconCheck size={18} stroke={3} />}
        </i>
      </button>
      {pending ? (
        <TickWait title={title} onUndo={onUndo} />
      ) : (
        <>
          <p className="tb-slot-text">
            <span className="tb-slot-title">{title}</span>
            {mark === 'failed' ? (
              <> <span className="tb-err">Could not complete.</span></>
            ) : (
              <>
                {chip && (
                  <>
                    {' '}
                    <span className={`tb-due${chip === 'Overdue' ? ' late' : ''}`}>
                      {chip === 'Overdue' && <IconClockExclamation size={16} stroke={2} aria-hidden="true" />}
                      {chip}
                    </span>
                  </>
                )}
                {est && (
                  <>
                    {' '}
                    <span className="est tb-est">{est}</span>
                  </>
                )}
              </>
            )}
          </p>
          <button type="button" className="tb-slot-out" aria-label={`Take out of Now: ${title}`} onClick={onOut}>
            <IconX size={20} stroke={2} aria-hidden="true" />
          </button>
        </>
      )}
    </li>
  );
}

/**
 * The Now lane (vote 3C): three slots in the clock wing, under the clock. A filled slot shows the whole
 * task title (it wraps), its due chip and estimate, a tick for done (the usual undo window) and a way
 * out. An empty slot says how to fill it. Three slots, no fourth.
 */
export function NowSlots({
  tasks,
  now,
  marks,
  pendingIds,
  onDone,
  onUndo,
  onOut,
}: {
  /** The tasks in the slots, in slot order (at most three). */
  tasks: readonly TaskItem[];
  now: number;
  marks: Record<string, RowMark>;
  pendingIds: ReadonlySet<string>;
  onDone: (id: string) => void;
  onUndo: (id: string) => void;
  onOut: (id: string) => void;
}) {
  const filled = Math.min(tasks.length, NOW_MAX);
  const label = `Now, ${filled} of ${NOW_MAX}`;
  const bodyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const [hiddenSlots, setHiddenSlots] = useState(0);
  const [winH, setWinH] = useState<number | null>(null);
  const nextTopRef = useRef<number | null>(null);

  // Whole slots only: the window is cut to the bottom of the last slot that fits, and the slots past it
  // are the "plus N more" count. A slot taller than the room shows from its top and scrolls inside.
  const measure = useCallback(() => {
    const body = bodyRef.current;
    const list = listRef.current;
    if (!body || !list) return;
    const rows = (Array.from(list.children) as HTMLElement[]).map((li) => ({ top: li.offsetTop, height: li.offsetHeight }));
    const page = pageLane(rows, list.scrollTop, list.scrollHeight, body.clientHeight, SLOTS_MORE_PX + SLOTS_MORE_GAP);
    setHiddenSlots((n) => (n === page.hidden ? n : page.hidden));
    setWinH((h) => (h === page.winH ? h : page.winH));
    nextTopRef.current = page.nextTop;
  }, []);
  useLayoutEffect(measure, [measure, tasks, marks, pendingIds]);
  useRemeasure(bodyRef, measure);
  // A scroll that ends after the snap has settled is measured again, so the window and the count never go stale (the measure above
  // also ran on every parent render before the Now ids were memoised).
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.addEventListener('scrollend', measure);
    return () => list.removeEventListener('scrollend', measure);
  }, [measure, tasks.length]);

  // Taking a task out, or finishing one, unmounts the control that had focus: focus moves to the next
  // slot's control (or the one before when it was last), and to the Now heading when no slot is left.
  const held = useRef<{ id: string; index: number } | null>(null);
  const prevIds = useRef<string[]>([]);
  useLayoutEffect(() => {
    const ids = tasks.map((t) => t.id);
    const was = held.current;
    const active = document.activeElement;
    if (was && !ids.includes(was.id) && prevIds.current.includes(was.id) && (active === null || active === document.body)) {
      const list = listRef.current;
      const rows = list ? Array.from(list.querySelectorAll<HTMLElement>('.tb-slot[data-task]')) : [];
      const target = rows[Math.min(was.index, rows.length - 1)]?.querySelector<HTMLElement>('.tb-slot-out');
      held.current = null;
      // Focusing a slot control records it as the held one (its onFocus), so clear the old record first.
      (target ?? headRef.current)?.focus();
    }
    prevIds.current = ids;
  }, [tasks]);
  const track = (id: string, index: number) => ({
    onFocus: () => {
      held.current = { id, index };
    },
    onBlur: (e: FocusEvent) => {
      // A blur that comes from the control being removed leaves the record for the effect above.
      if ((e.target as HTMLElement).isConnected && held.current?.id === id) held.current = null;
    },
  });

  return (
    <div className="tb-now">
      <div className="tb-now-hd">
        <h2 className="tb-now-name" ref={headRef} tabIndex={-1}>
          Now
        </h2>
        <span className="tb-now-count" aria-hidden="true">
          {filled} of {NOW_MAX} slots
        </span>
      </div>
      <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true">
        {label}
      </span>
      <div className="tb-slots-body" ref={bodyRef}>
        <ul
          className="tb-slots"
          aria-label={label}
          ref={listRef}
          onScroll={measure}
          style={winH === null ? undefined : { flex: 'none', height: winH }}
        >
          {Array.from({ length: NOW_MAX }, (_, i) => {
            const task = tasks[i] ?? null;
            return (
              <Slot
                key={task ? task.id : `free${i}`}
                n={i + 1}
                task={task}
                now={now}
                mark={task ? marks[task.id] : undefined}
                pending={task ? pendingIds.has(task.id) : false}
                onDone={() => task && onDone(task.id)}
                onUndo={() => task && onUndo(task.id)}
                onOut={() => task && onOut(task.id)}
                focusTrack={task ? track(task.id, i) : undefined}
              />
            );
          })}
        </ul>
        {hiddenSlots > 0 && (
          <button
            type="button"
            className="tb-more-row tb-slots-more"
            onClick={() => {
              const list = listRef.current;
              if (list && nextTopRef.current !== null) list.scrollTop = nextTopRef.current;
              requestAnimationFrame(measure);
            }}
          >
            plus {hiddenSlots} more
          </button>
        )}
      </div>
    </div>
  );
}
