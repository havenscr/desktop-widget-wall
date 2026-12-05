import { create } from 'zustand';
import { ytpost, type PostAccounts, type PostSlot, type PostWhy } from '../ytpost';

/**
 * The reply composer's state, in memory only: the comment being answered, the picked account, the text, the undo countdown and the
 * last result. Nothing here is written to storage or a log. The 5 s hold is native: this file only asks, polls and shows.
 */
export const REPLY_MAX = 200;
export const WARN_LEFT = 20;
export const UNDO_MS = 5000;
export const POSTED_MS = 3000;
export const POLL_MS = 400;
/** The day's post cap (1,500 units at 50 each). Native holds the real count; this one counts what this page posted. */
export const POST_CAP = 30;
export const CAP_WARN = 5;

/** The slot names, as the Tools rows show them. */
export const SLOT_NAMES: Record<PostSlot, string> = {
  ae: 'Analytic Endeavors',
  hc: 'Havens Consulting',
  personal: 'Personal',
};

/** One line for each fixed word the native side can answer with. */
export const ERROR_LINES: Record<string, string> = {
  'signed-out': 'That account is signed out. Sign in in Tools.',
  'chat-ended': 'The broadcast ended, so chat is closed.',
  'chat-off': 'Chat is off for this broadcast.',
  'not-allowed': 'YouTube would not let that channel post here.',
  'too-fast': 'Too fast for YouTube. Wait a moment, then send.',
  blocked: 'YouTube has this channel blocked from chatting here.',
  'members-only': 'This chat is for members or subscribers only.',
  'slow-mode': 'Slow mode is on. Wait a moment, then send.',
  quota: "Today's post budget is used up.",
  'too-long': 'That is over 200 characters.',
  gone: 'That comment is no longer in memory. Pick a newer one.',
  down: 'YouTube did not answer. Nothing was posted.',
  failed: 'That could not be posted. Check the text.',
  unknown: 'It may have posted. Check the chat before sending again.',
  expired: 'The post timed out. Send again.',
};
/** The one line under a not-allowed error for an account whose channel is not the broadcast's owner. */
export const NOT_ALLOWED_HINT = "Check who can chat in YouTube Studio";
export const whyLine = (why: PostWhy): string => `YouTube said: ${why.reason} (${why.status})`;
export const errorLine = (word: string): string => ERROR_LINES[word] ?? ERROR_LINES.failed;

/** Code points, the way YouTube counts a chat message. */
export const codePoints = (text: string): number => Array.from(text).length;
export const clip = (text: string): string => (codePoints(text) > REPLY_MAX ? Array.from(text).slice(0, REPLY_MAX).join('') : text);
export const mention = (name: string): string => `@${name.trim().replace(/^@/, '')} `;
export const left = (text: string): number => REPLY_MAX - codePoints(text);

/** The target of a new message in the live chat (no comment being answered). */
export const NEW_TARGET = { id: '', name: '' } as const;
/** A null target is the always-visible bar in new-comment mode, the same as NEW_TARGET. */
export const isNew = (target: { id: string } | null): boolean => target === null || target.id === '';

export type Phase = 'compose' | 'pending' | 'posted';

export interface ReplyState {
  accounts: PostAccounts | null;
  /** The comment being answered; null is new-comment mode, where the bar sits ready and nothing is being answered. */
  target: { id: string; name: string } | null;
  /** The picked account; null until one is picked (and on first use). */
  slot: PostSlot | null;
  /** The last account used; only in memory, so a restart starts with none. */
  lastSlot: PostSlot | null;
  text: string;
  /** True when the last edit was cut to 200 code points. */
  clipped: boolean;
  phase: Phase;
  ticket: string | null;
  sentAt: number;
  /** A fixed word from the last try, or null. */
  error: string | null;
  /** Google's reason and status for the last refused post, or null. */
  why: PostWhy | null;
  /** The account the last refused post was sent as. */
  errorSlot: PostSlot | null;
  /** True when Undo was pressed before the queue call answered; the bar shows "Undoing" until the late cancel settles. */
  undoAsked: boolean;
  /** Posts this page made; the cap warning counts from it. */
  used: number;
  loadAccounts: () => Promise<void>;
  open: (target: { id: string; name: string }) => void;
  close: () => void;
  pick: (slot: PostSlot) => void;
  setText: (text: string) => void;
  send: () => Promise<void>;
  undo: () => Promise<void>;
  reset: () => void;
}

