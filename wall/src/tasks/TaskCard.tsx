import { IconCheck, IconClockExclamation } from '@tabler/icons-react';
import { useListEdge } from '../ui/useListEdge';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useRemeasure } from '../ui/useRemeasure';
import { useFocusStore } from '../focus/store';
import { dueLaterToday, dueLine, estText, estTipText, HOLD_SLOP_PX, LONG_PRESS_MS, openTask, overdueText, updatedText, visibleRows, type TaskItem } from './model';
import { tip } from '../ui/HoverTip';
import { LaterSwitch, useShowLater } from './showLater';
import { UNDO_TIP, undoClick, usePendingTicks } from './pendingTick';
import { TaskTags, tagsFocus } from './TaskTags';
import { ListPicker } from './ListPicker';
import { useTasks, type TasksQuery } from './useTasks';

/** Work's list: the tasks without the home tag that are due today or overdue (the next three when none is). */
const WORK_QUERY: TasksQuery = { notTag: 'home', due: 'today' };

/** Rows in view in the block, and a row's pitch: 40 px with its rule inside, as on Home (the block keeps its old height). */
export const WORK_ROWS = 5;
export const WORK_ROW_PX = 40;
/** A key step still counts as under way this long, so a held key keeps adding rows. */
const KEY_SCROLL_MS = 400;
/** Smooth key scrolling is for people who have not asked for reduced motion (and for browsers that can). */
const smoothScroll = (el: HTMLElement): boolean => typeof el.scrollTo === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/**
 * One task as the concept draws it (`.tk3`): a check circle, the title and the estimate.
 * A click on the title opens the task in the task app. Holding the row for half a second
 * starts a focus session named after the task instead (that press opens nothing); a
 * press cancelled or moved more than 12 px does neither. A tick first shows "Done" with
 * Undo and a thin five second bar; only then is the task completed.
 */
function TaskRow({
  task,
  now,
  mark,
  pending,
  canFocus,
  twoLine,
  onDone,
  onUndo,
}: {
  task: TaskItem;
  now: number;
  mark: 'done' | 'failed' | undefined;
  pending: boolean;
  canFocus: boolean;
  /** The title is two lines at most and fades out at the end of line two (the Tasks tab's column), not one line ending in dots. */
  twoLine?: boolean;
  onDone: () => void;
  onUndo: () => void;
}) {
  const [holding, setHolding] = useState(false);
  const titleRef = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  const measureTitle = () => {
    const el = titleRef.current;
    if (el) setClipped(!!twoLine && el.scrollHeight > el.clientHeight + 1);
  };
  useLayoutEffect(measureTitle);
  useRemeasure(titleRef, measureTitle);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const downAt = useRef<{ x: number; y: number } | null>(null);
  /** The press became a hold (focus started) or was cancelled by a move: its click opens nothing. */
  const swallow = useRef(false);
  /**
   * Swallow the click that ends this press, and only that one: the flag clears just after
   * the pointer is released anywhere (the click, if any, comes first), so a press released
   * off the row cannot swallow a later click.
   */
  const swallowThisPress = () => {
    swallow.current = true;
    window.addEventListener('pointerup', () => setTimeout(() => (swallow.current = false), 0), { once: true });
  };
  const stop = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    downAt.current = null;
    setHolding(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const focusable = canFocus && mark !== 'done';
  const startFocus = () => useFocusStore.getState().startLabeled(task.title);
  const est = estText(task.est);
  const due = dueLine(task, new Date(now));
  const late = overdueText(task, new Date(now));

  const ticked = mark === 'done' || pending;
  return (
    <li data-task={task.id} className={`tk3 task-row${twoLine ? ' tl' : ''}${mark === 'done' ? ' done' : ''}${pending ? ' pending' : ''}${holding ? ' holding' : ''}`}>
      <button
        type="button"
        className={`task-check${ticked ? ' on' : ''}`}
        aria-label={pending ? `Undo: ${task.title}` : `Mark done: ${task.title}`}
        disabled={ticked && !pending}
        onClick={pending ? undoClick(onUndo) : onDone}
        {...(pending ? tip(UNDO_TIP) : {})}
      >
        <i className="ck" aria-hidden="true">
          {ticked && <IconCheck size={20} stroke={3} />}
        </i>
      </button>
      {pending ? (
        <TickWait title={task.title} onUndo={onUndo} />
      ) : (
        <>
          <button
            type="button"
            className="tk-main"
            aria-label={focusable ? `Open ${task.title}; hold to focus on it` : `Open ${task.title}`}
            title={task.title}
            {...tagsFocus(task.tags)}
            onPointerDown={(e) => {
              swallow.current = false;
              if (!focusable) return;
              stop();
              downAt.current = { x: e.clientX, y: e.clientY };
              setHolding(true);
              timer.current = setTimeout(() => {
                timer.current = undefined;
                downAt.current = null;
                swallowThisPress();
                setHolding(false);
                startFocus();
              }, LONG_PRESS_MS);
            }}
            // On touch the pointer is captured and pointerleave does not fire while the finger
            // slides, so a move of more than 12 px from where it went down cancels the hold.
            onPointerMove={(e) => {
              const d = downAt.current;
              if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > HOLD_SLOP_PX) {
                swallowThisPress();
                stop();
              }
            }}
            onClick={() => {
              if (swallow.current) {
                swallow.current = false;
                return;
              }
              openTask(task.id);
            }}
            onPointerUp={stop}
            onPointerLeave={stop}
            onPointerCancel={stop}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              // Keyboards cannot hold: Enter starts focus straight away.
              if (e.key === 'Enter' && focusable) {
                e.preventDefault();
                startFocus();
              }
            }}
          >
            <span ref={titleRef} className={`n task-title${twoLine && clipped ? ' clip' : ''}`}>{task.title}</span>
            {mark !== 'failed' && <TaskTags tags={task.tags} />}
            {mark === 'failed' ? (
              <span className="xs task-err">Could not complete.</span>
            ) : (
              <>
                <span className="od-slot">
                  {late && (
                    <span className="od-mark" role="img" aria-label={late} {...tip(late)}>
                      <IconClockExclamation size={18} stroke={2} aria-hidden="true" />
                    </span>
                  )}
                </span>
                <span className="chip-col">{est && <span className="est" {...tip(estTipText(due))}>{est}</span>}</span>
              </>
            )}
          </button>
          {mark === 'failed' && (
            <button type="button" className="tick-act" onClick={onDone} title={`Try completing ${task.title} again`}>
              Retry
            </button>
          )}
        </>
      )}
    </li>
  );
}

