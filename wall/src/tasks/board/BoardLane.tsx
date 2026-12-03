import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RowMark } from '../model';
import { useRemeasure } from '../../ui/useRemeasure';
import { BoardRow } from './BoardRow';
import { pageLane } from './pageLane';
import type { DueChoice } from './dueTask';
import type { EstimateChoice } from './estimateTask';
import { minutesText, type Lane, type LaneId } from './model';

/** Height of the "plus N more" row, which shares the lane's room with the list. */
export const MORE_ROW_PX = 40;

/**
 * One quadrant lane: a header with the count and the time total, then the rows. When the rows do
 * not fit, a "plus N more" row takes the foot of the lane and scrolls the list a page; N counts the
 * rows not wholly in view, so it falls as the list scrolls.
 */
export function BoardLane({
  lane,
  now,
  marks,
  pendingIds,
  openId,
  nowIds,
  nowFull,
  onToggle,
  onDone,
  onUndo,
  onNow,
  onNowOut,
  moving,
  moveErrors,
  onMove,
  dueBusy,
  dueErrors,
  onDue,
  estBusy,
  estErrors,
  onEstimate,
}: {
  lane: Lane;
  now: number;
  marks: Record<string, RowMark>;
  pendingIds: ReadonlySet<string>;
  openId: string | null;
  /** Ids in the Now slots. */
  nowIds: ReadonlySet<string>;
  nowFull: boolean;
  onToggle: (id: string) => void;
  onDone: (id: string) => void;
  onUndo: (id: string) => void;
  onNow: (id: string) => void;
  onNowOut: (id: string) => void;
  moving: ReadonlySet<string>;
  moveErrors: Record<string, string>;
  onMove: (id: string, lane: LaneId) => void;
  dueBusy: ReadonlySet<string>;
  dueErrors: Record<string, string>;
  onDue: (id: string, choice: DueChoice) => void;
  estBusy: ReadonlySet<string>;
  estErrors: Record<string, string>;
  onEstimate: (id: string, choice: EstimateChoice) => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [hiddenRows, setHiddenRows] = useState(0);
  const nextTopRef = useRef<number | null>(null);

  // The list window is always whole rows: its height is cut to the bottom of the last row that fully fits
  // below the top row, and the rows past it are the "plus N more" count.
  const [winH, setWinH] = useState<number | null>(null);
  // The window height the last measure asked for. A measure sets state that lands only on the next render, so the open-row check below compares
  // against this, not the state it closes over: in the commit that cuts the window, that state still holds the old, uncut height.
  const wantWinH = useRef<number | null>(null);
  const measure = useCallback(() => {
    const body = bodyRef.current;
    const list = listRef.current;
    if (!body || !list) return;
    const rows = (Array.from(list.children) as HTMLElement[]).map((li) => ({ top: li.offsetTop, height: li.offsetHeight }));
    const page = pageLane(rows, list.scrollTop, list.scrollHeight, body.clientHeight, MORE_ROW_PX);
    // An open row at the top of the window that fits the lane's whole room but not the room left by the "plus N more" row (its error line, the
    // mid-write state) is the whole window: shown whole, buttons included, and the "more" row waits until it closes.
    const open = list.querySelector<HTMLElement>(':scope > [data-open]');
    if (open && Math.abs(open.offsetTop - list.scrollTop) <= 1 && open.offsetHeight > page.winH + 1 && open.offsetHeight <= body.clientHeight + 1) {
      page.winH = open.offsetHeight;
      page.hidden = 0;
      page.nextTop = null;
    }
    setHiddenRows((n) => (n === page.hidden ? n : page.hidden));
    wantWinH.current = page.winH;
    setWinH((h) => (h === page.winH ? h : page.winH));
    nextTopRef.current = page.nextTop;
  }, []);
  useLayoutEffect(measure, [measure, lane.tasks, openId, marks, pendingIds, nowIds, nowFull, moving, moveErrors, dueBusy, dueErrors, estBusy, estErrors]);
  // The open row is shown whole in the lane's window, whenever it opens, changes lane or changes place (a move lands it low in the list; the re-read
  // can sort it elsewhere). The window is cut by the measure above, so this runs again once that has settled, until the row is in view; a lane the
  // reader has paged on from an unchanged open row is left alone.
  const openIdx = openId === null ? -1 : lane.tasks.findIndex((t) => t.id === openId);
  const openKey = openIdx < 0 ? '' : `${openId}:${openIdx}:${lane.tasks.length}`;
  const wantOpen = useRef('');
  // The open row can grow while it stays open at the same place (an error line under it, the mid-write state, the date grid): each change of its
  // height arms the in-view check again, so its buttons are never left below the window. A reader's paging does not change its height.
  const [openH, setOpenH] = useState(0);
  useLayoutEffect(() => {
    wantOpen.current = openKey;
  }, [openKey, openH]);
  useEffect(() => {
    const row = openKey === '' ? null : listRef.current?.querySelector<HTMLElement>(':scope > [data-open]');
    if (!row || typeof ResizeObserver === 'undefined') return;
    let last = row.offsetHeight;
    const ro = new ResizeObserver(() => {
      if (Math.abs(row.offsetHeight - last) < 1) return;
      last = row.offsetHeight;
      setOpenH(last);
    });
    ro.observe(row);
    return () => ro.disconnect();
  }, [openKey]);
  useLayoutEffect(() => {
    if (wantOpen.current === '') return;
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(':scope > [data-open]');
    if (!list || !row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    const st = list.scrollTop;
    // A row taller than the window is in place when the window starts inside it; any other row must be wholly in the window.
    // A row taller than the lane's whole room cannot be whole; its window starts inside it. Any other row is wholly in the window.
    const inView = row.offsetHeight > (bodyRef.current?.clientHeight ?? list.clientHeight) + 1 ? st >= top - 1 && st < bottom : top >= st - 1 && bottom <= st + list.clientHeight + 1;
    const cut = wantWinH.current;
    if (inView && cut !== null && Math.abs(list.clientHeight - cut) <= 1) {
      wantOpen.current = '';
      return;
    }
    if (!inView) {
      list.scrollTop = top;
      measure();
    }
  }, [openKey, openH, winH, hiddenRows, measure]);
  // With no list left there is nothing to measure, and the last count must not outlive it.
  useLayoutEffect(() => {
    if (lane.tasks.length === 0) setHiddenRows(0);
  }, [lane.tasks.length]);
  useRemeasure(bodyRef, measure);
  // A scroll that ends after the snap has settled is measured again, so the window and the count never go stale (the measure above
  // also ran on every parent render before the Now ids were memoised).
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.addEventListener('scrollend', measure);
    return () => list.removeEventListener('scrollend', measure);
  }, [measure, lane.tasks.length === 0]);

  return (
    <section className="tb-lane" data-lane={lane.id} aria-label={lane.title}>
      <header className="tb-hd">
        <span className="tb-name">{lane.title}</span>
        <span className="tb-tot">
          <b>{lane.tasks.length}</b> <span className="tb-time">{minutesText(lane.minutes)}</span>
        </span>
      </header>
      <div className="tb-body" ref={bodyRef}>
        {lane.tasks.length === 0 ? (
          <p className="tb-empty">Nothing here</p>
        ) : (
          <ul className="tb-list" ref={listRef} onScroll={measure} style={winH === null ? undefined : { flex: 'none', height: winH }}>
            {lane.tasks.map((task) => (
              <BoardRow
                key={task.id}
                task={task}
                now={now}
                mark={marks[task.id]}
                pending={pendingIds.has(task.id)}
                open={openId === task.id}
                inNow={nowIds.has(task.id)}
                nowFull={nowFull}
                onToggle={() => onToggle(task.id)}
                onDone={() => onDone(task.id)}
                onUndo={() => onUndo(task.id)}
                onNow={() => onNow(task.id)}
                onNowOut={() => onNowOut(task.id)}
                moving={moving.has(task.id)}
                moveError={moveErrors[task.id]}
                onMove={(to) => onMove(task.id, to)}
                dueBusy={dueBusy.has(task.id)}
                dueError={dueErrors[task.id]}
                onDue={(choice) => onDue(task.id, choice)}
                estBusy={estBusy.has(task.id)}
                estError={estErrors[task.id]}
                onEstimate={(choice) => onEstimate(task.id, choice)}
              />
            ))}
          </ul>
        )}
        {hiddenRows > 0 && lane.tasks.length > 0 && (
          <button
            type="button"
            className="tb-more-row"
            onClick={() => {
              const list = listRef.current;
              if (list && nextTopRef.current !== null) list.scrollTop = nextTopRef.current;
              requestAnimationFrame(measure);
            }}
          >
            plus {hiddenRows} more
          </button>
        )}
      </div>
    </section>
  );
}
