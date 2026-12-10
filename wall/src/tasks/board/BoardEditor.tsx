import { IconChecklist, IconExternalLink } from '@tabler/icons-react';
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
 * while it is open (the board behind is inert); closing hands it back.
 */
export function BoardEditor({ task, known, now, onClose, onSaved }: { task: TaskItem; known: KnownSets; now: Date; onClose: () => void; onSaved: () => void }) {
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
  const m = rowMarks(task);
  const stage = document.querySelector('.stage') as HTMLElement | null;

  const save = async (d: TaskDraft) => {
    const writes = editWrites(base, d);
    if (writes.length === 0) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    let held = base;
    for (const w of writes) {
      try {
        await send(task.id, w);
        held = foldWrite(held, d, w);
        if (live.current) setBase(held);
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
    onSaved();
    onClose();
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
      {m.subTotal > 0 && (
        <>
          <IconChecklist size={16} aria-hidden="true" />
          <span>
            Checklist <b>{m.subDone} of {m.subTotal}</b> ·{' '}
          </span>
        </>
      )}
      <button type="button" className="tb-ed-open" onClick={() => openTask(task.id)}>
        <IconExternalLink size={15} aria-hidden="true" />
        Open in AE Tasks
      </button>
    </span>
  );

  // A press that starts and ends on the veil itself (not a drag out of the card) is Cancel.
  const downOnVeil = useRef(false);
  return createPortal(
    <div
      className="tb-ed-veil"
      onPointerDown={(e) => {
        downOnVeil.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnVeil.current && !busy) onClose();
        downOnVeil.current = false;
      }}
    >
      <div ref={card} className="tb-ed-card" role="dialog" aria-modal="true" aria-label="Edit task" onKeyDown={keys}>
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
            error={error}
            busy={busy}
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
