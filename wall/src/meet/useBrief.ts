import { useCallback, useEffect, useRef, useState } from 'react';
import { readBrief, type BriefError, type BriefOut } from '../bridge/meetBrief';
import { useAwake } from '../onair/useNow';
import { useBriefKeySignal } from './briefKeySignal';
import { usePlaceStore } from '../state/places';

/** While the box is still building the brief: how often to ask again, and for how long. */
export const BUILDING_RETRY_MS = 20_000;
export const BUILDING_GIVE_UP_MS = 5 * 60_000;
/** A ready brief is read again this often while Meet shows. */
export const READY_REREAD_MS = 10 * 60_000;

const WORDS: BriefError[] = ['not-configured', 'invalid-config', 'not-set-up', 'forbidden', 'gone', 'failed'];
const asWord = (e: unknown): BriefError => (typeof e === 'string' && (WORDS as string[]).includes(e) ? (e as BriefError) : 'failed');

export interface BriefRead {
  out: BriefOut | null;
  err: BriefError | null;
  /** The box stopped building the brief and it never came up; the island offers Retry. */
  gaveUp: boolean;
  /** A key is set and the first read has not answered yet (the card must not guess `off` from the empty start). */
  loading: boolean;
  /** Read again now (the Retry button). */
  retry: () => void;
}

/**
 * The brief for the hero meeting's key. Reads on a change of meeting, then follows the rules above; nothing is read while the
 * page is hidden, the display is off or Meet is not the place on screen. The answer lives in component memory only: no storage, no log.
 * `same` names the meeting (its `occurrenceKey`); `key` is the action key the native side renews on every read, so a renewed
 * key for the same meeting keeps the brief and its timers, and only the next read uses the new key. `same` defaults to `key`.
 * `preview` is for a row that shows a line of the brief and opens nothing in it.
 */
export function useBrief(key: string | null, same: string | null = key, preview = false): BriefRead {
  const awake = useAwake();
  const onMeet = usePlaceStore((s) => s.active === 'meet');
  const [state, setState] = useState<{ same: string | null; out: BriefOut | null; err: BriefError | null; gaveUp: boolean }>({ same, out: null, err: null, gaveUp: false });
  // The newest action key, read when a read starts; a renewed key alone never restarts the reads.
  const keyRef = useRef(key);
  keyRef.current = key;
  const [again, setAgain] = useState(0);
  const keyChanges = useBriefKeySignal((x) => x.n);
  const retry = useCallback(() => setAgain((n) => n + 1), []);
  const firstAt = useRef<{ key: string | null; at: number }>({ key: null, at: 0 });
  const live = awake && onMeet;

  // Only the key's presence restarts the reads; a renewed key of the same meeting does not.
  const hasKey = key !== null;
  useEffect(() => {
    if (!same || !hasKey || !live) return;
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (firstAt.current.key !== same || again > 0 || keyChanges > 0) firstAt.current = { key: same, at: Date.now() };
    const run = () => {
      const now = keyRef.current;
      if (!now) return;
      readBrief(now, preview).then(
        (out) => {
          if (dead) return;
          let gaveUp = false;
          if (out.state === 'building') {
            if (Date.now() - firstAt.current.at < BUILDING_GIVE_UP_MS) timer = setTimeout(run, BUILDING_RETRY_MS);
            else gaveUp = true;
          }
          setState({ same, out, err: null, gaveUp });
          if (out.state !== 'building') timer = setTimeout(run, READY_REREAD_MS);
        },
        (e) => {
          if (dead) return;
          const err = asWord(e);
          // A failed re-read keeps the last good brief of the same meeting; any other word means the setup changed.
          setState((prev) => ({ same, out: err === 'failed' && prev.same === same && prev.out && prev.out.state !== 'building' ? prev.out : null, err, gaveUp: false }));
          if (err !== 'failed') timer = setTimeout(run, READY_REREAD_MS);
        },
      );
    };
    run();
    return () => {
      dead = true;
      if (timer) clearTimeout(timer);
    };
  }, [same, hasKey, live, again, keyChanges, preview]);

  // An answer belongs to its meeting; another meeting starts empty.
  if (state.same !== same) return { out: null, err: null, gaveUp: false, loading: key !== null, retry };
  return { out: key ? state.out : null, err: key ? state.err : null, gaveUp: key ? state.gaveUp : false, loading: key !== null && state.out === null && state.err === null, retry };
}
