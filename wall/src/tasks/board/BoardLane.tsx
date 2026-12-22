import { useCallback, useState, type CSSProperties } from 'react';
import type { RowMark } from '../model';
import { useListEdge } from '../../ui/useListEdge';
import { BoardRow } from './BoardRow';
import type { MenuOpenAt } from './useRowMenu';
import { minutesText, type Lane } from './model';
import { useLaneGrow, type LaneGrow } from './useLaneGrow';

/** A lane on its own (no board around it) never grows. */
const STILL: LaneGrow = { grown: null, setGrown: () => {}, pointed: null, setPointed: () => {}, held: null, covered: true };

/**
 * One quadrant lane: a header with the count and the time total, then the rows. A lane that holds more
 * than fits scrolls (the wall's shared bar) and fades along its foot, as the wall's other lists do, while
 * more rows wait below; a lane that fits, or is scrolled to its end, has no fade. Pointed at, a lane that
 * holds more than fits grows down over the horizon (useLaneGrow).
 */
export function BoardLane({
  lane,
  now,
  marks,
  pendingIds,
  onOpen,
  onDone,
  onUndo,
  onMenu,
  onChecklist,
  checklistId = null,
  saving,
  grow = STILL,
}: {
  lane: Lane;
  now: number;
  marks: Record<string, RowMark>;
  pendingIds: ReadonlySet<string>;
  /** A card was tapped: open the editor over the board for it. */
  onOpen: (id: string) => void;
  onDone: (id: string) => void;
  onUndo: (id: string) => void;
  /** A card asked for its row menu. */
  onMenu?: (id: string, at: MenuOpenAt, row: HTMLElement, done: () => void) => void;
  /** A card's checklist pill was tapped. */
  onChecklist?: (id: string, pill: HTMLElement) => void;
  /** The task whose checklist pop-out is open. */
  checklistId?: string | null;
  /** True for a task with a menu write running (its row shows a saving cue). */
  saving?: (id: string) => boolean;
  /** Which lane is grown, and what holds it. */
  grow?: LaneGrow;
}) {
  const edge = useListEdge([lane.tasks, marks, pendingIds]);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [list, setList] = useState<HTMLElement | null>(null);
  const { growPx, handlers, onScroll } = useLaneGrow(lane.id, el, list, [lane.tasks, marks, pendingIds], grow);
  const { ref: edgeRef } = edge;
  const listRef = useCallback((ul: HTMLElement | null) => (setList(ul), edgeRef(ul)), [edgeRef]);

  return (
    // tabIndex -1: focus lands on the lane after a save when the saved task left the board.
    <section className={`tb-lane${growPx > 0 ? ' grown' : ''}`} style={growPx > 0 ? ({ '--grow': `${growPx}px` } as CSSProperties) : undefined} data-lane={lane.id} aria-label={lane.title} tabIndex={-1} ref={setEl} {...handlers}>
      <header className="tb-hd">
        <span className="tb-name">{lane.title}</span>
        <span className="tb-tot">
          <b>{lane.tasks.length}</b> <span className="tb-time">{minutesText(lane.minutes)}</span>
        </span>
      </header>
      <div className="tb-body">
        {lane.tasks.length === 0 ? (
          <p className="tb-empty">Nothing here</p>
        ) : (
          <ul className={`tb-list ${edge.className}`} ref={listRef} onScroll={() => (onScroll(), edge.onScroll())}>
            {lane.tasks.map((task) => (
              <BoardRow
                key={task.id}
                task={task}
                now={now}
                mark={marks[task.id]}
                pending={pendingIds.has(task.id)}
                saving={saving?.(task.id) ?? false}
                onOpen={() => onOpen(task.id)}
                onDone={() => onDone(task.id)}
                onUndo={() => onUndo(task.id)}
                onMenu={onMenu ? (at, row, done) => onMenu(task.id, at, row, done) : undefined}
                onChecklist={onChecklist ? (pill) => onChecklist(task.id, pill) : undefined}
                checklistOpen={checklistId === task.id}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
