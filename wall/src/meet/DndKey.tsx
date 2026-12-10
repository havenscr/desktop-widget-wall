import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { invoke } from '../bridge/tauri';
import { tip } from '../ui/HoverTip';
import { KeyIcon } from '../work/keyIcons';
import {
  DND_DIM_TIP,
  DND_ELSEWHERE_TIP,
  DND_NOTE_MS,
  DND_OFF_TIP,
  DND_ON_TIP,
  dndAnswer,
  dndLabel,
  dndNote,
  readAnswer,
  type DndAnswer,
} from './dndModel';
import type { LaterKeySpec } from './heroModel';
import { occurrenceKey, type Meeting } from './model';

/** A dim key: out of the tab order, no click action, still a button so the tooltip works. */
const inert = {
  tabIndex: -1,
  'aria-disabled': 'true' as const,
  onClick: (e: { preventDefault: () => void }) => e.preventDefault(),
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' || e.key === ' ') e.preventDefault();
  },
};

/**
 * Do Not Disturb: sets Teams to Do Not Disturb until the meeting's scheduled end, and a second press clears it, but
 * only a Do Not Disturb the wall set. Rust owns the end time, the token and the record; the page sees one state word.
 * Dim for a meeting that is not on a Work account and for an account not yet allowed. A Do Not Disturb set in Teams
 * shows as "DND on (set in Teams)" and is left alone.
 */
export function DndKey({ k, meeting }: { k: LaterKeySpec; meeting: Meeting | undefined }) {
  const fromRead = dndAnswer(meeting);
  const key = meeting?.key;
  const dim = fromRead.state === 'not-work' || fromRead.state === 'not-allowed';
  // What a read or a press found, over what the meeting list said. Presence belongs to the person, not the meeting, so a
  // renewed meeting key keeps it until the next read says otherwise.
  const [found, setFound] = useState<DndAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The meeting is its occurrence; `key` is the action key the native side renews on every read, so the read follows the
  // meeting and the native calls take the newest key when they run.
  const occ = meeting ? occurrenceKey(meeting) : null;
  const keyRef = useRef(key);
  keyRef.current = key;
  const current = useRef(occ);
  current.current = occ;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);
  // A list that says the wall's own state changed (or went dim) wins over an older read.
  const listed = `${fromRead.state}|${fromRead.until ?? ''}`;
  useEffect(() => setFound(null), [listed]);
  // Ask Rust whether Teams is on Do Not Disturb, once per meeting (a renewed key alone never reads again). Nothing is sent.
  const hasKey = !!key;
  useEffect(() => {
    if (!occ || !hasKey || dim) return;
    let alive = true;
    invoke('wall2_meet_dnd_read', { key: keyRef.current }).then(
      (v) => {
        const a = readAnswer(v);
        if (alive && (a.state === 'off' || a.state === 'on-wall' || a.state === 'on-elsewhere')) setFound(a);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [occ, hasKey, dim]);

  if (dim || !key) {
    const why = DND_DIM_TIP[fromRead.state === 'not-allowed' ? 'not-allowed' : 'not-work'];
    return (
      <button type="button" className="meet-key later" aria-label={k.label} data-later="true" data-tint={k.tint} data-role="do-not-disturb" {...inert} {...tip(why)}>
        <KeyIcon name={k.icon} size={26} />
        <span>{k.label}</span>
      </button>
    );
  }

  const shown = found ?? fromRead;
  if (shown.state === 'on-elsewhere') {
    return (
      <button type="button" className="meet-key later" aria-label={dndLabel(k.label, shown)} data-later="true" data-tint={k.tint} data-role="do-not-disturb" data-dnd="on-elsewhere" {...inert} {...tip(DND_ELSEWHERE_TIP)}>
        <KeyIcon name={k.icon} size={26} />
        <span>{dndLabel(k.label, shown)}</span>
      </button>
    );
  }
  const on = shown.state === 'on-wall';
  const press = () => {
    const started = occ;
    const here = () => current.current === started;
    setBusy(true);
    setNote(null);
    invoke('wall2_meet_dnd', { key: keyRef.current, on: !on })
      .then(
        (v) => {
          const a = readAnswer(v);
          // Presence belongs to the person, not the meeting: the answer applies whatever meeting shows now, so the next press
          // toggles the right way. Only the note belongs to the meeting it was pressed on.
          if (a.state === 'off' || a.state === 'on-wall' || a.state === 'on-elsewhere') {
            if (mounted.current) setFound(a);
          } else if (here()) {
            setNote(dndNote(a.state));
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setNote(null), DND_NOTE_MS);
          }
        },
        () => {
          if (!here()) return;
          setNote(dndNote('failed'));
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setNote(null), DND_NOTE_MS);
        },
      )
      // Always released, whatever meeting is showing now; only an unmounted key is left alone.
      .finally(() => {
        if (mounted.current) setBusy(false);
      });
  };
  const label = dndLabel(k.label, shown);
  return (
    <button
      type="button"
      className={`meet-key${on || busy ? ' lit' : ''}${note ? ' failed' : ''}`}
      aria-label={k.label}
      aria-pressed={on}
      data-tint={k.tint}
      data-role="do-not-disturb"
      data-dnd={shown.state}
      disabled={busy}
      onClick={press}
      {...tip(note ?? (on ? DND_ON_TIP : DND_OFF_TIP))}
    >
      {!note && <KeyIcon name={k.icon} size={26} />}
      <span>{note ?? label}</span>
    </button>
  );
}
