import { create } from 'zustand';
import { invoke as bridgeInvoke } from '../bridge/tauri';
import { closeSession, completeSession, FOCUS_DAY_KEY, lastClimbId, openSession, parseDay, serializeDay, type FocusSession } from './day';
import { createFocusDnd, type FocusDnd } from './dnd';
import * as m from './model';

type Storage3 = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface FocusDeps {
  now: () => number;
  invoke: (command: string) => Promise<unknown>;
  storage: () => Storage3 | null;
}

/** How long Undo stays offered after Stop or Restart. */
export const UNDO_MS = 6000;

/** The session as it stood before Stop or Restart, kept for `UNDO_MS`. */
export interface FocusUndo {
  kind: 'stop' | 'restart';
  prev: m.FocusState;
  /** The day ribbon's records as they stood before the action; Undo puts exactly these back. */
  sessions: FocusSession[];
}

export interface FocusStore {
  state: m.FocusState;
  /** True once `init` has restored the saved state. */
  loaded: boolean;
  /** Last time the display was refreshed; the on-screen ticker updates it. */
  now: number;
  /** Focus sessions, for the day ribbon (`wall2-focus-day`). Only today's are kept on each write. */
  sessions: FocusSession[];
  /** Set for `UNDO_MS` after `stop` or `restart`; any other change to the session clears it. */
  undo: FocusUndo | null;
  /** Idempotent: restore saved state, arm the end timer, undo a leftover Do Not Disturb. */
  init: () => void;
  start: () => void;
  /** Start a session named `label` (a task title) from idle or finished; ignored while one is running or paused. */
  startLabeled: (label: string) => void;
  pause: () => void;
  resume: () => void;
  reset: () => void;
  setMinutes: (minutes: number) => void;
  /** Add or take 5 minutes off the time left of a running or paused session (1 to 120 minutes). */
  adjustLeft: (direction: 1 | -1) => void;
  /** End a running or paused session now, keeping the length, and offer Undo. */
  stop: () => void;
  /** Start the same length again from full, keeping the name, and offer Undo. */
  restart: () => void;
  /** Put back the session as it stood before the last Stop or Restart, if the offer is still open. */
  undoLast: () => void;
  /** Finish an overdue timer now. Safe to call at any time. */
  reconcile: () => void;
  /** Refresh `now` for the display and reconcile. */
  touch: () => void;
  /** Do Not Disturb pressed by hand, in the same queue as focus's own switching. Rejects when Windows refused. */
  setDndByHand: (on: boolean) => Promise<void>;
  /** Test helper: drop timers and state. */
  dispose: () => void;
}

const nullStorage: Storage3 = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

/**
 * Focus timer state for the whole app. It lives outside any screen, so the end
 * timer fires and Do Not Disturb is released whichever screen is shown and
 * whether or not the window is visible.
 */
