import { useCallback, useEffect, useRef, useState } from 'react';
import { spotify, type SpotifyPlayback, type SpotifyRepeat } from '../../music/spotify';
import { useVisible } from '../../ui/useVisible';
import type { RepeatMode } from '../PlayModeButtons';

/** How often Spotify's shuffle and repeat are read while the top player shows them. */
export const SPOTIFY_MODES_POLL_MS = 5_000;
/** How long Spotify may take to report a press: a read started sooner is dropped, and the read that confirms a press waits this long. */
export const SPOTIFY_SETTLE_MS = 1_500;

/** The wall's repeat for Spotify's: the whole list is `context`, this one is `track`. */
export const REPEAT_TO_SPOTIFY: Record<RepeatMode, SpotifyRepeat> = { off: 'off', all: 'context', one: 'track' };

export function repeatFromSpotify(r: SpotifyPlayback['repeatState'] | unknown): RepeatMode {
  return r === 'context' ? 'all' : r === 'track' ? 'one' : 'off';
}

export interface SpotifyModes {
  shuffle: boolean;
  repeat: RepeatMode;
}

/**
 * Spotify's own shuffle and repeat for the top player, read from `playback` every 5 seconds while `active` and the page
 * shows; null until a read names a song (or after one that says nothing plays). A press flips the shown state at once and
 * sends it; a failed send flips it back, and a read `SPOTIFY_SETTLE_MS` after the press is what stays. Reads started before a
 * press, or sooner than that after it (Spotify can still report its old state), are dropped, so they cannot undo it. Of two
 * quick presses the last one wins: an older press's answer does nothing once a newer one was sent.
 */
export function useSpotifyModes(active: boolean) {
  const visible = useVisible();
  const [modes, setModes] = useState<SpotifyModes | null>(null);
  /** Counts presses: a read or a failed send only lands when nothing newer happened. */
  const gen = useRef(0);
  const live = useRef(true);
  const read = useRef<() => void>(() => undefined);
  /** When the last press was sent (`Date.now()`), and the timer of the read that confirms it. */
  const pressedAt = useRef(-Infinity);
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
    gen.current += 1;
    // A press while it was shown does not hold back the first read once it shows again.
    pressedAt.current = -Infinity;
    clearTimeout(confirm.current);
    setModes(null);
  }, [active]);

  useEffect(() => {
    if (!active || !visible) return;
    let on = true;
    const once = () => {
      // Too soon after a press: Spotify may not report it yet (the press's own confirming read comes later).
      if (Date.now() - pressedAt.current < SPOTIFY_SETTLE_MS) return;
      const mine = gen.current;
      spotify.playback().then(
        (p) => {
          if (!on || mine !== gen.current) return;
          setModes(p && p.track ? { shuffle: p.shuffle === true, repeat: repeatFromSpotify(p.repeatState) } : null);
        },
        // A failed read says nothing new: the buttons keep what they show.
        () => undefined,
      );
    };
    read.current = once;
    once();
    const id = setInterval(once, SPOTIFY_MODES_POLL_MS);
    return () => {
      on = false;
      read.current = () => undefined;
      clearInterval(id);
    };
  }, [active, visible]);

  const send = useCallback((before: SpotifyModes, next: SpotifyModes, call: () => Promise<void>) => {
    gen.current += 1;
    const mine = gen.current;
    const at = Date.now();
    pressedAt.current = at;
    clearTimeout(confirm.current);
    setModes(next);
    call().then(
      () => {
        if (!live.current || mine !== gen.current) return;
        confirm.current = setTimeout(() => {
          if (live.current && mine === gen.current) read.current();
        }, Math.max(0, at + SPOTIFY_SETTLE_MS - Date.now()));
      },
      () => {
        if (live.current && mine === gen.current) setModes(before);
      },
    );
  }, []);

  const setShuffle = useCallback(
    (on: boolean) => {
      if (!modes) return;
      send(modes, { ...modes, shuffle: on }, () => spotify.shuffle(on));
    },
    [modes, send],
  );
  const setRepeat = useCallback(
    (repeat: RepeatMode) => {
      if (!modes) return;
      send(modes, { ...modes, repeat }, () => spotify.repeat(REPEAT_TO_SPOTIFY[repeat]));
    },
    [modes, send],
  );
  return { modes: active ? modes : null, setShuffle, setRepeat };
}
