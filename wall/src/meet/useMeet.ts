import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import { usePlaceStore } from '../state/places';
import { useVisible } from '../ui/useVisible';
import { refreshMeetingFeed } from '../work/useNextMeeting';
import {
  FAST_RETRY_MS,
  INVALID_CONFIG,
  NOT_CONFIGURED,
  READ_LIMIT_MS,
  REFRESH_MS,
  TICK_MS,
  TIMED_OUT,
  allRead,
  needsSignIn,
  nextMeeting,
  signInMessage,
  type MeetAccount,
  type MeetData,
  type Meeting,
} from './model';

export type MeetStatus = 'loading' | 'ready' | 'unconfigured' | 'invalid' | 'error';

export interface MeetState {
  status: MeetStatus;
  data: MeetData | null;
  /** Time of the last complete good read, or null. */
  lastOk: number | null;
  /** The list holds meetings kept from an earlier read (an account was unavailable). */
  stale: boolean;
  /**
   * The last known meetings of the accounts whose read FAILED (unavailable), and the oldest time
   * any of them was read; null when no failed account has a known meeting. Never holds an
   * account that is signed out or needs sign-in.
   */
  lastKnown: { meetings: Meeting[]; at: number } | null;
  /** When each account last answered (or failed to), by id. */
  tried: Record<string, number>;
  /** When the next fast retry runs, or null when none is scheduled. */
  retryAt: number | null;
  /** When the next normal poll runs, or null while Meet is not polling. */
  pollAt: number | null;
  /** The newest read at the normal pace, when it found every calendar answering in full and no meeting; null after any other. */
  quiet: QuietRead | null;
  now: number;
  /** Account id while a sign-in is waiting for the browser. */
  signingIn: string | null;
  notice: string | null;
  signIn: (id: string) => void;
  cancelSignIn: () => void;
  signOut: (id: string) => void;
  refresh: () => void;
  join: (key: string) => void;
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The promise's answer, or a rejection with `timeout` after `ms`. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      },
    );
  });
}

/** One quiet read: its number, and the accounts it answered for. */
export interface QuietRead {
  n: number;
  accounts: string;
}

/** Fired after a sign-in or sign-out, so every other reader of the accounts reads again. */
const CHANGED = 'wall2-meet-changed';

/**
 * Reads the next meetings when Meet opens, then every 5 minutes while Meet is the active
 * place and the page is visible. The countdown ticks from the last list every 30 seconds
 * without calling the native side. A failed read keeps the last good list.
 */
