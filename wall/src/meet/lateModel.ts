import type { LateState } from './model';

/** The minutes the key offers. Rust accepts only these and writes the sentence itself. */
export const LATE_MINUTES: readonly number[] = [5, 10, 15];

/** The tooltip of a dim key, by why it is dim. */
export const LATE_DIM_TIP: Record<Exclude<LateState, 'ok'>, string> = {
  'not-teams': 'Teams meetings only',
  'not-work': 'Work account meetings only',
  'not-accepted': 'Accept the invite first',
  'not-allowed': 'Allow Teams actions in Tools',
};

export const LATE_TIP = "Posts \"Running about 5, 10 or 15 minutes late.\" in this meeting's Teams chat, as you. Pick the minutes.";
export const LATE_SENT = 'Posted';
export const LATE_BUSY = 'Posted a moment ago';
export const LATE_FAILED = 'Could not post';
/** "Can't post here": a refusal that comes with the "Open chat instead" button. */
export const LATE_CANT = "Can't post here";
export const LATE_OPEN_CHAT = 'Open chat instead';
/** No chat is known for the meeting (or the lookup could not be trusted): the same words, with no Open chat button. */
export const LATE_WRONG_ACCOUNT = 'Signed in as a different account';
export const LATE_OPEN_FAILED = 'Could not open chat';
export const LATE_CANT_TIP = "Teams would not let the wall post in this meeting's chat (common for meetings another company runs). Nothing was sent.";
/** How long the key shows what happened before it shows its label again. */
export const LATE_NOTE_MS = 6000;

export type LateNote = { text: string; bad: boolean; chat: boolean };

/** What the key says after an answer: `sent` is the resolve value, every other word is a rejection. */
export function lateNote(word: string): LateNote {
  switch (word) {
    case 'sent':
      return { text: LATE_SENT, bad: false, chat: false };
    case 'busy':
      return { text: LATE_BUSY, bad: false, chat: false };
    case 'cant-post':
      return { text: LATE_CANT, bad: true, chat: true };
    case 'cant-post-no-chat':
      return { text: LATE_CANT, bad: true, chat: false };
    case 'wrong-account':
      return { text: LATE_WRONG_ACCOUNT, bad: true, chat: false };
    case 'open-failed':
      return { text: LATE_OPEN_FAILED, bad: true, chat: false };
    case 'not-allowed':
      return { text: LATE_DIM_TIP['not-allowed'], bad: true, chat: false };
    case 'not-accepted':
      return { text: LATE_DIM_TIP['not-accepted'], bad: true, chat: false };
    case 'not-teams':
      return { text: LATE_DIM_TIP['not-teams'], bad: true, chat: false };
    default:
      return { text: LATE_FAILED, bad: true, chat: false };
  }
}

/** The word Rust answered with, from a rejection (a plain string in Tauri, an Error in the dev mocks). */
export const rejectionWord = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The key's state for a meeting; a meeting from an older mock with no `teams` is treated as a plain calendar block. */
export function lateState(m: { teams?: { late: LateState } } | undefined): LateState {
  return m?.teams?.late ?? 'not-teams';
}
