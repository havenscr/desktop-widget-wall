import { clockText, type DndState, type Meeting } from './model';

/** The tooltip of a dim key, by why it is dim. */
export const DND_DIM_TIP = {
  'not-work': 'Work account meetings only',
  'not-allowed': 'Allow Teams actions in Tools',
} as const;

export const DND_OFF_TIP = 'Sets Teams to Do Not Disturb until this meeting ends. Press again to clear it.';
export const DND_ON_TIP = 'Teams is on Do Not Disturb until this meeting ends. Press to clear it.';
export const DND_ELSEWHERE_LABEL = 'DND on (set in Teams)';
export const DND_ELSEWHERE_TIP = 'Do Not Disturb was set in Teams, not by the wall, so the wall leaves it alone. Clear it in Teams.';
/** How long the key shows a failure before it shows its label again. */
export const DND_NOTE_MS = 5000;

/** What Rust says about Do Not Disturb now: a state word, and the end (UTC) only for `on-wall`. */
export interface DndAnswer {
  state: DndState;
  until?: string;
}

/** The key's state for a meeting; a meeting from an older mock with no `teams.dnd` is treated as not a Work meeting. */
export function dndAnswer(m: Pick<Meeting, 'teams'> | undefined): DndAnswer {
  const t = m?.teams;
  return { state: t?.dnd ?? 'not-work', until: t?.dndUntil };
}

/** "DND until 3:30 PM" while the wall's Do Not Disturb is on; the plain label otherwise. */
export function dndLabel(label: string, a: DndAnswer): string {
  if (a.state === 'on-elsewhere') return DND_ELSEWHERE_LABEL;
  if (a.state === 'on-wall') {
    const end = a.until ? Date.parse(a.until) : NaN;
    return Number.isFinite(end) ? `DND until ${clockText(end)}` : 'DND on';
  }
  return label;
}

/** What the key says after a press that did not end in `off` or `on-wall`. */
export function dndNote(word: string): string {
  switch (word) {
    case 'busy':
      return 'Working on it';
    case 'not-allowed':
      return DND_DIM_TIP['not-allowed'];
    case 'not-work':
      return DND_DIM_TIP['not-work'];
    case 'wrong-account':
      return 'Signed in as a different account';
    default:
      return 'Could not change DND';
  }
}

const isState = (s: unknown): s is DndState => ['off', 'on-wall', 'on-elsewhere', 'not-work', 'not-allowed', 'busy', 'failed'].includes(s as string);

/** A reply from Rust as an answer; anything unreadable is `failed`. */
export function readAnswer(v: unknown): DndAnswer {
  const o = v as { state?: unknown; until?: unknown } | null;
  return isState(o?.state) ? { state: o.state, until: typeof o.until === 'string' ? o.until : undefined } : { state: 'failed' };
}
