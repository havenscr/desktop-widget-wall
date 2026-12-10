import { useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';

export type TaskListsState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; names: string[] };

/** Waits before each retry after a failed read: 15 s, 30 s, then every 60 s. */
export const RETRY_DELAYS_MS = [15_000, 30_000, 60_000];

/**
 * The task app's list names (`wall2_tasks_lists`), read when the place opens. A failed read is retried
 * on a backoff while the place is mounted and the page is visible, and stops after a success. When `again`
 * changes (the Tasks board passes its last good read time) the names are read once more, so a list deleted in
 * the task app leaves; a failed re-read keeps the names already held.
 */
export function useTaskLists(enabled = true, again?: unknown): TaskListsState {
  const [state, setState] = useState<TaskListsState>({ status: 'loading' });
  const seen = useRef(again);
  useEffect(() => {
    // Only a change after mount reads again (the mount's own read is the effect below); StrictMode's second run sees no change.
    if (Object.is(seen.current, again)) return;
    seen.current = again;
    if (!enabled || again === undefined || again === null) return;
    let live = true;
    invoke<unknown>('wall2_tasks_lists')
      .then((r) => {
        if (live && Array.isArray(r)) setState({ status: 'ready', names: r.filter((n): n is string => typeof n === 'string' && n.trim() !== '') });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [again]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let inflight = false;
    const clear = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const schedule = () => {
      clear();
      const wait = RETRY_DELAYS_MS[Math.min(failures - 1, RETRY_DELAYS_MS.length - 1)];
      timer = setTimeout(() => {
        timer = undefined;
        if (document.visibilityState === 'hidden') return; // resumes on the next visibilitychange
        load();
      }, wait);
    };
    const load = () => {
      if (inflight) return; // one read at a time, so a late failure never follows a success
      inflight = true;
      invoke<unknown>('wall2_tasks_lists')
        .then((r) => {
          inflight = false;
          if (!live) return;
          if (!Array.isArray(r)) throw new Error('bad answer');
          document.removeEventListener('visibilitychange', onVisible);
          setState({ status: 'ready', names: r.filter((n): n is string => typeof n === 'string' && n.trim() !== '') });
        })
        .catch(() => {
          inflight = false;
          if (!live) return;
          failures += 1;
          setState({ status: 'error' });
          schedule();
        });
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || failures === 0 || timer !== undefined) return;
      load();
    };
    document.addEventListener('visibilitychange', onVisible);
    load();
    return () => {
      live = false;
      clear();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);
  return state;
}