let poll: ReturnType<typeof setTimeout> | null = null;
let postedTimer: ReturnType<typeof setTimeout> | null = null;
/** Bumped on every send, undo and close, and on the first final word, so an answer from an earlier ticket never changes the screen. */
let gen = 0;
/** True while an undo's cancel call is in flight, so a second press does not ask twice. */
let undoing = false;
/** Bumped whenever undoing is cleared, so a hung cancel from an earlier ticket cannot touch a later one when it settles. */
let undoSeq = 0;
function clearUndoing(): void {
  undoing = false;
  undoSeq++;
}
/** Cancel without throwing: true only when native says the post was held back. */
async function cancelHeld(ticket: string): Promise<boolean> {
  try {
    return await ytpost.cancel(ticket);
  } catch {
    return false;
  }
}
/** How long the result call may keep failing, counted from the send, before the screen says it may have posted. */
export const LOST_MS = 15000;

function stopTimers(): void {
  if (poll) clearTimeout(poll);
  if (postedTimer) clearTimeout(postedTimer);
  poll = null;
  postedTimer = null;
}

const FRESH = {
  target: null,
  slot: null,
  text: '',
  clipped: false,
  phase: 'compose' as Phase,
  ticket: null,
  sentAt: 0,
  error: null,
  why: null,
  errorSlot: null,
  undoAsked: false,
};

export const useYtPost = create<ReplyState>((set, get) => ({
  accounts: null,
  lastSlot: null,
  used: 0,
  ...FRESH,
  loadAccounts: async () => {
    try {
      set({ accounts: await ytpost.accounts() });
    } catch {
      // A failed read keeps the accounts already shown and drops no pick; only a first read with nothing shown falls back to none.
      if (get().accounts === null) set({ accounts: { setup: false, reason: null, accounts: [] } });
      return;
    }
    const s = get();
    const ok = (slot: PostSlot | null) => slot !== null && (s.accounts?.accounts.some((a) => a.slot === slot && a.signedIn) ?? false);
    // A signed-out account is never kept picked or remembered. A held send keeps its slot: native already has the post.
    if (s.lastSlot !== null && !ok(s.lastSlot)) set({ lastSlot: null });
    if (s.slot !== null && !ok(s.slot)) {
      if (s.phase === 'compose') set({ slot: null });
    } else if (s.slot === null && s.target && ok(s.lastSlot)) set({ slot: s.lastSlot });
  },
  open: (target) => {
    const s = get();
    // A post is held or in flight: opening any comment would reset the screen while native still posts.
    if (s.phase === 'pending') return;
    gen++;
    clearUndoing();
    stopTimers();
    set({ ...FRESH, target, text: isNew(target) ? '' : mention(target.name), slot: s.lastSlot });
    void get().loadAccounts();
  },
  close: () => {
    const { ticket, phase } = get();
    gen++;
    clearUndoing();
    stopTimers();
    if (phase === 'pending' && ticket) void ytpost.cancel(ticket).catch(() => {});
    // The bar stays up in new-comment mode; the last account used stays picked while it is still signed in, and the list is read again.
    const last = get().lastSlot;
    const stillOn = last !== null && (get().accounts?.accounts.some((a) => a.slot === last && a.signedIn) ?? false);
    set({ ...FRESH, slot: stillOn ? last : null });
    void get().loadAccounts();
  },
  pick: (slot) => set({ slot, error: null, why: null }),
  setText: (text) => set({ text: clip(text), clipped: codePoints(text) > REPLY_MAX, error: null, why: null }),
  send: async () => {
    const s = get();
    if (s.phase !== 'compose' || !s.slot) return;
    const target = s.target ?? NEW_TARGET;
    const mine = ++gen;
    clearUndoing();
    const { slot } = s;
    set({ phase: 'pending', ticket: null, sentAt: Date.now(), error: null, why: null, errorSlot: null, undoAsked: false });
    let ticket: string;
    try {
      ticket = await ytpost.queue(slot, isNew(target) ? null : target.id, s.text);
    } catch (e) {
      if (mine === gen)
        set({
          phase: 'compose',
          undoAsked: false,
          error: typeof e === 'string' && e in ERROR_LINES ? e : 'failed',
        });
      return;
    }
    if (mine !== gen) {
      void ytpost.cancel(ticket).catch(() => {});
      return;
    }
    set({ ticket, sentAt: Date.now() });
    if (get().undoAsked) {
      // Undo was pressed while queuing: same rule as a normal undo, compose only when the cancel is held.
      const held = await cancelHeld(ticket);
      if (mine !== gen) return;
      set({ undoAsked: false });
      if (held) {
        gen++;
        set({ phase: 'compose', ticket: null });
        return;
      }
    }
    schedule(mine, ticket, slot);
  },
  undo: async () => {
    const { ticket, phase } = get();
    if (phase !== 'pending' || undoing || get().undoAsked) return;
    if (!ticket) {
      // Still queuing: stay pending ("Undoing"); send cancels the ticket when the queue answers and applies the normal rule.
      set({ undoAsked: true });
      return;
    }
    undoing = true;
    const seq = undoSeq;
    const held = await cancelHeld(ticket);
    // The screen moved on while the cancel hung (close, open, a new send): its answer belongs to an older ticket.
    if (seq !== undoSeq) return;
    undoing = false;
    // Something else already settled the screen (a final word, a close): leave it.
    if (get().phase !== 'pending' || get().ticket !== ticket) return;
    // Not held any more (or the call failed): native is posting, so stay pending and let the poll show the real outcome.
    if (!held) return;
    gen++;
    stopTimers();
    set({ phase: 'compose', ticket: null });
  },
  reset: () => {
    gen++;
    clearUndoing();
    stopTimers();
    set({ ...FRESH, accounts: null, lastSlot: null, used: 0 });
  },
}));