export function useMeet(always = false): MeetState {
  const visible = useVisible();
  const placeActive = usePlaceStore((s) => s.active === 'meet');
  // The Tools drawer reads the accounts on any place (`always`); Meet itself only while it is open.
  const active = placeActive || always;
  const on = visible && active;
  const self = useRef({});
  const [status, setStatus] = useState<MeetStatus>('loading');
  const [data, setData] = useState<MeetData | null>(null);
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [stale, setStale] = useState(false);
  const [known, setKnown] = useState<Record<string, { meetings: Meeting[]; at: number }>>({});
  const [pollAt, setPollAt] = useState<number | null>(null);
  const [tried, setTried] = useState<Record<string, number>>({});
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mounted = useRef(false);
  const [quiet, setQuiet] = useState<QuietRead | null>(null);
  const quietN = useRef(0);
  /** Moves on when an account signs in or out, so a read that began before it can not say the calendars are empty. */
  const accountsEpoch = useRef(0);
  const inFlight = useRef(false);
  /** A read other than a fast retry was asked for, so the read that serves it may count as a quiet one. */
  const normalAsked = useRef(false);
  const queued = useRef(false);
  const signingRef = useRef<string | null>(null);
  const onRef = useRef(false);
  const fastStep = useRef(0);
  const fastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const seqRef = useRef(0);
  /** Accounts that did not answer in time or failed outright, shown instead of "checking". */
  const overrides = useRef<Record<string, MeetAccount>>({});
  const refreshRef = useRef<(fast?: boolean) => Promise<void>>(async () => undefined);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // After a read that left an account unavailable, read again after 30 s, then 60 s, then
  // leave it to the normal 5 minute poll. A read with nothing unavailable resets the steps.
  const planFastRetry = useCallback((unavailable: boolean) => {
    clearTimeout(fastTimer.current);
    fastTimer.current = undefined;
    setRetryAt(null);
    if (!unavailable) {
      fastStep.current = 0;
      return;
    }
    const delay = FAST_RETRY_MS[fastStep.current];
    if (delay === undefined || !onRef.current || !mounted.current) return;
    setRetryAt(Date.now() + delay);
    // Only the timer moves the step on, so a manual Try again never uses up the fast retries.
    fastTimer.current = setTimeout(() => {
      fastStep.current += 1;
      setRetryAt(null);
      void refreshRef.current(true);
    }, delay);
  }, []);

  // The accounts come back at once (peek), then each account is asked on its own and shown
  // the moment it answers. An answer older than one already shown is dropped. Nothing waits
  // longer than READ_LIMIT_MS: an account that has not answered by then shows as not
  // answering, with the time of the try; if its answer arrives later it corrects the row at
  // once. The stale flag and the last good time come only from answers that were applied.
  const readOnce = useCallback(async () => {
    const cur: { shown: MeetData | null; stale: boolean; whole: boolean } = { shown: null, stale: false, whole: false };
    const epoch = accountsEpoch.current;
    const normal = normalAsked.current;
    normalAsked.current = false;
    /** Apply an answer unless a newer one is already shown. `answered` is the account it answers for. */
    const show = (next: MeetData, answered?: string): boolean => {
      if (typeof next.seq === 'number') {
        if (next.seq <= seqRef.current) return false;
        seqRef.current = next.seq;
      }
      if (answered) delete overrides.current[answered];
      const accounts = (next.accounts ?? []).map((a) => overrides.current[a.id] ?? a);
      cur.shown = { accounts, meetings: next.meetings ?? [] };
      cur.stale = next.stale === true;
      cur.whole = next.whole === true;
      setData(cur.shown);
      setStatus('ready');
      setStale(cur.stale);
      const at = Date.now();
      const list = cur.shown.meetings;
      setKnown((k) => {
        const out: Record<string, { meetings: Meeting[]; at: number }> = {};
        for (const a of accounts) {
          if (a.state === 'ok') out[a.id] = { meetings: list.filter((x) => x.accountId === a.id), at };
          else if (!needsSignIn(a.state) && k[a.id]) out[a.id] = k[a.id];
        }
        return out;
      });
      return true;
    };
    const markFailed = (a: MeetAccount, reason?: string) => {
      overrides.current[a.id] = { id: a.id, label: a.label, state: 'unavailable', ...(reason ? { reason } : {}) };
      setTried((t) => ({ ...t, [a.id]: Date.now() }));
      const base = cur.shown;
      if (base) {
        cur.shown = { ...base, accounts: base.accounts.map((x) => overrides.current[x.id] ?? x) };
        setData(cur.shown);
      }
    };
    try {
      const first = await within(invoke<MeetData>('wall2_meet_next', { peek: true }), READ_LIMIT_MS);
      if (!mounted.current) return;
      overrides.current = {};
      show(first);
      const accounts = first?.accounts ?? [];
      await Promise.all(
        accounts.map(async (a) => {
          const asked = invoke<MeetData>('wall2_meet_next', { only: a.id });
          try {
            const r = await within(asked, READ_LIMIT_MS);
            if (!mounted.current) return;
            setTried((t) => ({ ...t, [a.id]: Date.now() }));
            show(r, a.id);
          } catch (e) {
            if (!mounted.current) return;
            const timedOut = text(e) === 'timeout';
            markFailed(a, timedOut ? TIMED_OUT : undefined);
            if (timedOut) {
              // A late answer corrects the row at once, if nothing newer has been shown.
              asked.then(
                (late) => {
                  if (!mounted.current || !show(late, a.id)) return;
                  setTried((t) => ({ ...t, [a.id]: Date.now() }));
                  if (!cur.stale && late.accounts?.some((x) => x.state === 'ok')) setLastOk(Date.now());
                },
                () => undefined,
              );
            }
          }
        }),
      );
      if (!mounted.current) return;
      const done = cur.shown;
      planFastRetry((done?.accounts ?? []).some((x) => x.state === 'unavailable'));
      if (!cur.stale && done?.accounts.some((x) => x.state === 'ok')) setLastOk(Date.now());
      const empty = !!done && !cur.stale && cur.whole && epoch === accountsEpoch.current && allRead(done.accounts) && !nextMeeting(done.meetings, Date.now());
      // Anything else ends what an earlier quiet read said. A fast retry never starts one, and neither does a read that
      // ended behind a hidden page: the read made on return does.
      if (!empty) setQuiet(null);
      else if (normal && onRef.current) setQuiet({ n: ++quietN.current, accounts: done.accounts.map((a) => a.id).join('|') });
    } catch (e) {
      if (!mounted.current) return;
      setQuiet(null);
      const t = text(e);
      if (t === NOT_CONFIGURED) setStatus('unconfigured');
      else if (t === INVALID_CONFIG) setStatus('invalid');
      else setStatus('error');
    }
  }, [planFastRetry]);

  // One read at a time. A read requested while one runs queues a single re-run, so a
  // request made right after sign-in is never dropped.
  const refresh = useCallback(async (fast = false) => {
    if (!fast) normalAsked.current = true;
    if (inFlight.current) {
      queued.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        queued.current = false;
        await readOnce();
      } while (queued.current && mounted.current);
    } finally {
      inFlight.current = false;
      if (mounted.current) setNow(Date.now());
    }
  }, [readOnce]);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    onRef.current = on;
    if (!on) return;
    fastStep.current = 0;
    void refresh();
    let due = Date.now() + REFRESH_MS;
    setPollAt(due);
    const poll = setInterval(() => {
      due += REFRESH_MS;
      setPollAt(due);
      void refresh();
    }, REFRESH_MS);
    const tick = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => {
      setPollAt(null);
      clearInterval(poll);
      clearInterval(tick);
      clearTimeout(fastTimer.current);
      fastTimer.current = undefined;
    };
  }, [on, refresh]);

  // Leaving Meet (or the window) during a sign-in ends the wait, so the native side is not
  // left busy for five minutes.
  useEffect(() => {
    if (!active) return;
    const pending = signingRef;
    return () => {
      if (pending.current) invoke('wall2_meet_cancel_sign_in').catch(() => undefined);
    };
  }, [active]);

  // Another reader signed an account in or out: read again.
  useEffect(() => {
    const again = (e: Event) => {
      accountsEpoch.current += 1;
      setQuiet(null);
      if ((e as CustomEvent).detail !== self.current && onRef.current) void refresh();
    };
    window.addEventListener(CHANGED, again);
    return () => window.removeEventListener(CHANGED, again);
  }, [refresh]);
  const announce = useCallback(() => {
    refreshMeetingFeed();
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: self.current }));
  }, []);

  const signIn = useCallback(
    (id: string) => {
      setNotice(null);
      signingRef.current = id;
      setSigningIn(id);
      invoke('wall2_meet_sign_in', { id })
        .then(() => {
          announce();
          if (mounted.current) void refresh();
        })
        .catch((e) => {
          if (mounted.current) setNotice(signInMessage(text(e)));
        })
        .finally(() => {
          signingRef.current = null;
          if (mounted.current) setSigningIn(null);
        });
    },
    [refresh, announce],
  );

  const cancelSignIn = useCallback(() => {
    invoke('wall2_meet_cancel_sign_in').catch(() => undefined);
  }, []);

  const signOut = useCallback(
    (id: string) => {
      setNotice(null);
      invoke('wall2_meet_sign_out', { id })
        .then(() => {
          announce();
          if (!mounted.current) return;
          setKnown((k) => {
            const { [id]: _gone, ...rest } = k;
            return rest;
          });
          void refresh();
        })
        .catch(() => {
          if (mounted.current) setNotice('Could not sign out');
        });
    },
    [refresh, announce],
  );

  const join = useCallback(
    (key: string) => {
      setNotice(null);
      invoke('wall2_meet_join', { key }).catch((e) => {
        if (!mounted.current) return;
        if (text(e) === 'gone') void refresh();
        else setNotice('Could not open the meeting');
      });
    },
    [refresh],
  );

  const lastKnown = useMemo(() => {
    const failed = (data?.accounts ?? []).filter((a) => a.state === 'unavailable' && known[a.id]);
    if (failed.length === 0) return null;
    return {
      meetings: failed.flatMap((a) => known[a.id]!.meetings).sort((x, y) => Date.parse(x.start) - Date.parse(y.start)),
      at: Math.min(...failed.map((a) => known[a.id]!.at)),
    };
  }, [data, known]);

  return { status, data, lastOk, lastKnown, stale, tried, retryAt, pollAt, quiet, now, signingIn, notice, signIn, cancelSignIn, signOut, refresh: () => void refresh(), join };
}
