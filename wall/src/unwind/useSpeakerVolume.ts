import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import { loudAsk, pcSpeaker } from '../home/pcSpeaker';
import { NEEDS_CONFIRM, needsConfirm } from '../home/soundModel';
import { useSonos } from '../home/useSonos';

/** After a move, a read does not pull the slider back for this long (the speaker needs a moment to report it). */
export const SPEAKER_HOLD_MS = 1500;
/** How long after the last arrow key the level is sent. */
export const SPEAKER_KEY_MS = 400;
/** The level a muted speaker comes back to when no earlier level is known. */
const BACK_LEVEL = 20;

export interface SpeakerConfirm {
  text: string;
  yes: string;
  go: () => void;
  cancel: () => void;
}

/**
 * The Sonos speaker that plays the PC, while one does: its name and level, and the moves that set it.
 * Null otherwise, and the slider goes back to the video or the app. Reads come from `useSonos`, the one
 * poll the Home Sound block uses too. A level is sent when the slider is let go (never while dragging),
 * to that speaker only, with the same `wall2_sonos_volume` call Home's speaker row makes; above 40 it asks first.
 */
export function useSpeakerVolume() {
  const { summary, stale, refresh } = useSonos();
  const sp = stale ? null : pcSpeaker(summary);
  const name = sp?.name ?? null;
  const read = sp?.volume ?? 0;
  const [shown, setShown] = useState(read);
  const [confirm, setConfirm] = useState<SpeakerConfirm | null>(null);
  const latest = useRef(read);
  /** The level the speaker is at as far as this screen knows: the last read, or the last level sent. */
  const sent = useRef(read);
  const heldUntil = useRef(0);
  const dirty = useRef(false);
  const lastLevel = useRef(0);
  const keyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(true);
  const readRef = useRef(read);
  readRef.current = read;
  const nameRef = useRef(name);
  nameRef.current = name;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(keyTimer.current);
    };
  }, []);

  // A new read moves the slider, unless a move is under way or just made. A different speaker starts fresh.
  useEffect(() => {
    setConfirm(null);
    dirty.current = false;
    heldUntil.current = 0;
    lastLevel.current = 0;
  }, [name]);
  useEffect(() => {
    if (dirty.current || Date.now() < heldUntil.current) return;
    latest.current = read;
    sent.current = read;
    setShown(read);
  }, [read, summary, name]);
  useEffect(() => {
    if (read > 0) lastLevel.current = read;
  }, [read]);

  const revert = useCallback(() => {
    dirty.current = false;
    latest.current = sent.current;
    setShown(sent.current);
    setConfirm(null);
  }, []);

  const send = useCallback(
    async (level: number, confirmed: boolean) => {
      const who = nameRef.current;
      if (!who) return;
      setConfirm(null);
      const previous = sent.current;
      sent.current = level;
      const target = { kind: 'speaker', id: who };
      try {
        await invoke('wall2_sonos_volume', confirmed ? { target, level, confirm: true } : { target, level });
        if (!mounted.current) return;
        dirty.current = false;
        heldUntil.current = Date.now() + SPEAKER_HOLD_MS;
        void refresh();
        setTimeout(() => mounted.current && void refresh(), SPEAKER_HOLD_MS);
      } catch (e) {
        if (!mounted.current) return;
        const text = e instanceof Error ? e.message : String(e);
        if (text === NEEDS_CONFIRM) {
          sent.current = previous;
          setConfirm({ text: loudAsk(who, level), yes: `Set ${level}`, go: () => void send(level, true), cancel: revert });
        } else {
          sent.current = previous;
          revert();
          void refresh();
        }
      }
    },
    [refresh, revert],
  );

  /** Send the level the slider shows, asking first when it is above 40. */
  const commit = useCallback(
    (level = latest.current) => {
      clearTimeout(keyTimer.current);
      const who = nameRef.current;
      if (!who) return;
      if (level === sent.current) {
        dirty.current = false;
        return;
      }
      if (needsConfirm([level])) {
        setConfirm({ text: loudAsk(who, level), yes: `Set ${level}`, go: () => void send(level, true), cancel: revert });
        return;
      }
      void send(level, false);
    },
    [send, revert],
  );

  /** The slider moved: show it, send nothing yet. */
  const move = useCallback((v: number) => {
    dirty.current = true;
    latest.current = v;
    setShown(v);
    setConfirm(null);
  }, []);

  /** Arrow keys: send once they settle. */
  const settle = useCallback(() => {
    clearTimeout(keyTimer.current);
    keyTimer.current = setTimeout(() => commit(), SPEAKER_KEY_MS);
  }, [commit]);

  const toggle = useCallback(() => {
    const now = latest.current;
    const next = now > 0 ? 0 : lastLevel.current || BACK_LEVEL;
    if (now > 0) lastLevel.current = now;
    dirty.current = true;
    latest.current = next;
    setShown(next);
    commit(next);
  }, [commit]);

  if (!sp || !name) return null;
  return { name, level: shown, confirm, move, commit, settle, toggle };
}
