import { useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import { READ_LIMIT_MS } from './model';
import { aheadOf, currentAhead, type Ahead } from './nextDayModel';
import type { QuietRead } from './useMeet';

/**
 * The next day that has meetings, up to 7 days ahead. Read once after each quiet read (at the normal pace, every calendar
 * answering in full, no meeting in the next 24 hours) while Meet shows (`on`), and never otherwise. An answer lives only as
 * long as its base: it goes when a later read is not quiet, when an account signs in or out, and when the accounts change.
 * Null until a complete answer, and again after a failed or partly failed one, so Meet then shows what it showed before
 * this read existed. Memory only.
 */
export function useNextDay(quiet: QuietRead | null, on: boolean, now: number): Ahead | null {
  const [held, setHeld] = useState<{ ahead: Ahead; accounts: string } | null>(null);
  const run = useRef(0);
  const onRef = useRef(on);
  onRef.current = on;
  useEffect(() => {
    const mine = ++run.current;
    if (!quiet) return setHeld(null);
    // Hidden by the time it would start: the normal read made on return asks again.
    if (!onRef.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const take = (a: Ahead | null) => {
      clearTimeout(timer);
      if (run.current !== mine) return;
      run.current += 1;
      setHeld(a && { ahead: a, accounts: quiet.accounts });
    };
    timer = setTimeout(() => take(null), READ_LIMIT_MS);
    invoke<unknown>('wall2_meet_ahead').then(
      (raw) => take(aheadOf(raw, Date.now())),
      () => take(null),
    );
    return () => {
      clearTimeout(timer);
      if (run.current === mine) run.current += 1;
    };
  }, [quiet]);
  if (!quiet || !held || held.accounts !== quiet.accounts) return null;
  // The clock of the page may be a tick behind the answer.
  return currentAhead(held.ahead, Math.max(now, held.ahead.at));
}
