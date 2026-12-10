import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { invoke } from '../bridge/tauri';
import { tip } from '../ui/HoverTip';
import { KeyIcon } from '../work/keyIcons';
import type { LaterKeySpec } from './heroModel';
import {
  LATE_CANT_TIP,
  LATE_DIM_TIP,
  LATE_MINUTES,
  LATE_NOTE_MS,
  LATE_OPEN_CHAT,
  LATE_TIP,
  lateNote,
  lateState,
  rejectionWord,
  type LateNote,
} from './lateModel';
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
 * Running late: a small menu of 5 min, 10 min and 15 min under the key. Picking a time posts at once (Rust writes the
 * sentence and owns the thread, the link and the guards). After a refusal the menu place holds "Open chat instead".
 * Dim, with a tooltip that says why, unless Rust says the meeting is a Teams meeting you organised or accepted and
 * Teams actions are allowed.
 */
export function RunningLateKey({ k, meeting }: { k: LaterKeySpec; meeting: Meeting | undefined }) {
  const state = lateState(meeting);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<LateNote | null>(null);
  const cell = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const key = meeting?.key;
  // The meeting is its occurrence; `key` is the action key the native side renews on every read. The menu, the note and a
  // press belong to the meeting, so a renewed key keeps them; the native calls take the newest key when they run.
  const occ = meeting ? occurrenceKey(meeting) : null;
  const keyRef = useRef(key);
  keyRef.current = key;
  // The meeting now showing. An answer that comes back for another meeting is dropped.
  const current = useRef(occ);
  current.current = occ;
  useEffect(() => () => clearTimeout(timer.current), []);
  // A new meeting never carries an old note or an old press.
  useEffect(() => {
    setOpen(false);
    setNote(null);
    setBusy(false);
    clearTimeout(timer.current);
  }, [occ]);
  // The same meeting going dim (Rust no longer allows a post) closes the menu and drops the note, so coming back starts clean.
  const live = state === 'ok';
  useEffect(() => {
    if (live) return;
    setOpen(false);
    setNote(null);
  }, [live]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (cell.current && !cell.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (state !== 'ok' || !key) {
    return (
      <button type="button" className="meet-key later" aria-label={k.label} data-later="true" data-tint={k.tint} data-role="running-late" {...inert} {...tip(LATE_DIM_TIP[state === 'ok' ? 'not-teams' : state])}>
        <KeyIcon name={k.icon} size={26} />
        <span>{k.label}</span>
      </button>
    );
  }

  const say = (n: LateNote) => {
    setNote(n);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), LATE_NOTE_MS);
  };
  const post = (minutes: number) => {
    const started = occ;
    const here = () => current.current === started;
    setOpen(false);
    setBusy(true);
    invoke<string>('wall2_meet_late', { key: keyRef.current, minutes }).then(
      () => here() && say(lateNote('sent')),
      (e) => here() && say(lateNote(rejectionWord(e))),
    ).finally(() => here() && setBusy(false));
  };
  const chat = () => {
    const started = occ;
    setNote(null);
    invoke('wall2_meet_late_open_chat', { key: keyRef.current }).catch(() => {
      if (current.current === started) say(lateNote('open-failed'));
    });
  };
  const lit = open || busy;
  return (
    <div className="meet-late" ref={cell}>
      <button
        type="button"
        className={`meet-key${lit ? ' lit' : ''}${note ? (note.bad ? ' failed' : ' noted') : ''}`}
        aria-label={k.label}
        aria-expanded={open}
        aria-haspopup="menu"
        data-tint={k.tint}
        data-role="running-late"
        disabled={busy}
        onClick={() => setOpen((o) => !o)}
        {...tip(note ? (note.chat ? LATE_CANT_TIP : note.text) : LATE_TIP)}
      >
        {!note && <KeyIcon name={k.icon} size={26} />}
        <span>{busy ? 'Posting' : note ? note.text : k.label}</span>
      </button>
      {open && (
        <div className="meet-late-menu" role="menu" aria-label="Running late by">
          {LATE_MINUTES.map((n) => (
            <button key={n} type="button" role="menuitem" className="meet-late-min" onClick={() => post(n)}>
              {n} min
            </button>
          ))}
        </div>
      )}
      {!open && note?.chat && (
        <div className="meet-late-menu" role="group" aria-label="Chat">
          <button type="button" className="meet-late-min wide" onClick={chat}>
            {LATE_OPEN_CHAT}
          </button>
        </div>
      )}
    </div>
  );
}
