import { create } from 'zustand';
import { keyboardAbout, keyboardMusic, keyboardSet, keyboardStatus } from '../../bridge/keyboard';
import { loadKeyboardWithSync, saveKeyboardWithSync } from '../../settings/settings';
import { useLightSync } from '../lightsync/store';
import { withChange, type KeyboardAbout, type KeyboardChange, type KeyboardStatus } from './model';

/** How often the chip reads the light program: music off, music on, and with the card open (its picture is live). */
export const IDLE_POLL_MS = 5000;
export const ON_POLL_MS = 2000;
export const CARD_POLL_MS = 120;
/** A choice just made holds this long against a read that left before it. */
export const HOLD_MS = 700;

interface KeyboardStore {
  status: KeyboardStatus | null;
  about: KeyboardAbout | null;
  /** The card is open. */
  open: boolean;
  /** The Keyboard page in Tools shows. */
  page: boolean;
  /** A start or stop is out. */
  busy: boolean;
  /** The fixed word of the last failed start or stop. */
  failure: string | null;
  /** Music sync also turns on the keyboard. On by default. */
  withSync: boolean;
  poll: () => Promise<void>;
  setOpen: (open: boolean) => void;
  setPage: (page: boolean) => void;
  /** The chip's switch: music on the keyboard by itself, whatever Music sync does. */
  toggle: () => Promise<void>;
  change: (c: KeyboardChange) => void;
  setWithSync: (on: boolean) => void;
}

const word = (e: unknown): string => (typeof e === 'string' ? e : 'failed');

let changedAt = -Infinity;
/** Waiting changes by what they change; hit settings each have their own place. */
let queued = new Map<string, KeyboardChange>();
let sending = false;
let reading = false;

/** One change at a time, the newest value of each: a dragged slider never piles up. */
async function sendChanges(): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    for (let first = queued.entries().next().value; first; first = queued.entries().next().value) {
      queued.delete(first[0]);
      await keyboardSet(first[1]).catch(() => undefined);
      changedAt = Date.now();
    }
  } finally {
    sending = false;
  }
}

/** Starts or stops the music, then reads what is true. */
async function music(on: boolean, follow: boolean): Promise<void> {
  if (useKeyboard.getState().busy) return;
  useKeyboard.setState({ busy: true, failure: null });
  try {
    await keyboardMusic(on, follow);
  } catch (e) {
    // Without a keyboard set up, Music sync alone is what was asked for.
    if (word(e) !== 'not-set-up') useKeyboard.setState({ failure: word(e) });
  } finally {
    useKeyboard.setState({ busy: false });
  }
  await useKeyboard.getState().poll();
}

export const useKeyboard = create<KeyboardStore>((set, get) => ({
  status: null,
  about: null,
  open: false,
  page: false,
  busy: false,
  failure: null,
  withSync: loadKeyboardWithSync(),
  async poll() {
    if (reading) return;
    reading = true;
    const from = Date.now();
    try {
      const status = await keyboardStatus();
      const { status: had, busy, about } = get();
      const held = from - changedAt < HOLD_MS || sending;
      const state = held && had?.state && status.state ? { ...had.state, frame: status.state.frame, playing: status.state.playing, problem: status.state.problem, hearing: status.state.hearing } : status.state;
      set({ status: { setUp: status.setUp, on: busy && had ? had.on : status.on, state } });
      if (status.state && about === null) set({ about: await keyboardAbout() });
    } catch {
      /* the next read tries again */
    } finally {
      reading = false;
    }
  },
  setOpen(open) {
    set({ open });
    if (open) {
      useLightSync.setState({ stripOpen: false, customOpen: false });
      void get().poll();
    }
  },
  setPage(page) {
    set({ page });
  },
  async toggle() {
    await music(get().status?.on !== true, false);
  },
  change(c) {
    const { status } = get();
    if (!status?.state) return;
    changedAt = Date.now();
    for (const [key, value] of Object.entries(c)) queued.set(key === 'opt' && c.opt ? `opt ${c.opt[0]} ${c.opt[1]}` : key === 'eggs' && c.eggs ? `eggs ${Object.keys(c.eggs).join()}` : key, { [key]: value });
    set({ status: { ...status, state: withChange(status.state, c) } });
    void sendChanges();
  },
  setWithSync(on) {
    set({ withSync: on });
    saveKeyboardWithSync(on);
    // Turned on while Music sync runs: it applies now. Turned off, this session plays on until sync ends.
    if (on && useLightSync.getState().status?.running === true && get().status?.on === false) void music(true, true);
  },
}));

// Music sync just started: the keyboard joins, unless it already plays by itself. The native side ends it with sync.
useLightSync.subscribe((s, prev) => {
  if (prev.starting && !s.starting && s.failure === null) {
    const k = useKeyboard.getState();
    if (k.withSync && k.status?.on !== true && k.status?.setUp !== false) void music(true, true);
  }
  // Sync ended: read soon, so the chip goes dark with it.
  if (prev.status?.running === true && s.status?.running !== true) setTimeout(() => void useKeyboard.getState().poll(), 300);
  if ((s.stripOpen && !prev.stripOpen) || (s.customOpen && !prev.customOpen)) useKeyboard.setState({ open: false });
});

let attached = 0;
let detach: () => void = () => undefined;
/** The chip or the Tools drawer mounts: it reads now, then at the pace of what shows. Both together share one reader. A wall with no keyboard set up reads once. Returns the cleanup. */
export function attachKeyboard(): () => void {
  if (attached++ === 0) detach = readOn();
  let gone = false;
  return () => {
    if (gone) return;
    gone = true;
    if (--attached === 0) detach();
  };
}

function readOn(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone = false;
  const next = (): void => {
    const { open, page, status } = useKeyboard.getState();
    if (gone || status?.setUp === false) return;
    timer = setTimeout(run, open || page ? CARD_POLL_MS : status?.on ? ON_POLL_MS : IDLE_POLL_MS);
  };
  const run = (): void => void useKeyboard.getState().poll().then(next);
  run();
  const off = useKeyboard.subscribe((s, prev) => {
    if (s.open === prev.open && s.page === prev.page) return;
    clearTimeout(timer);
    next();
  });
  return () => {
    gone = true;
    clearTimeout(timer);
    off();
  };
}

export function resetKeyboard(): void {
  changedAt = -Infinity;
  queued = new Map();
  useKeyboard.setState({ status: null, about: null, open: false, page: false, busy: false, failure: null, withSync: loadKeyboardWithSync() });
}