/**
 * A ticked row inside its undo window: "Done." and the title struck through, an Undo
 * button, and a thin bar that runs down over the five seconds (still with reduced motion).
 */
export function TickWait({ title, onUndo }: { title: string; onUndo: () => void }) {
  return (
    <div className="tick-wait" role="status">
      <span className="n tick-text">
        <span className="tick-done">Done.</span> <s>{title}</s>
      </span>
      <button type="button" className="tick-act" onClick={onUndo} aria-label={`Undo: ${title}`} title={UNDO_TIP}>
        Undo
      </button>
      <i className="tick-bar" aria-hidden="true" />
    </div>
  );
}

/**
 * The block's list: three rows in view, the rest a scroll away (the wheel with the pointer
 * over it, a 6 px bar, arrow keys and Page Up and Down with a row focused). A soft fade marks
 * each edge while more rows wait beyond it. A refresh or a removed row never moves the rows in
 * view: the first row in view is found again by its id and put back where it was.
 */
function TaskList({ children, rows, twoLine }: { children: ReactNode; rows: number; twoLine?: boolean }) {
  const ref = useRef<HTMLUListElement | null>(null);
  // The Tasks tab's column list scrolls on the wall's shared bar with the shared foot fade, like a lane.
  const laneEdge = useListEdge([children, rows]);
  const [edge, setEdge] = useState({ top: false, bottom: false });
  const anchor = useRef<{ id: string; top: number } | null>(null);
  // Where the last key step is heading, so a held key adds to it instead of to a half-finished scroll.
  const heading = useRef<{ top: number; at: number } | null>(null);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = { top: el.scrollTop > 1, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 1 };
    setEdge((prev) => (prev.top === next.top && prev.bottom === next.bottom ? prev : next));
    anchor.current = null;
    if (el.scrollTop > 0) {
      for (const li of Array.from(el.children) as HTMLElement[]) {
        if (li.offsetTop + li.offsetHeight > el.scrollTop + 1 && li.dataset.task) {
          anchor.current = { id: li.dataset.task, top: li.offsetTop - el.scrollTop };
          break;
        }
      }
    }
  }, []);

  // After every change of rows: keep the first row in view where it was, then redraw the edges.
  useLayoutEffect(() => {
    const el = ref.current;
    const a = anchor.current;
    if (el && a) {
      const li = (Array.from(el.children) as HTMLElement[]).find((c) => c.dataset.task === a.id);
      if (li) {
        const drift = li.offsetTop - el.scrollTop - a.top;
        if (drift !== 0) {
          // A correction is instant: smooth scrolling is only for a person's own key steps.
          el.style.scrollBehavior = 'auto';
          el.scrollTop += drift;
          el.style.scrollBehavior = '';
          // Setting scrollTop ends a smooth key scroll that is still on its way: carry it on to the moved target.
          const h = heading.current;
          if (h && Date.now() - h.at < KEY_SCROLL_MS) {
            h.top = Math.min(Math.max(0, el.scrollHeight - el.clientHeight), Math.max(0, h.top + drift));
            if (smoothScroll(el)) el.scrollTo({ top: h.top, behavior: 'smooth' });
            else el.scrollTop = h.top;
          }
        }
      }
    }
    measure();
  }, [children, rows, measure]);

  const key = (e: KeyboardEvent<HTMLUListElement>) => {
    const el = ref.current;
    if (!el) return;
    const step = e.key === 'ArrowDown' ? WORK_ROW_PX : e.key === 'ArrowUp' ? -WORK_ROW_PX : e.key === 'PageDown' ? el.clientHeight : e.key === 'PageUp' ? -el.clientHeight : 0;
    if (!step) return;
    e.preventDefault();
    const h = heading.current;
    const base = h && Date.now() - h.at < KEY_SCROLL_MS ? h.top : el.scrollTop;
    const top = Math.min(Math.max(0, el.scrollHeight - el.clientHeight), Math.max(0, base + step));
    heading.current = { top, at: Date.now() };
    if (smoothScroll(el)) el.scrollTo({ top, behavior: 'smooth' });
    else el.scrollTop = top;
  };

  const more = rows > WORK_ROWS;
  const cls = twoLine
    ? `tasks-list sb-fade-top ${laneEdge.className}`
    : ['tasks-list', more ? 'scrolls' : '', edge.top ? 'fade-top' : '', edge.bottom ? 'fade-bottom' : ''].filter(Boolean).join(' ');
  const setLaneEl = laneEdge.ref;
  const attach = useCallback(
    (el: HTMLUListElement | null) => {
      ref.current = el;
      if (twoLine) setLaneEl(el);
    },
    [twoLine, setLaneEl],
  );
  const scrolled = () => {
    measure();
    if (twoLine) laneEdge.onScroll();
  };
  return (
    <ul ref={attach} className={cls} onScroll={scrolled} onKeyDown={key}>
      {children}
    </ul>
  );
}

