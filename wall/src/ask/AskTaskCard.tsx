import { IconCheck, IconPencil } from '@tabler/icons-react';
import { useState, useSyncExternalStore } from 'react';
import { addFromClick, isLocked, LOCKED_NOTE, locksVersion, missedLine, subscribeLocks, type AddResult, type AddStep } from '../meet/addFlow';
import type { AskProposedTask } from '../bridge/ask';
import { TaskEditor } from '../meet/TaskEditor';
import { useTaskEdit } from '../meet/taskEditStore';
import { useKnownSets } from '../meet/useKnownSets';
import { dueLabel, draftFacts, proposalDraft, timeLabel, type KnownSets, type TaskDraft } from '../meet/taskDraft';

export const ASK_TASK_HEAD = 'Here is the task. Add it?';

/**
 * The draft for a structured Ask answer's `task`, which `taskOf` (ask/model.ts) has already checked against the closed
 * sets. This adds the checks only the wall can make (the list and tags it knows, a date from today on), or gives null:
 * then the card does not show and the plain answer stands.
 */
export function askTaskDraft(task: AskProposedTask | null, known: KnownSets, now: Date): TaskDraft | null {
  if (!task) return null;
  return proposalDraft(task, known, now);
}

/** The lock id of a proposal: one per answer, so pressing Add twice on the same card makes one task. */
export function askTaskId(answerId: string): string {
  return `ask:${answerId.replace(/[^A-Za-z0-9:_-]/g, '').slice(0, 56) || 'answer'}`;
}

export interface AskTaskCardProps {
  /** The answer this card belongs to (its lock id comes from it). */
  answerId: string;
  draft: TaskDraft;
  known: KnownSets;
  /** "Today's call with ... · the work thread": what it links to, plain text. */
  linked?: string | null;
  now?: Date;
  /** Change: opens editor A in the brief card with this draft; its Save comes back as a new `draft`. */
  onChange: (draft: TaskDraft) => void;
  onNotNow: () => void;
  onAdded?: (r: AddResult) => void;
}

/** "Here is the task. Add it?": Task, List (list, quadrant, estimate), Due, Linked; Add task, Change, Not now. */
export function AskTaskCard({ answerId, draft, known, linked, now = new Date(), onChange, onNotNow, onAdded }: AskTaskCardProps) {
  const lockId = askTaskId(answerId);
  useSyncExternalStore(subscribeLocks, locksVersion);
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; line: string } | { kind: 'failed'; line: string }>({ kind: 'idle' });
  const locked = isLocked(lockId);
  const due = draft.due ? `${dueLabel(draft.due, now)}${draft.time && !draft.allDay ? `, ${timeLabel(draft.time)}` : ''}` : 'No date';
  return (
    <div className="mtk-ask">
      <div className="mtk-ask-head">{ASK_TASK_HEAD}</div>
      <dl className="mtk-ask-card">
        <dt>Task</dt>
        <dd className="mtk-ask-title">{draft.title}</dd>
        <dt>List</dt>
        <dd>{draftFacts(draft)}</dd>
        <dt>Due</dt>
        <dd>{due}</dd>
        {linked && (
          <>
            <dt>Linked</dt>
            <dd>{linked}</dd>
          </>
        )}
      </dl>
      <div className="mtk-ask-acts">
        <button
          type="button"
          className="mtk-btn mtk-btn-add"
          disabled={locked || state.kind === 'busy' || state.kind === 'done'}
          onClick={(e) => {
            setState({ kind: 'busy' });
            addFromClick({ type: e.type }, lockId, draft, known, now).then(
              (r) => {
                if (!r) return setState({ kind: 'failed', line: LOCKED_NOTE });
                setState({ kind: 'done', line: missedLine(r.missed) ?? 'Added to the task app' });
                onAdded?.(r);
              },
              (err: unknown) => setState({ kind: 'failed', line: err instanceof Error ? err.message : 'Could not add the task' }),
            );
          }}
        >
          <IconCheck size={16} aria-hidden="true" /> {state.kind === 'busy' ? 'Adding' : state.kind === 'done' ? 'Added' : 'Add task'}
        </button>
        <button type="button" className="mtk-btn" disabled={locked || state.kind === 'busy' || state.kind === 'done'} onClick={() => onChange(draft)}>
          <IconPencil size={14} aria-hidden="true" /> Change
        </button>
        <button type="button" className="mtk-btn" disabled={state.kind === 'busy'} onClick={onNotNow}>
          Not now
        </button>
      </div>
      {(state.kind === 'done' || state.kind === 'failed') && (
        <div className="mtk-hint" role="status">
          {state.line}
        </div>
      )}
    </div>
  );
}

