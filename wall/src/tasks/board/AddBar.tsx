import { IconPlus } from '@tabler/icons-react';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { LANES, type LaneId } from './model';
import type { AddDue } from './addTask';

const DUES: readonly { id: AddDue; label: string }[] = [
  { id: null, label: 'None' },
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
];

/** The words after "Added to " for a lane. */
export const laneTitle = (id: LaneId) => LANES.find((l) => l.id === id)?.title ?? id;

/**
 * Quick add: stands in the control row where the view chips are. A text field, the four lane chips
 * (Neither to start), the due chips and an Add button; Enter adds. While sending it says "Adding". A
 * good add clears the field and stays open for the next task; a failed one keeps the text and shows
 * its reason (the parent shows it beside the summary). Escape or Cancel closes the bar; a write in flight keeps going.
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
  onClose,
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
  onClose: () => void;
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
    onClose();
  };

  return (
    <form
      className="tb-addbar"
      aria-label="Add a task"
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
        autoFocus
        placeholder="Add a task"
        aria-label="Add a task"
        autoComplete="off"
        readOnly={busy}
        onChange={(e) => onText(e.target.value)}
      />
      <div className="tb-addgroup" role="group" aria-label="Lane">
        {LANES.map((l) => (
          <button key={l.id} type="button" className="tb-chip tb-addchip" aria-pressed={lane === l.id} disabled={busy} onClick={() => onLane(l.id)}>
            {l.title}
          </button>
        ))}
      </div>
      <div className="tb-addgroup" role="group" aria-label="Due">
        {DUES.map((d) => (
          <button key={d.label} type="button" className="tb-chip tb-addchip" aria-pressed={due === d.id} disabled={busy} onClick={() => onDue(d.id)}>
            {d.label}
          </button>
        ))}
      </div>
      <button type="submit" className="tb-chip tb-addgo" disabled={busy} aria-busy={busy ? true : undefined}>
        <IconPlus size={20} stroke={2} aria-hidden="true" />
        {busy ? 'Adding' : 'Add'}
      </button>
      <button type="button" className="tb-chip tb-addx" onClick={onClose}>
        Cancel
      </button>
    </form>
  );
}
