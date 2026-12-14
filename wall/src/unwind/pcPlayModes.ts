import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import type { NowPlayingInfo } from '../music/model';
import { mediaTarget, refreshNowPlaying } from '../music/store';
import type { RepeatMode } from './PlayModeButtons';

/** How long an app may take to report a press: a read that arrives sooner keeps the press shown, and the read that confirms it is asked for then. */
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

interface Press {
  session: string;
  modes: PcModes;
  /** `Date.now()` when it was sent. */
  at: number;
}

/**
 * Shuffle and repeat of the outside app the top player shows (the Windows media session), while `active`. Read from the
 * shared now playing poll (`info`, which arrived at `readAt`). A press shows its state at once and sends it to that very
 * session; reads that arrive sooner than `PC_SETTLE_MS` after it cannot undo it, a failed send puts back what the session
 * reported, and the read that confirms it (asked for once that time has passed) is what stays. Of two quick presses the last
 * one wins: an older press's answer does nothing once a newer one was sent.
 */
export function usePcModes(info: NowPlayingInfo | null, readAt: number, active: boolean) {
  const [press, setPress] = useState<Press | null>(null);
  /** Counts presses: an answer only lands when nothing newer happened. */
  const gen = useRef(0);
  const live = useRef(true);
  const confirm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      clearTimeout(confirm.current);
    };
  }, []);

  useEffect(() => {
    if (active) return;
    // Hidden: a press made while shown does not hold back what the session reports once they show again.
    gen.current += 1;
    clearTimeout(confirm.current);
    setPress(null);
  }, [active]);

  const reported = active ? sessionModes(info) : null;
  // A press holds for the session it was made on, until a read that arrived after it settled.
  const held = press && press.session === sessionOf(info) && readAt < press.at + PC_SETTLE_MS ? press.modes : null;
  const modes: PcModes | null =
    reported && held
      ? {
          shuffle: reported.shuffle !== null && held.shuffle !== null ? held.shuffle : reported.shuffle,
          repeat: reported.repeat !== null && held.repeat !== null ? held.repeat : reported.repeat,
        }
      : reported;

  const send = useCallback(
    (next: PcModes, call: (target: ReturnType<typeof mediaTarget>) => Promise<unknown>) => {
      gen.current += 1;
      const mine = gen.current;
      const at = Date.now();
      clearTimeout(confirm.current);
      setPress({ session: sessionOf(info), modes: next, at });
      call(mediaTarget(info)).then(
        () => {
          if (!live.current || mine !== gen.current) return;
          confirm.current = setTimeout(() => {
            if (live.current && mine === gen.current) void refreshNowPlaying();
          }, Math.max(0, at + PC_SETTLE_MS - Date.now()));
        },
        () => {
          if (live.current && mine === gen.current) setPress(null);
        },
      );
    },
    [info],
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
