import { useCallback, useEffect, useRef, useState } from 'react';
import { spotify, type SpotifyPlayback, type SpotifyRepeat } from '../../music/spotify';
import { useVisible } from '../../ui/useVisible';
import type { RepeatMode } from '../PlayModeButtons';

/** How often Spotify's shuffle and repeat are read while the top player shows them. */
export const SPOTIFY_MODES_POLL_MS = 5_000;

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
 * sends it; a failed send flips it back, and the next read started after the press is what stays. Reads started before a
 * press are dropped, so an answer on its way cannot undo it.
 */
export function useSpotifyModes(active: boolean) {
  const visible = useVisible();
  const [modes, setModes] = useState<SpotifyModes | null>(null);
  /** Counts presses: a read or a failed send only lands when nothing newer happened. */
  const gen = useRef(0);
  const live = useRef(true);
  const read = useRef<() => void>(() => undefined);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    if (active) return;
    gen.current += 1;
    setModes(null);
  }, [active]);

  useEffect(() => {
    if (!active || !visible) return;
    let on = true;
    const once = () => {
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
    setModes(next);
    call().then(
      () => {
        if (live.current && mine === gen.current) read.current();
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
