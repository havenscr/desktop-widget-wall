import { IconCheck, IconPencil } from '@tabler/icons-react';
import { useState, useSyncExternalStore } from 'react';
import { addFromClick, isLocked, locksVersion, missedLine, subscribeLocks } from '../meet/addFlow';
import type { AskProposedTask } from '../bridge/ask';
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
  onAdded?: (id: string) => void;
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
                if (!r) return setState({ kind: 'idle' });
                setState({ kind: 'done', line: missedLine(r.missed) ?? 'Added to the task app' });
                onAdded?.(r.id);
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
