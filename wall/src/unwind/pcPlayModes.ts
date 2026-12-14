import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import type { NowPlayingInfo } from '../music/model';
import { mediaTarget, refreshNowPlaying } from '../music/store';
import type { RepeatMode } from './PlayModeButtons';

/** How long an app may take to report a press: only a read sent this long after it (and after its command answered) can undo it, and the read that confirms it is asked for then. */
export const PC_SETTLE_MS = 1_500;

/** Repeat as Windows' media session names it (`media_set_repeat_mode` takes the same words). */
export type SessionRepeat = 'none' | 'list' | 'track';

/** The wall's repeat for the session's: the whole list is `list`, this one is `track`. */
export const REPEAT_TO_SESSION: Record<RepeatMode, SessionRepeat> = { off: 'none', all: 'list', one: 'track' };

/** The session's repeat as the wall's; null when the session reports none (or a word the wall does not know). */
export function repeatFromSession(r: unknown): RepeatMode | null {
  return r === 'list' ? 'all' : r === 'track' ? 'one' : r === 'none' ? 'off' : null;
}

/** Shuffle and repeat for the buttons; a null part has no button. */
export interface PcModes {
  shuffle: boolean | null;
  repeat: RepeatMode | null;
}

/**
 * What the session reports and lets the wall change: shuffle only when it reports a shuffle state and its shuffle switch is
 * on (`can_shuffle`), repeat the same way. Null when neither, so an app that reports nothing keeps the three buttons.
 */
export function sessionModes(info: NowPlayingInfo | null): PcModes | null {
  if (!info) return null;
  const shuffle = info.can_shuffle === true && typeof info.shuffle_active === 'boolean' ? info.shuffle_active : null;
  const repeat = info.can_repeat === true ? repeatFromSession(info.repeat_mode) : null;
  return shuffle === null && repeat === null ? null : { shuffle, repeat };
}

const sessionOf = (info: NowPlayingInfo | null) => info?.session_key || info?.source_app_id || '';

/** How long a command may hold up the next one for its session before that one goes anyway (a call that never answers). */
export const PC_CHAIN_WAIT_MS = 5_000;

/** The last command sent to each session: the next one waits for it, so the app gets them in the order they were pressed. */
const chains = new Map<string, Promise<void>>();

/** Runs `run` once every command sent before it to `session` has answered (or waited `PC_CHAIN_WAIT_MS`). */
function inOrder<T>(session: string, run: () => Promise<T>): Promise<T> {
  const before = chains.get(session) ?? Promise.resolve();
  const waited = new Promise<void>((resolve) => {
    const id = setTimeout(resolve, PC_CHAIN_WAIT_MS);
    const done = () => {
      clearTimeout(id);
      resolve();
    };
    before.then(done, done);
  });
  const mine = waited.then(run);
  const tail = mine.then(
    () => undefined,
    () => undefined,
  );
  chains.set(session, tail);
  void tail.then(() => {
    if (chains.get(session) === tail) chains.delete(session);
  });
  return mine;
}

/** Tests only: forget the order of commands. */
export function resetPcChains(): void {
  chains.clear();
}

interface Press {
  session: string;
  modes: PcModes;
  /** `Date.now()` when it was sent. */
  at: number;
  /** A read sent at or after this ends the hold: set once the command answered, at least `PC_SETTLE_MS` after the press. */
  releaseFrom: number;
  failed: boolean;
  /** The hold this press replaced, while that one still held: put back if this one fails. */
  prev: Press | null;
}

/** Whether `h` still holds for `session`: no read sent once it settled has come in yet. */
const holds = (h: Press | null, session: string, sentAt: number): h is Press => !!h && h.session === session && sentAt < h.releaseFrom;

/**
 * Shuffle and repeat of the outside app the top player shows (the Windows media session), while `active`. Read from the
 * shared now playing poll (`info`, from the poll sent at `sentAt`). A press shows its state at once and sends it to that
 * very session, after any command still on its way there. Only a read sent once the command answered and `PC_SETTLE_MS`
 * passed can replace it (a read sent earlier, however late it arrives, may hold the old state); that read is asked for then.
 * A failed send puts back the hold that press replaced (or what the session reported). An older press's answer does nothing
 * once a newer one was sent.
 */
export function usePcModes(info: NowPlayingInfo | null, sentAt: number, active: boolean) {
  const hold = useRef<Press | null>(null);
  const [, redraw] = useState(0);
  const live = useRef(true);
  const confirm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  /** Shows `p` (or nothing held) and, once its command answered, asks for the read that confirms it. */
  const setHold = useCallback((p: Press | null) => {
    hold.current = p;
    clearTimeout(confirm.current);
    if (p && Number.isFinite(p.releaseFrom)) {
      confirm.current = setTimeout(() => {
        if (live.current && hold.current === p) void refreshNowPlaying();
      }, Math.max(0, p.releaseFrom - Date.now()));
    }
    redraw((n) => n + 1);
  }, []);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      clearTimeout(confirm.current);
    };
  }, []);

  useEffect(() => {
    // Hidden: a press made while shown does not hold back what the session reports once they show again.
    if (!active) setHold(null);
  }, [active, setHold]);

  const reported = active ? sessionModes(info) : null;
  const p = hold.current;
  const held = holds(p, sessionOf(info), sentAt) ? p.modes : null;
  const modes: PcModes | null =
    reported && held
      ? {
          shuffle: reported.shuffle !== null && held.shuffle !== null ? held.shuffle : reported.shuffle,
          repeat: reported.repeat !== null && held.repeat !== null ? held.repeat : reported.repeat,
        }
      : reported;

  const send = useCallback(
    (next: PcModes, call: (target: ReturnType<typeof mediaTarget>) => Promise<unknown>) => {
      const session = sessionOf(info);
      const cur = hold.current;
      const press: Press = { session, modes: next, at: Date.now(), releaseFrom: Infinity, failed: false, prev: holds(cur, session, sentAt) ? cur : null };
      setHold(press);
      const target = mediaTarget(info);
      inOrder(session, () => call(target)).then(
        () => {
          press.releaseFrom = Math.max(Date.now(), press.at + PC_SETTLE_MS);
          if (live.current && hold.current === press) setHold(press);
        },
        () => {
          press.failed = true;
          if (!live.current || hold.current !== press) return;
          let back = press.prev;
          while (back && back.failed) back = back.prev;
          setHold(back);
        },
      );
    },
    [info, sentAt, setHold],
  );

  const setShuffle = useCallback(
    (on: boolean) => {
      if (!modes || modes.shuffle === null) return;
      send({ ...modes, shuffle: on }, (target) => invoke('media_toggle_shuffle', { on, ...target }));
    },
    [modes, send],
  );
  const setRepeat = useCallback(
    (repeat: RepeatMode) => {
      if (!modes || modes.repeat === null) return;
      send({ ...modes, repeat }, (target) => invoke('media_set_repeat_mode', { mode: REPEAT_TO_SESSION[repeat], ...target }));
    },
    [modes, send],
  );
  return { modes, setShuffle, setRepeat };
}
