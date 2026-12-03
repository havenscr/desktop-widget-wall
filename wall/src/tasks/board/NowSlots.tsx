import { IconCheck, IconClockExclamation, IconX } from '@tabler/icons-react';
import { estText, type RowMark, type TaskItem } from '../model';
import { UNDO_TIP, undoClick } from '../pendingTick';
import { TickWait } from '../TaskCard';
import { tip } from '../../ui/HoverTip';
import { dueChip } from './BoardRow';
import { NOW_MAX } from './nowSlots';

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
}: {
  n: number;
  task: TaskItem | null;
  now: number;
  mark: RowMark;
  pending: boolean;
  onDone: () => void;
  onUndo: () => void;
  onOut: () => void;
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
    <li className={`tb-slot${mark === 'done' ? ' done' : ''}${pending ? ' pending' : ''}`} data-slot={n} data-task={task.id}>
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
  return (
    <div className="tb-now">
      <div className="tb-now-hd" aria-hidden="true">
        <span className="tb-now-name">Now</span>
        <span className="tb-now-count">
          {filled} of {NOW_MAX} slots
        </span>
      </div>
      <ul className="tb-slots" aria-label={label}>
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
            />
          );
        })}
      </ul>
    </div>
  );
}
