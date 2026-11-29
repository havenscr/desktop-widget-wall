import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import { loudAsk, pcSpeaker } from '../home/pcSpeaker';
import { NEEDS_CONFIRM, needsConfirm } from '../home/soundModel';
import { useSonos } from '../home/useSonos';

/** After a level is sent, reads that still show the old level do not pull the slider back for this long. */
export const SPEAKER_HOLD_MS = 3000;
/** A gesture with no input for this long no longer holds the slider, so a lost pointer event can never stick it. */
export const SPEAKER_GESTURE_MS = 5000;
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
 *
 * Writes: each send has a number and only the newest send's answer counts, so a slow earlier send that
 * fails late cannot put the slider back. Until a read shows the level last sent (or the hold ends) reads
 * do not move the slider. A gesture belongs to the speaker it began on: if that speaker is gone, it ends
 * without sending.
 */
export function useSpeakerVolume() {
  const { summary, stale, refresh } = useSonos();
  const sp = stale ? null : pcSpeaker(summary);
  const name = sp?.name ?? null;
  const read = sp?.volume ?? 0;
  const [shown, setShown] = useState(read);
  const [confirm, setConfirm] = useState<SpeakerConfirm | null>(null);
  const confirmLevel = useRef<number | null>(null);
  const latest = useRef(read);
  /** The level the speaker is at as far as this screen knows: the last read, or the last level sent. */
  const sent = useRef(read);
  /** The last level the speaker is known to be at: a read, or a send that answered. */
  const confirmed = useRef(read);
  /** Until this time (ms), reads that disagree with `sent`, or that come while a move is unsent, are ignored. */
  const holdUntil = useRef(0);
  const request = useRef(0);
  const lastLevel = useRef(0);
  const gestureName = useRef<string | null>(null);
  const keyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const settleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(true);
  const nameRef = useRef(name);
  nameRef.current = name;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(keyTimer.current);
      clearTimeout(settleTimer.current);
    };
  }, []);

  const closeConfirm = useCallback(() => {
    confirmLevel.current = null;
    setConfirm(null);
  }, []);

  // A different speaker (or none) starts fresh: nothing from the old one carries over, and no move meant for it is sent.
  useEffect(() => {
    closeConfirm();
    clearTimeout(keyTimer.current);
    request.current += 1;
    holdUntil.current = 0;
    gestureName.current = null;
    lastLevel.current = 0;
  }, [name, closeConfirm]);

  // A read moves the slider, but not while a move is under way or just sent and the read does not show it yet.
  useEffect(() => {
    if (Date.now() < holdUntil.current && (read !== sent.current || latest.current !== sent.current)) return;
    holdUntil.current = 0;
    latest.current = read;
    sent.current = read;
    confirmed.current = read;
    setShown(read);
  }, [read, summary, name]);

  /** Put the slider back on the last level the speaker is known to be at. */
  const revert = useCallback(() => {
    clearTimeout(keyTimer.current);
    holdUntil.current = 0;
    gestureName.current = null;
    latest.current = confirmed.current;
    sent.current = confirmed.current;
    setShown(confirmed.current);
    closeConfirm();
  }, [closeConfirm]);

  const send = useCallback(
    async (who: string, level: number, confirmedByUser: boolean) => {
      if (nameRef.current !== who) return;
      closeConfirm();
      const id = ++request.current;
      const previous = sent.current;
      sent.current = level;
      holdUntil.current = Date.now() + SPEAKER_GESTURE_MS;
      const target = { kind: 'speaker', id: who };
      try {
        await invoke('wall2_sonos_volume', confirmedByUser ? { target, level, confirm: true } : { target, level });
        // A newer send, or a different speaker, has taken over: this answer says nothing about the slider.
        if (!mounted.current || id !== request.current) return;
        confirmed.current = level;
        if (level > 0) lastLevel.current = level;
        else if (previous > 0) lastLevel.current = previous;
        gestureName.current = null;
        holdUntil.current = Date.now() + SPEAKER_HOLD_MS;
        void refresh();
        clearTimeout(settleTimer.current);
        settleTimer.current = setTimeout(() => mounted.current && void refresh(), SPEAKER_HOLD_MS);
      } catch (e) {
        if (!mounted.current || id !== request.current) return;
        const text = e instanceof Error ? e.message : String(e);
        if (text === NEEDS_CONFIRM) {
          sent.current = previous;
          holdUntil.current = Date.now() + SPEAKER_GESTURE_MS;
          confirmLevel.current = level;
          setConfirm({ text: loudAsk(who, level), yes: `Set ${level}`, go: () => void send(who, level, true), cancel: revert });
        } else {
          revert();
          void refresh();
        }
      }
    },
    [refresh, revert, closeConfirm],
  );

  /** Send the level the slider shows, asking first when it is above 40. Safe to call again for the same gesture. */
  const commit = useCallback(() => {
    clearTimeout(keyTimer.current);
    const who = nameRef.current;
    const level = latest.current;
    if (!who) return;
    if (gestureName.current && gestureName.current !== who) {
      revert();
      return;
    }
    if (confirmLevel.current === level) return;
    if (level === sent.current) {
      gestureName.current = null;
      return;
    }
    if (needsConfirm([level])) {
      confirmLevel.current = level;
      setConfirm({ text: loudAsk(who, level), yes: `Set ${level}`, go: () => void send(who, level, true), cancel: revert });
      return;
    }
    void send(who, level, false);
  }, [send, revert]);

  /** The pointer went down on the slider: the gesture belongs to this speaker and holds reads off. */
  const grab = useCallback(() => {
    gestureName.current = nameRef.current;
    holdUntil.current = Date.now() + SPEAKER_GESTURE_MS;
  }, []);

  /** The slider moved: show it, send nothing yet. */
  const move = useCallback(
    (v: number) => {
      if (!gestureName.current) gestureName.current = nameRef.current;
      holdUntil.current = Date.now() + SPEAKER_GESTURE_MS;
      latest.current = v;
      setShown(v);
      closeConfirm();
    },
    [closeConfirm],
  );

  /** Arrow keys: send once they settle. */
  const settle = useCallback(() => {
    clearTimeout(keyTimer.current);
    keyTimer.current = setTimeout(() => commit(), SPEAKER_KEY_MS);
  }, [commit]);

  const toggle = useCallback(() => {
    const now = latest.current;
    const next = now > 0 ? 0 : lastLevel.current || BACK_LEVEL;
    grab();
    latest.current = next;
    setShown(next);
    closeConfirm();
    commit();
  }, [commit, grab, closeConfirm]);

  if (!sp || !name) return null;
  return { name, level: shown, confirm, move, commit, settle, toggle, grab };
}
