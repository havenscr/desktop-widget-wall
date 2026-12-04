import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RowMark, TaskTag } from '../model';
import { useListEdge } from '../../ui/useListEdge';
import { BoardRow } from './BoardRow';
import type { DueChoice } from './dueTask';
import type { EstimateChoice } from './estimateTask';
import { minutesText, type Lane, type LaneId } from './model';

/**
 * One quadrant lane: a header with the count and the time total, then the rows. A lane that holds more
 * than fits scrolls (the wall's shared bar) and fades along its foot, as the wall's other lists do, while
 * more rows wait below; a lane that fits, or is scrolled to its end, has no fade.
 */
/** The foot fade's height (the shared lane fade), where the last line of a row would read faint. */
const FOOT_FADE_PX = 64;

/** The ids of one task's subtasks that are being written, from the board's `task/sub` keys. */
function subBusyOf(keys: ReadonlySet<string>, taskId: string): ReadonlySet<string> | undefined {
  if (keys.size === 0) return undefined;
  const prefix = `${taskId}/`;
  const ids = [...keys].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  return ids.length === 0 ? undefined : new Set(ids);
}

export function BoardLane({
  lane,
  now,
  marks,
  pendingIds,
  openId,
  onToggle,
  onDone,
  onUndo,
  moving,
  moveErrors,
  onMove,
  dueBusy,
  dueErrors,
  onDue,
  estBusy,
  estErrors,
  onEstimate,
  tagBusy,
  tagErrors,
  onTags,
  subBusy,
  subErrors,
  onSubtask,
}: {
  lane: Lane;
  now: number;
  marks: Record<string, RowMark>;
  pendingIds: ReadonlySet<string>;
  openId: string | null;
  onToggle: (id: string) => void;
  onDone: (id: string) => void;
  onUndo: (id: string) => void;
  moving: ReadonlySet<string>;
  moveErrors: Record<string, string>;
  onMove: (id: string, lane: LaneId) => void;
  dueBusy: ReadonlySet<string>;
  dueErrors: Record<string, string>;
  onDue: (id: string, choice: DueChoice) => void;
  estBusy: ReadonlySet<string>;
  estErrors: Record<string, string>;
  onEstimate: (id: string, choice: EstimateChoice) => void;
  tagBusy: ReadonlySet<string>;
  tagErrors: Record<string, string>;
  onTags: (id: string, next: TaskTag[], pick: TaskTag, added: boolean) => void;
  /** Subtasks (`task/sub`) being written. */
  subBusy: ReadonlySet<string>;
  subErrors: Record<string, string>;
  onSubtask: (taskId: string, subId: string, done: boolean) => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const edge = useListEdge([lane.tasks, openId, marks, pendingIds, moving, moveErrors, dueBusy, dueErrors, estBusy, estErrors, tagBusy, tagErrors, subBusy, subErrors]);
  const edgeRef = edge.ref;
  const edgeCheck = edge.onScroll;
  const setList = useCallback(
    (el: HTMLUListElement | null) => {
      listRef.current = el;
      edgeRef(el);
    },
    [edgeRef],
  );

  // The open row is shown whole in the lane, whenever it opens, changes lane or changes place (a move lands it low in the list; the re-read
  // can sort it elsewhere): the list scrolls to its top. A lane the reader has scrolled on from an unchanged open row is left alone.
  const openIdx = openId === null ? -1 : lane.tasks.findIndex((t) => t.id === openId);
  const openKey = openIdx < 0 ? '' : `${openId}:${openIdx}:${lane.tasks.length}`;
  const wantOpen = useRef('');
  // The open row can grow while it stays open at the same place (an error line under it, the mid-write state, the date grid): each change of its
  // height arms the in-view check again, so its buttons are never left below the lane's foot. A reader's scrolling does not change its height.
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
    wantOpen.current = '';
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(':scope > [data-open]');
    if (!list || !row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    const st = list.scrollTop;
    // A row taller than the lane is in place when the lane starts inside it; any other row must be wholly in the lane.
    // With more rows below, the foot fade covers the last FOOT_FADE_PX of the lane, so the row must end above it.
    const room = list.clientHeight - (bottom < list.scrollHeight - 1 ? FOOT_FADE_PX : 0);
    const inView = row.offsetHeight > room + 1 ? st >= top - 1 && st < bottom : top >= st - 1 && bottom <= st + room + 1;
    if (!inView) {
      list.scrollTop = top;
      // The scroll event comes a frame later: the foot fade is told now, so it never lags the move.
      edgeCheck();
    }
  }, [openKey, openH]); // eslint-disable-line react-hooks/exhaustive-deps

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
          <ul className={`tb-list ${edge.className}`} ref={setList} onScroll={edge.onScroll}>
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
                moving={moving.has(task.id)}
                moveError={moveErrors[task.id]}
                onMove={(to) => onMove(task.id, to)}
                dueBusy={dueBusy.has(task.id)}
                dueError={dueErrors[task.id]}
                onDue={(choice) => onDue(task.id, choice)}
                estBusy={estBusy.has(task.id)}
                estError={estErrors[task.id]}
                onEstimate={(choice) => onEstimate(task.id, choice)}
                tagBusy={tagBusy.has(task.id)}
                tagError={tagErrors[task.id]}
                onTags={(next, pick, added) => onTags(task.id, next, pick, added)}
                subBusy={subBusyOf(subBusy, task.id)}
                subError={subErrors[task.id]}
                onSubtask={(subId, done) => onSubtask(task.id, subId, done)}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
