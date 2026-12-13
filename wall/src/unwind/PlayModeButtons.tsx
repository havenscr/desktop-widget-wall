import { IconArrowsShuffle, IconRepeat } from '@tabler/icons-react';
import { tip } from '../ui/HoverTip';

/** Repeat's three states: off, the whole list, this one (a small "1" badge). */
export type RepeatMode = 'off' | 'all' | 'one';

/** The tip each state carries; repeat's is its accessible name too, so a screen reader hears which repeat is on. */
export const SHUFFLE_TIP = { on: 'Shuffle: on', off: 'Shuffle: off' } as const;
export const REPEAT_TIP: Record<RepeatMode, string> = { off: 'Repeat: off', all: 'Repeat: the whole list', one: 'Repeat: this one' };

/** The state after this one: off, whole list, this one, off; for one item (no list) off and this one only. */
export function nextRepeat(mode: RepeatMode, list: boolean): RepeatMode {
  if (mode === 'off') return list ? 'all' : 'one';
  if (mode === 'all') return 'one';
  return 'off';
}

interface Common {
  /** The round button's class (`rd` on the Watch row); the lit state adds `on`. */
  className: string;
  /** Icon size in px. */
  size: number;
}

/** Shuffle: a round switch, lit (as `.w-own-switch.on`) while on. */
export function ShuffleButton({ on, onToggle, className, size }: Common & { on: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={`${className} pm-btn${on ? ' on' : ''}`} aria-label="Shuffle" aria-pressed={on} {...tip(on ? SHUFFLE_TIP.on : SHUFFLE_TIP.off)} onClick={onToggle}>
      <IconArrowsShuffle size={size} aria-hidden="true" />
    </button>
  );
}

/** Repeat: a round button that cycles its states, lit while on, with a "1" badge for this one. */
export function RepeatButton({ mode, onCycle, className, size }: Common & { mode: RepeatMode; onCycle: () => void }) {
  return (
    <button type="button" className={`${className} pm-btn${mode !== 'off' ? ' on' : ''}`} aria-label={REPEAT_TIP[mode]} aria-pressed={mode !== 'off'} data-repeat={mode} {...tip(REPEAT_TIP[mode])} onClick={onCycle}>
      <IconRepeat size={size} aria-hidden="true" />
      {mode === 'one' ? (
        <span className="pm-one" aria-hidden="true">
          1
        </span>
      ) : null}
    </button>
  );
}
