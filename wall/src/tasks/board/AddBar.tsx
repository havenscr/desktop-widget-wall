import { IconPlus } from '@tabler/icons-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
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
 * its reason (`error`, shown by the parent beside the summary). Escape or Cancel closes it.
 */
export function AddBar({
  defaultDue,
  onAdd,
  onClose,
  onEdit,
}: {
  /** Today while the view is Today, else None. */
  defaultDue: AddDue;
  /** Sends the task; rejects with an Error holding the plain reason. */
  onAdd: (title: string, lane: LaneId, due: AddDue) => Promise<void>;
  onClose: () => void;
  /** Called when the person changes anything, so the parent can drop an old error. */
  onEdit: () => void;
}) {
  const [text, setText] = useState('');
  const [lane, setLane] = useState<LaneId>('q4');
  const [due, setDue] = useState<AddDue>(defaultDue);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const send = async () => {
    if (busy) return;
    setBusy(true);
    onEdit();
    try {
      await onAdd(text, lane, due);
      if (!mounted.current) return;
      setText('');
    } catch {
      /* the parent shows the reason and the text stays */
    }
    if (!mounted.current) return;
    setBusy(false);
    field.current?.focus();
  };
  const keys = (e: KeyboardEvent) => {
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
        void send();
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
        onChange={(e) => {
          setText(e.target.value);
          onEdit();
        }}
      />
      <div className="tb-addgroup" role="group" aria-label="Lane">
        {LANES.map((l) => (
          <button key={l.id} type="button" className="tb-chip tb-addchip" aria-pressed={lane === l.id} disabled={busy} onClick={() => (setLane(l.id), onEdit())}>
            {l.title}
          </button>
        ))}
      </div>
      <div className="tb-addgroup" role="group" aria-label="Due">
        {DUES.map((d) => (
          <button key={d.label} type="button" className="tb-chip tb-addchip" aria-pressed={due === d.id} disabled={busy} onClick={() => (setDue(d.id), onEdit())}>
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
