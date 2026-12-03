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

  const measure = useCallback(() => {
    const body = bodyRef.current;
    const list = listRef.current;
    if (!body || !list) return;
    const room = body.clientHeight;
    const view = list.scrollHeight > room + 1 ? room - MORE_ROW_PX : room;
    if (list.scrollHeight <= room + 1) {
      setHiddenRows((n) => (n === 0 ? n : 0));
      return;
    }
    let n = 0;
    for (const li of Array.from(list.children) as HTMLElement[]) {
      if (li.offsetTop + li.offsetHeight > list.scrollTop + view + 1) n++;
    }
    setHiddenRows((prev) => (prev === n ? prev : n));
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
          <ul className="tb-list" ref={listRef} onScroll={measure}>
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
              if (list) list.scrollBy({ top: Math.max(MORE_ROW_PX, list.clientHeight - MORE_ROW_PX), behavior: 'smooth' });
            }}
          >
            plus {hiddenRows} more
          </button>
        )}
      </div>
    </section>
  );
}
