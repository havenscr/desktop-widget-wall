import { IconX, IconZzz } from '@tabler/icons-react';
import { forwardRef, useEffect, useRef, useState, type RefObject } from 'react';
import { tip } from '../ui/HoverTip';
import { useVisible } from '../ui/useVisible';
import { escapeOnButton, usePopover } from './popover';
import { clearSleep, minutesLeft, SLEEP_STEPS, sleepWords, startSleep, useSleep } from './watch/sleep';

/** How often the pill's minutes and bar are read again while the timer runs. */
const PILL_TICK_MS = 10_000;

/** "11:04 PM" for a time, the same words as the wall's other clocks. */
function clock(at: number): string {
  return new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** The Snooze pill: a Z and the word while off; the minutes left and a thin bar that drains while a timer runs. A tap opens the picker. */
export const SnoozePill = forwardRef<HTMLButtonElement, { open: boolean; onToggle: () => void; onClose: () => void }>(function SnoozePill({ open, onToggle, onClose }, ref) {
  const endsAt = useSleep((s) => s.endsAt);
  const step = useSleep((s) => s.step);
  const [, tick] = useState(0);
  const visible = useVisible();
  // The words are read again every `PILL_TICK_MS` while the timer runs and the page shows, and at once when it shows again.
  useEffect(() => {
    if (endsAt === null || !visible) return;
    tick((n) => n + 1);
    const id = setInterval(() => tick((n) => n + 1), PILL_TICK_MS);
    return () => clearInterval(id);
  }, [endsAt, visible]);
  const on = endsAt !== null;
  const left = on ? Math.min(1, Math.max(0, (endsAt - Date.now()) / (Math.max(step, 1) * 60_000))) : 0;
  return (
    <button
      ref={ref}
      type="button"
      className={`u-sleep${on ? ' on' : ''}${open ? ' open' : ''}`}
      aria-pressed={on}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={on ? `Snooze, ${minutesLeft(endsAt)} min left` : 'Snooze'}
      {...tip(() => (
        <div className="sp-tipline">
          <b>{on ? `Stops at ${clock(endsAt)}. Tap to change or turn off.` : 'Snooze: stop the music after 30, 60 or 90 min'}</b>
          <span>Stops the wall's video and pauses the player shown on Listen; an app Windows cannot name is left alone</span>
        </div>
      ))}
      {...escapeOnButton(open, onClose)}
      onClick={onToggle}
    >
      <IconZzz size={18} aria-hidden="true" />
      <span>{sleepWords(endsAt)}</span>
      {on ? <span className="u-sleep-bar" style={{ width: `${Math.round(left * 100)}%` }} aria-hidden="true" /> : null}
    </button>
  );
});

/** The picker under the Snooze pill: 30, 60 and 90 min chips; while a timer runs, when it stops and Turn off. */
export function SnoozePopover({ anchor, onClose }: { anchor: RefObject<HTMLElement | null>; onClose: (restore: boolean) => void }) {
  const endsAt = useSleep((s) => s.endsAt);
  const step = useSleep((s) => s.step);
  const { root, onKeyDown } = usePopover(anchor, onClose);
  const first = useRef<HTMLButtonElement | null>(null);
  const on = endsAt !== null;
  return (
    <div ref={root} className="u-pop u-pop-snooze" role="dialog" aria-label="Snooze" tabIndex={-1} onKeyDown={onKeyDown}>
      <span className="u-pop-caret" style={{ left: 125 }} aria-hidden="true" />
      <div className="u-pop-body">
        <div className="u-pop-head">{on ? `Stops at ${clock(endsAt)}` : 'Stop the music in'}</div>
        <div className="u-pop-opts" role="group" aria-label="Minutes">
          {SLEEP_STEPS.map((m, i) => (
            <button
              key={m}
              ref={i === 0 ? first : undefined}
              type="button"
              className={`u-pop-opt${on && step === m ? ' sel' : ''}`}
              aria-pressed={on && step === m}
              {...tip(on ? `Stop in ${m} min from now instead` : `Stop in ${m} min from now`)}
              onClick={() => {
                startSleep(m);
                onClose(true);
              }}
            >
              {m} min
            </button>
          ))}
        </div>
        {on ? (
          <div className="u-pop-opts">
            <button
              type="button"
              className="u-pop-opt warn"
              {...tip('Cancel the timer; nothing is stopped')}
              onClick={() => {
                clearSleep();
                onClose(true);
              }}
            >
              <IconX size={18} aria-hidden="true" />
              <span>Turn off</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