/** One poll at a time: the next starts only after the last has settled. */
function schedule(mine: number, ticket: string, slot: PostSlot): void {
  poll = setTimeout(() => {
    poll = null;
    void check(mine, ticket, slot).then((again) => {
      if (again && mine === gen) schedule(mine, ticket, slot);
    });
  }, POLL_MS);
}

/** Resolves true when the poll should run again. */
async function check(mine: number, ticket: string, slot: PostSlot): Promise<boolean> {
  let word: string;
  try {
    word = await ytpost.result(ticket);
  } catch {
    if (mine !== gen) return false;
    if (Date.now() - useYtPost.getState().sentAt > LOST_MS) {
      gen++;
      useYtPost.setState({ phase: 'compose', ticket: null, error: 'unknown' });
      return false;
    }
    return true;
  }
  if (mine !== gen) return false;
  if (word === 'pending') return true;
  // The first final word completes this generation; a late duplicate finds it changed and does nothing.
  const done = ++gen;
  stopTimers();
  if (word === 'posted') {
    useYtPost.setState((s) => ({
      phase: 'posted',
      lastSlot: slot,
      used: s.used + 1,
      error: null,
    }));
    postedTimer = setTimeout(() => {
      if (done === gen) useYtPost.getState().close();
    }, POSTED_MS);
    return false;
  }
  if (word === 'cancelled') {
    useYtPost.setState({ phase: 'compose', ticket: null });
    return false;
  }
  useYtPost.setState((s) => ({
    phase: 'compose',
    ticket: null,
    error: word in ERROR_LINES ? word : 'failed',
    why: null,
    errorSlot: slot,
    used: word === 'quota' ? POST_CAP : s.used,
  }));
  void ytpost
    .why(ticket)
    .then((why) => {
      // Only while this refusal is still the one on screen.
      if (why && gen === done && useYtPost.getState().phase === 'compose' && useYtPost.getState().error) useYtPost.setState({ why });
    })
    .catch(() => {});
  return false;
}

/** Posts left today by this page's own count, or null while there is plenty. */
export function capLeft(used: number): number | null {
  const n = Math.max(0, POST_CAP - used);
  return n <= CAP_WARN ? n : null;
}
