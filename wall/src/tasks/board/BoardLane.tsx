import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { RowMark } from '../model';
import { useRemeasure } from '../../ui/useRemeasure';
import { BoardRow } from './BoardRow';
import { minutesText, type Lane } from './model';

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
  onToggle,
  onDone,
  onUndo,
}: {
  lane: Lane;
  now: number;
  marks: Record<string, RowMark>;
  pendingIds: ReadonlySet<string>;
  openId: string | null;
  onToggle: (id: string) => void;
  onDone: (id: string) => void;
  onUndo: (id: string) => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [hiddenRows, setHiddenRows] = useState(0);

  // The list window is always whole rows: its height is cut to the bottom of the last row that fully fits
  // below the top row, and the rows past it are the "plus N more" count.
  const [winH, setWinH] = useState<number | null>(null);
  const measure = useCallback(() => {
    const body = bodyRef.current;
    const list = listRef.current;
    if (!body || !list) return;
    const room = body.clientHeight;
    const rows = Array.from(list.children) as HTMLElement[];
    // The top of the window is a row top (scroll snaps there); take the first row whose top is at or below the scroll.
    const top = rows.find((li) => li.offsetTop >= list.scrollTop - 1)?.offsetTop ?? list.scrollTop;
    const remaining = list.scrollHeight - top;
    if (remaining <= room + 1) {
      setHiddenRows((n) => (n === 0 ? n : 0));
      setWinH((h) => (h === remaining ? h : remaining));
      return;
    }
    const view = room - MORE_ROW_PX;
    let end = top;
    let n = 0;
    for (const li of rows) {
      if (li.offsetTop < top - 1) continue;
      const bottom = li.offsetTop + li.offsetHeight;
      if (n === 0 && bottom - top <= view + 1) end = bottom;
      else n++;
    }
    // One row taller than the whole window cannot be whole; it shows from its top.
    const h = end === top ? view : end - top;
    setHiddenRows((prev) => (prev === n ? prev : n));
    setWinH((prev) => (prev === h ? prev : h));
  }, []);
  useLayoutEffect(measure, [measure, lane.tasks, openId, marks, pendingIds]);
  // With no list left there is nothing to measure, and the last count must not outlive it.
  useLayoutEffect(() => {
    if (lane.tasks.length === 0) setHiddenRows(0);
  }, [lane.tasks.length]);
  useRemeasure(bodyRef, measure);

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
                onToggle={() => onToggle(task.id)}
                onDone={() => onDone(task.id)}
                onUndo={() => onUndo(task.id)}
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
              if (!list) return;
              // Page to the first row that is not wholly in view, so the window starts on a row top.
              const edge = list.scrollTop + list.clientHeight;
              const next = (Array.from(list.children) as HTMLElement[]).find((li) => li.offsetTop + li.offsetHeight > edge + 1);
              if (next) list.scrollTop = next.offsetTop;
            }}
          >
            plus {hiddenRows} more
          </button>
        )}
      </div>
    </section>
  );
}