/**
 * "Due today": every open task due today or overdue (without the home tag), overdue first, as
 * a small scrolling list with each task's tags. Timed tasks due later today are hidden until
 * the "Later today" switch is on (or their time arrives); a ticked row inside its undo window stays. When nothing is due the block reads "Next up"
 * and shows the next three tasks. Click the circle to finish one, the title to open it, hold
 * a row to focus on it.
 */
export function TaskCard({ query = WORK_QUERY, title, lists, twoLine }: { query?: TasksQuery; title?: string; lists?: { names: readonly string[]; onPick: (name: string) => void }; twoLine?: boolean } = {}) {
  const t = useTasks(query);
  const ticks = usePendingTicks(t.complete);
  const focusStatus = useFocusStore((s) => s.state.status);
  const canFocus = focusStatus === 'idle' || focusStatus === 'finished';
  const [showLater] = useShowLater();
  const allRows = visibleRows(t.tasks, t.hidden);
  const hasSwitch = !t.nextUp && t.lastOk !== null;
  const hideLater = hasSwitch && !showLater;
  const rows = hideLater ? allRows.filter((r) => ticks.pending.has(r.id) || !dueLaterToday(r, new Date(t.now))) : allRows;
  const stale = t.status === 'error' && t.lastOk !== null ? updatedText(t.lastOk, t.now) : null;
  const nextUp = t.nextUp && rows.length > 0;
  const overdue = nextUp ? 0 : rows.filter((r) => dueLine(r, new Date(t.now)) === 'overdue').length;
  const count = rows.length + (t.remaining ?? 0);
  const later = allRows.length - rows.length;
  const baseSide = stale ?? (nextUp ? 'Nothing due today' : rows.length > 0 ? (overdue > 0 ? `${count}, ${overdue} overdue` : `${count}`) : null);
  const side = later > 0 ? (baseSide ? `${baseSide} \u00b7 ${later} later` : `${later} later`) : baseSide;

  let body;
  if (t.status === 'unconfigured') {
    body = <div className="s">Not set up</div>;
  } else if (t.status === 'loading') {
    body = <div className="s">Loading tasks</div>;
  } else if (t.status === 'error' && t.lastOk === null) {
    body = <div className="s">Tasks unavailable</div>;
  } else if (rows.length === 0) {
    // No open task at all: the heading stays "Due today" (Next up is only ever the next tasks).
    body = <div className="s">{title ? (later > 0 ? `${later} later today` : 'Nothing open') : later > 0 ? `Nothing due yet. ${later} later today` : 'Nothing due today'}</div>;
  } else {
    body = (
      <TaskList rows={rows.length} twoLine={twoLine}>
        {rows.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            now={t.now}
            mark={t.marks[task.id]}
            pending={ticks.pending.has(task.id)}
            canFocus={canFocus}
            twoLine={twoLine}
            onDone={() => (t.marks[task.id] === 'failed' ? t.complete(task.id) : ticks.tick(task.id))}
            onUndo={() => ticks.undo(task.id)}
          />
        ))}
      </TaskList>
    );
  }

  return (
    <section className={`tasks${twoLine ? ' two-line' : ''}`} aria-label="Tasks">
      <div className="row sb tasks-hd">
        {title && lists ? <ListPicker current={title} names={lists.names} onPick={lists.onPick} /> : <span className="k">{title ?? (nextUp ? 'Next up' : 'Due today')}</span>}
        {(side || hasSwitch) && (
          <span className="tasks-hd-r">
            {side && <span className="xs">{side}</span>}
            {hasSwitch && <LaterSwitch />}
          </span>
        )}
      </div>
      <div className="tasks-body">{body}</div>
    </section>
  );
}
