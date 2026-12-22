import { useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import { READ_LIMIT_MS } from './model';
import { aheadOf, currentAhead, type Ahead } from './nextDayModel';

/**
 * The next day that has meetings, up to 7 days ahead. Read once after each normal read that found every calendar answering
 * and no meeting in the next 24 hours (`quietReads`), and never otherwise. Null until a complete answer, and again after a
 * failed or partly failed one, so Meet then shows what it showed before this read existed. Memory only.
 */
export function useNextDay(quietReads: number, now: number): Ahead | null {
  const [ahead, setAhead] = useState<Ahead | null>(null);
  const run = useRef(0);
  useEffect(() => {
    if (quietReads === 0) return;
    const mine = ++run.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const take = (a: Ahead | null) => {
      clearTimeout(timer);
      if (run.current !== mine) return;
      run.current += 1;
      setAhead(a);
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
  }, [quietReads]);
  // The clock of the page may be a tick behind the answer.
  return currentAhead(ahead, Math.max(now, ahead?.at ?? 0));
}
