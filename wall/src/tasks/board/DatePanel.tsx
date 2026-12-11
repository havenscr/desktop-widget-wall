import { IconChevronLeft } from '@tabler/icons-react';
import { useState } from 'react';
import { DUE_MAX_DAYS, dayFrom, dayKey } from './dueTask';
import { dateSlot, type SnoozeSlot } from './snooze';

/** The words on a write item while that task has a write running. */
export const SAVING = 'Saving';

/**
 * Snooze's Pick a date, in the flyout's place: a date (today to two years ahead, tomorrow to start) and an optional time, as the
 * editor's native inputs. A date alone is all day with no alarm; a date and time sets the due and the alarm to that moment.
 */
export function DatePanel({
  now,
  busy,
  onBack,
  onPick,
  note = null,
}: {
  now: Date;
  busy: boolean;
  onBack: () => void;
  onPick: (slot: SnoozeSlot) => void;
  /** Why the last pick was not sent (the sweep's panel stays open with it); shown in the tip's place. */
  note?: string | null;
}) {
  const min = dayKey(now);
  const max = dayKey(dayFrom(now, DUE_MAX_DAYS));
  const [day, setDay] = useState(() => dayKey(dayFrom(now, 1)));
  const [time, setTime] = useState('');
  const slot = day >= min && day <= max ? dateSlot(day, time) : null;
  return (
    <form
      className="tm-date"
      aria-label="Pick a date"
      onSubmit={(e) => {
        e.preventDefault();
        if (slot !== null && !busy) onPick(slot);
      }}
    >
      <div className="tm-date-hd">
        <button type="button" className="tm-back" onClick={onBack}>
          <IconChevronLeft size={18} stroke={2} aria-hidden="true" />
          Back
        </button>
        <span className="tm-date-title">Pick a date</span>
      </div>
      <label className="tm-date-f">
        <span>Date</span>
        <input type="date" value={day} min={min} max={max} required onChange={(e) => setDay(e.target.value)} />
      </label>
      <label className="tm-date-f">
        <span>Time</span>
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </label>
      {note !== null ? (
        <small className="tm-date-tip tm-date-note" role="alert">
          {note}
        </small>
      ) : (
        <small className="tm-date-tip">{time === '' ? 'All day, no alarm' : 'Due and alarm at this time'}</small>
      )}
      <button type="submit" className="tm-date-go" disabled={slot === null || busy}>
        {busy ? SAVING : 'Snooze'}
      </button>
    </form>
  );
}