/**
 * The task card under a structured answer, wired: it takes only the answer's `task` (already checked by `taskOf`), checks
 * it against the wall's lists and tags, and shows nothing when that fails. Change opens editor A here, in place of the
 * card; its Save comes back as the card's draft. Not now hides the card for this answer.
 */
export function AskTaskSlot({ answerId, task }: { answerId: string; task: AskProposedTask | null }) {
  const known = useKnownSets();
  const override = useTaskEdit((x) => x.askDrafts[answerId]);
  const open = useTaskEdit((x) => x.open);
  const editing = useTaskEdit((x) => (x.editing?.origin.kind === 'ask' && x.editing.origin.answerId === answerId ? x.editing : null));
  const save = useTaskEdit((x) => x.save);
  const close = useTaskEdit((x) => x.close);
  const result = useTaskEdit((x) => x.askResults[answerId]);
  const setResult = useTaskEdit((x) => x.setAskResult);
  const now = new Date();
  const draft = override ?? askTaskDraft(task, known, now);
  if (result?.kind === 'dismissed') return null;
  if (result?.kind === 'added') return <AskTaskAdded answerId={answerId} title={result.title} draft={result.draft} missed={result.missed} />;
  if (!draft) return null;
  // Change opens editor A here in the Ask panel, in place of the card, so it works whatever the brief card shows.
  if (editing) return <TaskEditor heading="New task" source={editing.source} initial={editing.draft} lists={known.lists} tags={known.tags} now={now} onSave={save} onCancel={close} />;
  return (
    <AskTaskCard
      answerId={answerId}
      draft={draft}
      known={known}
      now={now}
      onChange={(d) => open({ origin: { kind: 'ask', answerId }, draft: d, source: `Your words in Ask: ${d.title}` })}
      onNotNow={() => setResult(answerId, { kind: 'dismissed' })}
      onAdded={(r) => setResult(answerId, { kind: 'added', title: draft.title, draft, missed: r.missed })}
    />
  );
}

/**
 * An Ask card that was added: a static line, kept in the store so a remount shows it again. When some writes missed it
 * says which, and Set the rest re-runs only those on the task the add made.
 */
function AskTaskAdded({ answerId, title, draft, missed }: { answerId: string; title: string; draft: TaskDraft; missed: AddStep[] }) {
  const known = useKnownSets();
  const setResult = useTaskEdit((x) => x.setAskResult);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="mtk-ask mtk-ask-added">
      <div className="mtk-hint" role="status">
        <IconCheck size={14} aria-hidden="true" /> Added: {title}
        {missed.length > 0 && <span className="mtk-note"> {missedLine(missed)}</span>}
        {note && <span className="mtk-note"> {note}</span>}
      </div>
      {missed.length > 0 && (
        <div className="mtk-ask-acts">
          <button
            type="button"
            className="mtk-btn"
            disabled={busy}
            onClick={(e) => {
              setBusy(true);
              setNote(null);
              addFromClick({ type: e.type }, askTaskId(answerId), draft, known, new Date()).then(
                (r) => {
                  setBusy(false);
                  if (!r) return setNote(LOCKED_NOTE);
                  setResult(answerId, { kind: 'added', title, draft, missed: r.missed });
                },
                (err: unknown) => {
                  setBusy(false);
                  setNote(err instanceof Error ? err.message : 'Could not set the rest');
                },
              );
            }}
          >
            Set the rest
          </button>
        </div>
      )}
    </div>
  );
}
