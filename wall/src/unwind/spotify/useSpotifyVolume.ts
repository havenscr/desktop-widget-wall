import { useCallback, useEffect, useRef, useState } from 'react';
import { spotify, type SpotifyPlayback } from '../../music/spotify';
import { useVisible } from '../../ui/useVisible';

/** How often Spotify's own volume is read while the slider follows it. */
export const SPOTIFY_VOLUME_POLL_MS = 5_000;
/** A level is sent this long after the last move, and the last value is always sent. */
export const SPOTIFY_VOLUME_SEND_MS = 300;
/** After a send, reads that still show the old level do not pull the slider back for this long. */
export const SPOTIFY_VOLUME_HOLD_MS = 3_000;

/**
 * What Spotify's player offers the slider:
 * `none` nothing plays in Spotify (the slider stays with the video),
 * `here` it plays on this computer and takes a level,
 * `elsewhere` it plays on another device (a speaker, a phone, another computer) and is left alone,
 * `fixed` it plays here but the player reports that it takes no volume.
 */
export type SpotifySound = { kind: 'none' } | { kind: 'here'; level: number } | { kind: 'elsewhere'; name: string } | { kind: 'fixed'; name: string };

export function soundOf(p: SpotifyPlayback | null | undefined): SpotifySound {
  if (!p || p.playing !== true || !p.device) return { kind: 'none' };
  if (p.device.kind.toLowerCase() !== 'computer') return { kind: 'elsewhere', name: p.device.name };
  if (p.device.supportsVolume === false) return { kind: 'fixed', name: p.device.name };
  const v = p.device.volume;
  return { kind: 'here', level: typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : 0 };
}

/**
 * Spotify's own playback volume for the slider. Reads `playback` while `active` and the page shows. `set` moves the shown level
 * at once and sends `wall2_spotify_volume` about 300 ms after the last move, always the final value. A failed send lets the
 * next read put the real level back.
 */
export function useSpotifyVolume(active: boolean) {
  const visible = useVisible();
  const [sound, setSound] = useState<SpotifySound>({ kind: 'none' });
  const [shown, setShown] = useState<number | null>(null);
  const holdUntil = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<number | null>(null);
  const mounted = useRef(true);

  const send = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const level = pending.current;
    pending.current = null;
    if (level === null) return;
    holdUntil.current = Date.now() + SPOTIFY_VOLUME_HOLD_MS;
    spotify.volume(level).catch(() => {
      holdUntil.current = 0;
      if (mounted.current) setShown(null);
    });
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      send();
    };
  }, [send]);

  useEffect(() => {
    if (!active || !visible) return;
    let live = true;
    const read = () => {
      spotify.playback().then(
        (p) => {
          if (!live) return;
          setSound(soundOf(p));
          if (Date.now() >= holdUntil.current && pending.current === null) setShown(null);
        },
        () => live && setSound({ kind: 'none' }),
      );
    };
    read();
    const id = setInterval(read, SPOTIFY_VOLUME_POLL_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [active, visible]);

  const set = useCallback(
    (v: number) => {
      const level = Math.min(100, Math.max(0, Math.round(v)));
      setShown(level);
      pending.current = level;
      clearTimeout(timer.current);
      timer.current = setTimeout(send, SPOTIFY_VOLUME_SEND_MS);
    },
    [send],
  );

  const here = active ? sound : ({ kind: 'none' } as SpotifySound);
  return { sound: here, level: here.kind === 'here' ? (shown ?? here.level) : 0, set };
}
