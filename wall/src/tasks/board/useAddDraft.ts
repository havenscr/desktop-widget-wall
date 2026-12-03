import { useCallback, useEffect, useRef, useState } from 'react';
import { laneTitle } from './AddBar';
import type { AddDue } from './addTask';
import { willShow, type BoardView, type LaneId } from './model';

/**
 * The quick add draft and its one write, held above the bar so closing the bar never loses either.
 * A ref guards the send (two submits before a render send once). A write that settles while the bar is
 * closed still clears the draft and announces (success) or keeps the draft and holds the reason for the
 * next open (failure).
 */
export function useAddDraft({
  add,
  view,
  find,
}: {
  add: (title: string, lane: LaneId, due: AddDue) => Promise<void>;
  view: BoardView;
  find: string;
}) {
  const [text, setTextState] = useState('');
  const [lane, setLaneState] = useState<LaneId>('q4');
  const [due, setDueState] = useState<AddDue>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const sending = useRef(false);
  const mounted = useRef(true);
  const latest = useRef({ view, find });
  latest.current = { view, find };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const clearError = useCallback(() => setError(null), []);
  const setText = useCallback((v: string) => (setTextState(v), setError(null)), []);
  const setLane = useCallback((v: LaneId) => (setLaneState(v), setError(null)), []);
  const setDue = useCallback((v: AddDue) => (setDueState(v), setError(null)), []);

  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const sent = { text, lane, due };
    try {
      await add(sent.text, sent.lane, sent.due);
    } catch (e) {
      sending.current = false;
      if (!mounted.current) return;
      setError(e instanceof Error && e.message !== '' ? e.message : 'Could not add the task');
      setBusy(false);
      return;
    }
    sending.current = false;
    if (!mounted.current) return;
    setTextState('');
    const { view: v, find: f } = latest.current;
    const where = laneTitle(sent.lane) + (willShow(sent.text, sent.due, v, f) ? '' : ' (not in this view)');
    // The trailing period flips each time, so the same words twice still change the text and are announced twice.
    setNote((cur) => `Added to ${where}${cur.endsWith('.') ? '' : '.'}`);
    setBusy(false);
  }, [add, text, lane, due]);

  return { text, setText, lane, setLane, due, setDue, busy, error, clearError, note, send };
}