export function createFocusStore(deps: FocusDeps) {
  const store = () => deps.storage() ?? nullStorage;
  const dnd: FocusDnd = createFocusDnd({
    invoke: deps.invoke,
    storage: {
      getItem: (k) => store().getItem(k),
      setItem: (k, v) => store().setItem(k, v),
      removeItem: (k) => store().removeItem(k),
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Bumped on every state change; a deferred Do Not Disturb step compares it.
  let generation = 0;
  let initialized = false;
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  let onVisible: (() => void) | null = null;

  return create<FocusStore>((set, get) => {
    const disarm = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const arm = () => {
      disarm();
      const s = get().state;
      if (s.status !== 'running') return;
      timer = setTimeout(() => get().reconcile(), Math.max(0, s.endAt - deps.now()));
    };
    const clearUndoTimer = () => {
      if (undoTimer !== undefined) clearTimeout(undoTimer);
      undoTimer = undefined;
    };
    const commit = (next: m.FocusState, fresh = false, restoreSessions?: FocusSession[]) => {
      const prev = get().state;
      if (next === prev) return;
      generation++;
      clearUndoTimer();
      const now = deps.now();
      let sessions = get().sessions;
      if (next.status === 'running' && prev.status === 'running') {
        // The end moved (time added or taken off, or a restart): the climb carries on from here.
        sessions = openSession(closeSession(sessions, now), now, next.endAt, fresh ? now : lastClimbId(sessions, now));
      } else if (next.status === 'running' && prev.status !== 'running') {
        sessions = openSession(sessions, now, next.endAt, prev.status === 'paused' && !fresh ? lastClimbId(sessions, now) : now);
      } else if (next.status !== 'running' && prev.status === 'running') {
        sessions = closeSession(sessions, Math.min(prev.endAt, now));
        if (next.status === 'finished') sessions = completeSession(sessions);
      }
      if (restoreSessions) sessions = restoreSessions;
      const daySaved = sessions !== get().sessions;
      set({ state: next, now, sessions, undo: null });
      try {
        store().setItem(m.FOCUS_KEY, m.serialize(next));
        if (daySaved) store().setItem(FOCUS_DAY_KEY, serializeDay(sessions));
      } catch {
        /* storage unavailable: the timer still works until restart */
      }
      arm();
      if (next.status === 'running' && prev.status !== 'running') void dnd.enable();
      else if (next.status !== 'running' && prev.status === 'running') void dnd.release();
    };

    const offerUndo = (kind: FocusUndo['kind'], prev: m.FocusState, sessions: FocusSession[]) => {
      set({ undo: { kind, prev, sessions } });
      undoTimer = setTimeout(() => set({ undo: null }), UNDO_MS);
    };

    return {
      state: m.initialFocus,
      undo: null,
      now: deps.now(),
      sessions: [],
      loaded: false,
      init: () => {
        if (initialized) return;
        initialized = true;
        let restored = m.initialFocus;
        let sessions: FocusSession[] = [];
        try {
          const raw = store().getItem(m.FOCUS_KEY);
          restored = m.restore(raw, deps.now());
          sessions = parseDay(store().getItem(FOCUS_DAY_KEY));
          // A timer that ran out while the app was closed still finished its climb.
          if (restored.status === 'finished' && raw && (JSON.parse(raw) as { status?: unknown }).status === 'running') {
            sessions = completeSession(sessions);
            store().setItem(FOCUS_DAY_KEY, serializeDay(sessions));
          }
        } catch {
          /* unreadable: idle */
        }
        generation++;
        set({ state: restored, now: deps.now(), sessions, loaded: true });
        arm();
        // Undo a Do Not Disturb a previous run left on, then take it again only if
        // this same state is still running when that finishes.
        const g = generation;
        void dnd.release().then(() => {
          if (g === generation && get().state.status === 'running') void dnd.enable();
        });
        if (typeof document !== 'undefined') {
          onVisible = () => {
            if (!document.hidden) get().reconcile();
          };
          document.addEventListener('visibilitychange', onVisible);
        }
      },
      start: () => commit(m.start(get().state, deps.now())),
      startLabeled: (label) => {
        const s = get().state;
        if (s.status === 'idle' || s.status === 'finished') commit(m.start(s, deps.now(), label));
      },
      pause: () => commit(m.pause(get().state, deps.now())),
      resume: () => commit(m.resume(get().state, deps.now())),
      reset: () => commit(m.reset(get().state)),
      setMinutes: (minutes) => {
        const s = get().state;
        if (s.status === 'idle' || s.status === 'finished') commit({ status: 'idle', minutes: m.clampMinutes(minutes) });
      },
      adjustLeft: (direction) => {
        get().reconcile(); // a session already past its end is finished, not revived by Plus
        commit(m.adjustRemaining(get().state, deps.now(), direction));
      },
      stop: () => {
        const prev = get().state;
        if (prev.status !== 'running' && prev.status !== 'paused') return;
        const before = get().sessions;
        commit(m.reset(prev));
        offerUndo('stop', prev, before);
      },
      restart: () => {
        const prev = get().state;
        if (prev.status !== 'running' && prev.status !== 'paused') return;
        const before = get().sessions;
        commit(m.restart(prev, deps.now()), true);
        offerUndo('restart', prev, before);
      },
      undoLast: () => {
        const u = get().undo;
        if (!u) return;
        const now = deps.now();
        // The time kept counting: a session that ran out meanwhile comes back finished, as if it ended on its own.
        const ranOut = u.prev.status === 'running' && u.prev.endAt <= now;
        const target: m.FocusState = ranOut ? { status: 'finished', minutes: u.prev.minutes } : u.prev;
        commit(target, false, ranOut ? completeSession(u.sessions) : u.sessions);
        set({ undo: null });
      },
      reconcile: () => {
        const now = deps.now();
        const s = get().state;
        const next = m.tick(s, now);
        if (next !== s) commit(next);
        else if (s.status === 'running') arm(); // fired early: wait out the rest
      },
      touch: () => {
        set({ now: deps.now() });
        get().reconcile();
      },
      setDndByHand: (on) => dnd.byHand(on),
      dispose: () => {
        disarm();
        clearUndoTimer();
        generation++;
        initialized = false;
        if (onVisible) document.removeEventListener('visibilitychange', onVisible);
        onVisible = null;
        set({ state: m.initialFocus, now: deps.now(), sessions: [], loaded: false, undo: null });
      },
    };
  });
}

function realStorage(): Storage3 | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export const useFocusStore = createFocusStore({
  now: () => Date.now(),
  invoke: (c) => bridgeInvoke(c),
  storage: realStorage,
});
