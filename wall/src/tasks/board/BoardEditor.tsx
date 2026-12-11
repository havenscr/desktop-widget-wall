import { IconCheck, IconExternalLink } from '@tabler/icons-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { TaskEditor } from '../../meet/TaskEditor';
import type { KnownSets, TaskDraft } from '../../meet/taskDraft';
import { openTask, rowMarks, type TaskItem } from '../model';
import { DEFAULT_LIST_HINT, boardProblem, draftOf, editWrites, foldWrite, type EditWrite } from './boardEdit';
import { setTaskDue } from './dueTask';
import { setTaskList, setTaskTime, setTaskTitle } from './editTask';
import { setTaskEstimate } from './estimateTask';
import { moveTask } from './moveTask';
import { setTaskTags } from './tagsTask';

/** Sends one write; rejects with an Error whose message is the plain reason. */
function send(id: string, w: EditWrite): Promise<unknown> {
  switch (w.kind) {
    case 'title':
      return setTaskTitle(id, w.title);
    case 'move':
      return moveTask(id, w.lane);
    case 'due':
      return setTaskDue(id, w.choice);
    case 'time':
      return setTaskTime(id, w.due, w.time);
    case 'estimate':
      return setTaskEstimate(id, w.choice);
    case 'list':
      return setTaskList(id, w.list);
    case 'tags':
      return setTaskTags(id, w.keys);
  }
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The board's task editor (v2-c): the Meet task editor in a card centred over the dimmed board. Save writes only the fields that
 * changed, one command each, in order; the first that fails keeps the editor open with its reason, and the board is read again
 * either way. Each write that goes through is folded into the baseline, so a Save after a partial failure compares against what
 * the task app holds. Escape, Cancel, the X and a press on the veil outside the card close without saving. Focus stays inside
 * while it is open (the board behind is inert); closing hands it back. The card draws the Meet editor about 1.36 times its Meet size
 * (`.tb-ed-card` in tasks.css), so Meet's own editor is untouched. A task with subtasks widens the card (`tb-ed-wide`) and shows its
 * checklist as a column right of the fields; each tick is written at once through the board's subtask path, outside Save, and Cancel
 * does not undo it.
 */
export function BoardEditor({
  task,
  known,
  now,
  onClose,
  onSaved,
  subBusy,
  subError,
  onSubtask,
  held = false,
}: {
  task: TaskItem;
  known: KnownSets;
  now: Date;
  /** The editor closes: `saved` after a good Save (the board is then read again and focus goes to the saved task's card). */
  onClose: (saved?: boolean) => void;
  /** A save failed part way: read the board again. */
  onSaved: () => void;
  /** The ids of this task's subtasks whose tick is being written. */
  subBusy?: ReadonlySet<string>;
  /** Why this task's last subtask tick failed. */
  subError?: string;
  /** A subtask was ticked or cleared: written at once, outside Save. */
  onSubtask?: (subId: string, done: boolean) => void;
  /** A write from the row menu for this task is still running: Save reads "Saving" and sends nothing until it lands, so the
   * menu's write can never land after the editor's and undo it. */
  held?: boolean;
}) {
  const initial = useMemo<TaskDraft>(() => draftOf(task), [task.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // What the task app holds: the board's read, then each write that went through. The form keeps the owner's edits.
  const [base, setBase] = useState<TaskDraft>(initial);
  const problemOf = useMemo(() => boardProblem(base, known, now), [base, known, now]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => {
    // Set on mount too: StrictMode mounts, unmounts and mounts again in development.
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    card.current?.querySelector<HTMLInputElement>('.mtk-ed-name')?.focus();
  }, []);
  const stage = document.querySelector('.stage') as HTMLElement | null;

  const save = async (d: TaskDraft) => {
    if (held) return;
    const writes = editWrites(base, d);
    if (writes.length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    let landed = base;
    for (const w of writes) {
      try {
        await send(task.id, w);
        landed = foldWrite(landed, d, w);
        if (live.current) setBase(landed);
      } catch (e) {
        if (!live.current) return;
        setBusy(false);
        setError(`Could not save: ${e instanceof Error && e.message !== '' ? e.message : 'the task app refused it'}`);
        onSaved();
        return;
      }
    }
    if (!live.current) return;
    setBusy(false);
    onClose(true);
  };

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // A tag menu open inside the editor is not a separate layer; Escape closes the whole editor, as Cancel does.
      e.stopPropagation();
      e.preventDefault();
      if (!busy) onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = Array.from(card.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const foot = (
    <span className="tb-ed-foot">
      <button type="button" className="tb-ed-open" onClick={() => openTask(task.id)}>
        <IconExternalLink size={15} aria-hidden="true" />
        Open in AE Tasks
      </button>
    </span>
  );

  // A press that starts and ends on the veil itself is Cancel. A drag from the card to the veil, or from the veil into the card,
  // fires its click on the veil too, so both ends are checked.
  const downOnVeil = useRef(false);
  const upOnVeil = useRef(false);
  return createPortal(
    <div
      className="tb-ed-veil"
      onPointerDown={(e) => {
        downOnVeil.current = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        upOnVeil.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnVeil.current && upOnVeil.current && !busy) onClose();
        downOnVeil.current = false;
        upOnVeil.current = false;
      }}
    >
      <div ref={card} className={`tb-ed-card${(task.subtasks?.length ?? 0) > 0 ? ' tb-ed-wide' : ''}`} role="dialog" aria-modal="true" aria-label="Edit task" onKeyDown={keys}>
        <div className="mtk-card">
          <TaskEditor
            heading="Edit task"
            initial={initial}
            lists={known.lists}
            tags={known.tags}
            now={now}
            onSave={(d) => void save(d)}
            onCancel={() => !busy && onClose()}
            foot={foot}
            below={<EditorChecklist task={task} busy={subBusy} error={subError} onSubtask={onSubtask} />}
            error={error}
            busy={busy || held}
            problemOf={problemOf}
            estimateClears
            defaultList={initial.list === null}
            listHint={initial.list === null ? null : DEFAULT_LIST_HINT}
          />
        </div>
      </div>
    </div>,
    stage ?? document.body,
  );
}

/** The checklist right of the editor's fields: the board's round ticks, done ones struck through, as tall as the fields, scrolling inside. */
export function EditorChecklist({ task, busy, error, onSubtask }: { task: TaskItem; busy?: ReadonlySet<string>; error?: string; onSubtask?: (subId: string, done: boolean) => void }) {
  const subs = task.subtasks ?? [];
  if (subs.length === 0) return null;
  // The label uses the stored numbers (the closed row's), since the list can be shorter than the total.
  const m = rowMarks(task);
  const head = m.subTotal > 0 ? { done: m.subDone, total: m.subTotal } : { done: subs.filter((x) => x.done).length, total: subs.length };
  return (
    <section className="tb-ed-check" aria-label="Checklist">
      <div className="tb-ed-check-head">
        <span className="mtk-label">
          Checklist {head.done} of {head.total}
        </span>
        <span className="mtk-ed-hint tb-ed-check-hint">Each tick saves now; Cancel does not undo it</span>
      </div>
      <ul className="tb-subs tb-ed-subs" aria-label={`Subtasks, ${head.done} of ${head.total} done`}>
        {subs.map((sub) => {
          const on = busy?.has(sub.id) ?? false;
          const name = sub.title.trim() === '' ? 'Untitled subtask' : sub.title;
          return (
            <li key={sub.id}>
              <button
                type="button"
                role="checkbox"
                className={`tb-subrow${sub.done ? ' on' : ''}`}
                data-sub={sub.id}
                aria-checked={sub.done}
                aria-disabled={on ? true : undefined}
                onClick={on ? undefined : () => onSubtask?.(sub.id, !sub.done)}
              >
                <i className="ck" aria-hidden="true">
                  {sub.done && <IconCheck size={16} stroke={3} />}
                </i>
                <span className="tb-subtitle">{name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="tb-err tb-suberr" role="alert">
          Could not save the tick: {error}
        </p>
      )}
    </section>
  );
}
