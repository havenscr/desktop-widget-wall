import { IconPlus } from '@tabler/icons-react';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { LANES, type LaneId } from './model';

/** The short words on the lane chips (the full names stay as the buttons' names). */
const SHORT: Record<LaneId, string> = { q1: 'Both', q2: 'Urgent', q3: 'Important', q4: 'Neither' };
import type { AddDue } from './addTask';

const DUES: readonly { id: AddDue; label: string }[] = [
  { id: null, label: 'None' },
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
];

/** The words after "Added to " for a lane. */
export const laneTitle = (id: LaneId) => LANES.find((l) => l.id === id)?.title ?? id;

/**
 * Create a Task: the always-open quick add at the foot of the Tasks tab's left column. A text field, the four lane
 * chips (Neither to start), the due chips and an Add button; Enter adds. While sending it says "Adding". A good add clears
 * the field for the next task; a failed one keeps the text and shows its reason under the box. Escape clears the field; a write in flight keeps going.
 */
export function AddBar({
  text,
  lane,
  due,
  busy,
  onText,
  onLane,
  onDue,
  onSend,
  error,
  onClearError,
}: {
  /** The draft and its pending write live in the parent (useAddDraft), so closing the bar loses neither. */
  text: string;
  lane: LaneId;
  due: AddDue;
  busy: boolean;
  onText: (v: string) => void;
  onLane: (v: LaneId) => void;
  onDue: (v: AddDue) => void;
  onSend: () => void;
  /** Why the last add failed (a short fixed line, see `addReason`). */
  error: string | null;
  /** Dismiss the reason (a tap on it, or Escape) and bring the day chips back. */
  onClearError: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  // A write that settles while the bar is open hands focus back to the field.
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) field.current?.focus();
    wasBusy.current = busy;
  }, [busy]);

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && e.target === field.current) {
      // Enter in the field sends here; preventDefault stops the browser's own implicit submit, so one press is one send (a held key repeats into the guard in onSend).
      e.preventDefault();
      if (!e.nativeEvent.isComposing) onSend();
      return;
    }
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    // With a reason showing, Escape only dismisses it (the day chips come back); the text stays.
    if (error !== null) {
      onClearError();
      field.current?.focus();
      return;
    }
    if (!busy) onText('');
  };

  return (
    <form
      className="tb-addbar"
      aria-label="Create a Task"
      onKeyDown={keys}
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
    >
      <input
        ref={field}
        type="text"
        className="tb-addtext"
        value={text}
        placeholder="Create a Task"
        aria-label="Add a task"
        autoComplete="off"
        readOnly={busy}
        onChange={(e) => onText(e.target.value)}
      />
      <div className="tb-addgroup tb-addlanes" role="group" aria-label="Lane">
        {LANES.map((l) => (
          <button key={l.id} type="button" className="tb-chip tb-addchip" data-lane={l.id} aria-label={l.title} aria-pressed={lane === l.id} disabled={busy} onClick={() => onLane(l.id)}>
            <i className="tb-adddot" aria-hidden="true" />
            {SHORT[l.id]}
          </button>
        ))}
      </div>
      <div className="tb-addrow">
        <div className="tb-adddue">
          <div className="tb-addgroup tb-adddays" role="group" aria-label="Due">
            {DUES.map((d) => (
              <button key={d.label} type="button" className="tb-chip tb-addchip" aria-pressed={due === d.id} disabled={busy} onClick={() => onDue(d.id)}>
                {d.label}
              </button>
            ))}
          </div>
          {error !== null && (
            <button
              type="button"
              className="tb-adderr"
              aria-label="Clear the reason"
              onClick={() => {
                onClearError();
                field.current?.focus();
              }}
            >
              <span role="alert">{error}</span>
            </button>
          )}
        </div>
        <button type="submit" className="tb-chip tb-addgo" disabled={busy} aria-busy={busy ? true : undefined}>
          <IconPlus size={20} stroke={2} aria-hidden="true" />
          {busy ? 'Adding' : 'Add'}
        </button>
      </div>
    </form>
  );
}
