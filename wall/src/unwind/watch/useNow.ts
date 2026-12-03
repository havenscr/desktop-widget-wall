import { useEffect, useState } from 'react';

const HOUR_MS = 3_600_000;

/** Milliseconds until the next local midnight (at least 1 s, so a timer never fires twice for one midnight). */
function untilMidnight(now: number): number {
  const d = new Date(now);
  return Math.max(1000, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - now);
}

/**
 * The current time, read once per render and refreshed at least hourly and at local midnight, so the saved dates on an
 * always-on wall never go stale ("saved today" turns "saved 1d ago" at midnight).
 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(() => {
        setNow(Date.now());
        arm();
      }, Math.min(HOUR_MS, untilMidnight(Date.now())));
    };
    arm();
    return () => clearTimeout(timer);
  }, []);
  return now;
}
