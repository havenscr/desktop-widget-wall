import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '../../bridge/tauri';
import { noteRecentTask } from '../../meet/followupsModel';
import { registerRetry, reportRead } from '../../tools/reports';
import { useVisible } from '../../ui/useVisible';
import { addTask, type AddDue } from './addTask';
import { LANES, type LaneId } from './model';
import { DUE_REPEAT_ASK_ELSEWHERE, dueFields, setTaskDue, type DueChoice } from './dueTask';
import { estimateField, setTaskEstimate, type EstimateChoice } from './estimateTask';
import { moveTask, type MoveTarget } from './moveTask';
import { setSubtaskDone, withSubtaskDone } from './subtaskTask';
import { setTaskTags, storedKey, tagKey } from './tagsTask';
import { FADE_MS, NOT_CONFIGURED, REFRESH_MS, type RowMark, type TaskItem, type TaskTag } from '../model';

export type BoardStatus = 'loading' | 'ready' | 'unconfigured' | 'error';

export interface TasksBoardState {
  status: BoardStatus;
  /** Reads the board again. Resolves once a read that began after the call has landed (a call during a read waits for the queued one). */
  refresh: () => Promise<void>;
  tasks: TaskItem[];
  marks: Record<string, RowMark>;
  /** Ticked tasks that finished fading; kept out of the lanes until a read after their save settles them. */
  hidden: ReadonlySet<string>;
  lastOk: number | null;
  now: number;
  complete: (id: string) => void;
  /** Tasks whose done write is running now. */
  closing: ReadonlySet<string>;
  /** Adds a task (checked first), then re-reads the board at once. Rejects with the plain reason. */
  add: (title: string, lane: LaneId, due: AddDue) => Promise<void>;
  /** Tasks whose move is being written now. */
  moving: ReadonlySet<string>;
  /** The plain reason a task's last move failed, until it is moved again or its row closes. */
  moveErrors: Record<string, string>;
  /** "Moved to <lane>", changed on every move so a screen reader hears each one. */
  moveNote: string;
  /** Moves a task to a lane (`clear` leaves it unrated): the row shows there at once, the write runs, the board re-reads. A second move of the
   * same task while one runs is ignored. Resolves with null once the write went through (or was ignored), or with the plain reason it failed. */
  move: (id: string, lane: MoveTarget) => Promise<string | null>;
  clearMoveError: (id: string) => void;
  /** Tasks whose due date is being written now. */
  dueBusy: ReadonlySet<string>;
  /** The plain reason a task's last due change failed, until it is changed again or its row closes. */
  dueErrors: Record<string, string>;
  /** What a screen reader hears about the last due change; changed on every pick so each one is heard. */
  dueNote: string;
  /** Sets a due date: the row shows it at once, the write runs, the board re-reads. A second pick for the same task while one runs is ignored. `note` is announced. */
  setDue: (id: string, choice: DueChoice, note: string) => void;
  clearDueError: (id: string) => void;
  /** Tasks whose estimate is being written now. */
  estBusy: ReadonlySet<string>;
  /** The plain reason a task's last estimate change failed, until it is changed again or its row closes. */
  estErrors: Record<string, string>;
  /** What a screen reader hears about the last estimate change; changed on every pick so each one is heard. */
  estNote: string;
  /** Sets an estimate: the row shows it at once, the write runs, the board re-reads. A second pick for the same task while one runs is ignored. `note` is announced.
   * Resolves with null once the write went through (or was ignored), or with the plain reason it failed. */
  setEstimate: (id: string, choice: EstimateChoice, note: string) => Promise<string | null>;
  clearEstError: (id: string) => void;
  /** Tasks whose tags are being written now. */
  tagBusy: ReadonlySet<string>;
  /** The plain reason a task's last tag change failed, until it is changed again or its row closes. */
  tagErrors: Record<string, string>;
  /** What a screen reader hears about the last tag change; changed on every pick so each one is heard. */
  tagNote: string;
  /** Sets a task's tags (the whole new list): the row shows them at once, the write runs, the row then shows the tags the store kept, the board re-reads. A second change for the same task while one runs is ignored. `note` is announced. */
  setTags: (id: string, next: TaskTag[], note: string) => void;
  clearTagError: (id: string) => void;
  /** Subtasks (`task/sub`) whose tick is being written now. */
  subBusy: ReadonlySet<string>;
  /** The plain reason a task's last subtask tick failed, until another tick of that task or until its row closes. */
  subErrors: Record<string, string>;
  /** What a screen reader hears about the last subtask tick; changed on every tick so each one is heard. */
  subNote: string;
  /** Ticks or clears one subtask: it shows at once, the write runs, the board re-reads. A second tick of the same subtask while one runs is ignored. */
  setSubtask: (taskId: string, subId: string, done: boolean, note: string) => void;
  clearSubError: (taskId: string) => void;
}

/** The due fields a pick shows on a row until a read begun after its save lands. */
type DueOverlay = { due_at: string | null; due_is_all_day: boolean };

/**
 * Every open task, from `wall2_tasks_board`. Refreshes every 2 minutes while visible and after each
 * completion. A tick shows at once (struck through, gone after 2 seconds) and is saved in the
 * background; a failed save brings the row back marked "failed". A failed read keeps the last good list.
 */
export function useTasksBoard(): TasksBoardState {
  const visible = useVisible();
  const [status, setStatus] = useState<BoardStatus>('loading');
  const [raw, setTasks] = useState<TaskItem[]>([]);
  // Titles by id, so a completion can note its title for the Meet follow-ups (a done task is never suggested again).
  const titles = useRef(new Map<string, string>());
  useEffect(() => {
    titles.current = new Map(raw.map((t) => [t.id, t.title]));
  }, [raw]);
  // A move shows at once: the lane it was sent to stands in for the stored one until a read begun after the save lands.
  // A cleared quadrant stands in as null (unrated).
  const [lanes, setLanes] = useState<Record<string, LaneId | null>>({});
  const [moving, setMoving] = useState<ReadonlySet<string>>(new Set());
  const [moveErrors, setMoveErrors] = useState<Record<string, string>>({});
  const [moveNote, setMoveNote] = useState('');
  const moves = useRef(new Set<string>());
  const movedAt = useRef(new Map<string, number>());
  // The lane each failed or running move aimed for, so a later good read that shows it there clears the error.
  const aims = useRef(new Map<string, LaneId | null>());
  const lanesRef = useRef<Record<string, LaneId | null>>({});
  lanesRef.current = lanes;
  // A due change shows at once too: its fields stand in for the stored ones, settled the same way.
  const [dues, setDues] = useState<Record<string, DueOverlay>>({});
  const [dueBusy, setDueBusy] = useState<ReadonlySet<string>>(new Set());
  const [dueErrors, setDueErrors] = useState<Record<string, string>>({});
  const [dueNote, setDueNote] = useState('');
  const dueRuns = useRef(new Set<string>());
  const dueAt = useRef(new Map<string, number>());
  const dueAims = useRef(new Map<string, { due_at: string | null; due_is_all_day: boolean }>());
  const duesRef = useRef<Record<string, DueOverlay>>({});
  duesRef.current = dues;
  // An estimate change shows at once too, settled the same way. The overlay holds the size, or null for none.
  const [ests, setEsts] = useState<Record<string, TaskItem['est']>>({});
  const [estBusy, setEstBusy] = useState<ReadonlySet<string>>(new Set());
  const [estErrors, setEstErrors] = useState<Record<string, string>>({});
  const [estNote, setEstNote] = useState('');
  const estRuns = useRef(new Set<string>());
  const estAt = useRef(new Map<string, number>());
  const estAims = useRef(new Map<string, TaskItem['est']>());
  const estsRef = useRef<Record<string, TaskItem['est']>>({});
  estsRef.current = ests;
  // A tag change shows at once too: the ticked tags (then the tags the store kept) stand in for the stored ones, settled the same way.
  const [tagOv, setTagOv] = useState<Record<string, TaskTag[]>>({});
  const [tagBusy, setTagBusy] = useState<ReadonlySet<string>>(new Set());
  const [tagErrors, setTagErrors] = useState<Record<string, string>>({});
  const [tagNote, setTagNote] = useState('');
  const tagRuns = useRef(new Set<string>());
  const tagAt = useRef(new Map<string, number>());
  const tagAims = useRef(new Map<string, string[]>());
  const tagOvRef = useRef<Record<string, TaskTag[]>>({});
  tagOvRef.current = tagOv;
  // A subtask tick shows at once too (overlay keyed `task/sub`, holding done), settled the same way. Errors and aims are per subtask (`task/sub`).
  const [subOv, setSubOv] = useState<Record<string, boolean>>({});
  const [subBusy, setSubBusy] = useState<ReadonlySet<string>>(new Set());
  const [subErrors, setSubErrors] = useState<Record<string, string>>({});
  const [subNote, setSubNote] = useState('');
  const subRuns = useRef(new Set<string>());
  const subAt = useRef(new Map<string, number>());
  // The tick a failed or running write aimed for, per subtask, so a later good read that shows it clears the error.
  const subAims = useRef(new Map<string, { task: string; sub: string; done: boolean }>());
  const subOvRef = useRef<Record<string, boolean>>({});
  subOvRef.current = subOv;
  const [marks, setMarks] = useState<Record<string, RowMark>>({});
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [closing, setClosing] = useState<ReadonlySet<string>>(new Set());
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(false);
  const inFlight = useRef(false);
  // The running read loop, so a call made while it runs can wait for the queued read it asked for.
  const loop = useRef<Promise<void>>(Promise.resolve());
  const queued = useRef(false);
  const started = useRef(0);
  const pending = useRef(new Set<string>());
  const fades = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const saved = useRef(new Map<string, number>());

  useEffect(() => {
    mounted.current = true;
    const timers = fades.current;
    return () => {
      mounted.current = false;
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  const fetchList = useCallback(async () => {
    const mine = ++started.current;
    try {
      const list = await invoke<TaskItem[]>('wall2_tasks_board');
      if (!Array.isArray(list)) throw new Error('bad answer');
      if (!mounted.current) return;
      // A read begun after a task's save decides that task from now on: gone, or open again.
      const settled = [...saved.current].filter(([, after]) => mine > after).map(([id]) => id);
      settled.forEach((id) => {
        saved.current.delete(id);
        // The read decides the task now; a fade still waiting must not hide it again afterwards.
        const fade = fades.current.get(id);
        if (fade !== undefined) clearTimeout(fade);
        fades.current.delete(id);
      });
      setTasks(list);
      const movedDone = [...movedAt.current].filter(([, after]) => mine > after).map(([id]) => id);
      if (movedDone.length > 0) {
        movedDone.forEach((id) => movedAt.current.delete(id));
        setLanes((l) => Object.fromEntries(Object.entries(l).filter(([id]) => !movedDone.includes(id))));
      }
      if (settled.length > 0) {
        setHidden((h) => new Set([...h].filter((id) => !settled.includes(id))));
        setMarks((m) => Object.fromEntries(Object.entries(m).filter(([id]) => !settled.includes(id))));
      }
      const dueDone = [...dueAt.current].filter(([, after]) => mine > after).map(([id]) => id);
      if (dueDone.length > 0) {
        dueDone.forEach((id) => dueAt.current.delete(id));
        setDues((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !dueDone.includes(id))));
      }
      const dueLanded = [...dueAims.current]
        .filter(
          ([id, aim]) =>
            !dueRuns.current.has(id) &&
            list.some((t) => t.id === id && (aim.due_at === null ? !t.due_at : !!t.due_at && t.due_at.slice(0, 10) === aim.due_at.slice(0, 10) && !!t.due_is_all_day === aim.due_is_all_day)),
        )
        .map(([id]) => id);
      // A task no longer on the board needs no aim kept for it.
      [...dueAims.current.keys()].forEach((id) => {
        if (!dueRuns.current.has(id) && !list.some((t) => t.id === id)) dueAims.current.delete(id);
      });
      if (dueLanded.length > 0) {
        dueLanded.forEach((id) => dueAims.current.delete(id));
        setDueErrors((m) => Object.fromEntries(Object.entries(m).filter(([id]) => !dueLanded.includes(id))));
      }
      const estDone = [...estAt.current].filter(([, after]) => mine > after).map(([id]) => id);
      if (estDone.length > 0) {
        estDone.forEach((id) => estAt.current.delete(id));
        setEsts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !estDone.includes(id))));
      }
      const estLanded = [...estAims.current]
        .filter(([id, aim]) => !estRuns.current.has(id) && list.some((t) => t.id === id && (t.est ?? null) === aim))
        .map(([id]) => id);
      // A task no longer on the board needs no aim kept for it.
      [...estAims.current.keys()].forEach((id) => {
        if (!estRuns.current.has(id) && !list.some((t) => t.id === id)) estAims.current.delete(id);
      });
      if (estLanded.length > 0) {
        estLanded.forEach((id) => estAims.current.delete(id));
        setEstErrors((m) => Object.fromEntries(Object.entries(m).filter(([id]) => !estLanded.includes(id))));
      }
      const tagDone = [...tagAt.current].filter(([, after]) => mine > after).map(([id]) => id);
      if (tagDone.length > 0) {
        tagDone.forEach((id) => tagAt.current.delete(id));
        setTagOv((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !tagDone.includes(id))));
      }
      const sameKeys = (a: string[], b: string[]) => a.length === b.length && a.every((k) => b.includes(k));
      const tagLanded = [...tagAims.current]
        .filter(([id, aim]) => !tagRuns.current.has(id) && list.some((t) => t.id === id && sameKeys((t.tags ?? []).map(tagKey), aim)))
        .map(([id]) => id);
      // A task no longer on the board needs no aim kept for it.
      [...tagAims.current.keys()].forEach((id) => {
        if (!tagRuns.current.has(id) && !list.some((t) => t.id === id)) tagAims.current.delete(id);
      });
      if (tagLanded.length > 0) {
        tagLanded.forEach((id) => tagAims.current.delete(id));
        setTagErrors((m) => Object.fromEntries(Object.entries(m).filter(([id]) => !tagLanded.includes(id))));
      }
      const subDone = [...subAt.current].filter(([, after]) => mine > after).map(([k]) => k);
      if (subDone.length > 0) {
        subDone.forEach((k) => subAt.current.delete(k));
        setSubOv((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !subDone.includes(k))));
      }
      const subLanded = [...subAims.current]
        .filter(([key, aim]) => !subRuns.current.has(key) && list.some((t) => t.id === aim.task && t.subtasks?.some((x) => x.id === aim.sub && x.done === aim.done)))
        .map(([key]) => key);
      // A task no longer on the board needs no aim kept for it.
      [...subAims.current].forEach(([key, aim]) => {
        if (!list.some((t) => t.id === aim.task) && !subRuns.current.has(key)) subAims.current.delete(key);
      });
      if (subLanded.length > 0) {
        subLanded.forEach((key) => subAims.current.delete(key));
        setSubErrors((m) => Object.fromEntries(Object.entries(m).filter(([key]) => !subLanded.includes(key))));
      }
      const landed = [...aims.current].filter(([id, lane]) => !moves.current.has(id) && list.some((t) => t.id === id && (t.quadrant ?? null) === lane)).map(([id]) => id);
      if (landed.length > 0) {
        landed.forEach((id) => aims.current.delete(id));
        setMoveErrors((m) => Object.fromEntries(Object.entries(m).filter(([id]) => !landed.includes(id))));
      }
      setStatus('ready');
      // Strictly rising, so two reads in the same millisecond are still two reads.
      setLastOk((prev) => Math.max(Date.now(), (prev ?? 0) + 1));
      reportRead('tasks', 'ok');
    } catch (e) {
      if (!mounted.current) return;
      const text = e instanceof Error ? e.message : String(e);
      setStatus(text === NOT_CONFIGURED ? 'unconfigured' : 'error');
      if (text === NOT_CONFIGURED) reportRead('tasks', 'unconfigured', 'Not set up');
      else reportRead('tasks', 'failed', 'The task app did not answer');
    }
  }, []);

  const refresh = useCallback(() => {
    if (inFlight.current) {
      queued.current = true;
      return loop.current;
    }
    inFlight.current = true;
    loop.current = (async () => {
      try {
        do {
          queued.current = false;
          await fetchList();
        } while (queued.current && mounted.current);
      } finally {
        inFlight.current = false;
        if (mounted.current) setNow(Date.now());
      }
    })();
    return loop.current;
  }, [fetchList]);

  useEffect(() => registerRetry('tasks', () => refresh()), [refresh]);

  useEffect(() => {
    if (!visible) return;
    void refresh();
    const id = setInterval(() => void refresh(), REFRESH_MS);
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearInterval(id);
      clearInterval(tick);
    };
  }, [visible, refresh]);

  const complete = useCallback(
    (id: string) => {
      if (pending.current.has(id)) return;
      pending.current.add(id);
      setClosing((c) => new Set(c).add(id));
      setMarks((m) => ({ ...m, [id]: 'done' }));
      const fade = setTimeout(() => {
        fades.current.delete(id);
        if (mounted.current) setHidden((h) => new Set(h).add(id));
      }, FADE_MS);
      fades.current.set(id, fade);
      invoke('wall2_task_done', { id })
        .then(() => {
          const title = titles.current.get(id);
          if (title) noteRecentTask(title);
          pending.current.delete(id);
          saved.current.set(id, started.current);
          if (mounted.current) {
            setClosing((c) => new Set([...c].filter((x) => x !== id)));
            void refresh();
          }
        })
        .catch(() => {
          pending.current.delete(id);
          clearTimeout(fade);
          fades.current.delete(id);
          if (!mounted.current) return;
          setClosing((c) => new Set([...c].filter((x) => x !== id)));
          setHidden((h) => new Set([...h].filter((x) => x !== id)));
          setMarks((m) => ({ ...m, [id]: 'failed' }));
        });
    },
    [refresh],
  );

  const add = useCallback(
    async (title: string, lane: LaneId, due: AddDue) => {
      try {
        await addTask(title, lane, due);
      } catch (e) {
        // A timed-out or failed POST may still have landed: read the board again.
        if (mounted.current) void refresh();
        throw e;
      }
      if (mounted.current) void refresh();
    },
    [refresh],
  );

  const move = useCallback(
    (id: string, target: MoveTarget): Promise<string | null> => {
      if (moves.current.has(id)) return Promise.resolve(null);
      moves.current.add(id);
      const lane: LaneId | null = target === 'clear' ? null : target;
      // A new move voids the older move's settlement marker: a read begun before this one must not drop this move's lane.
      const hadLane = id in lanesRef.current;
      const prevLane = lanesRef.current[id];
      const prevMark = movedAt.current.get(id);
      movedAt.current.delete(id);
      aims.current.set(id, lane);
      setMoving((m) => new Set(m).add(id));
      setMoveErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)));
      setLanes((l) => ({ ...l, [id]: lane }));
      const done = () => {
        moves.current.delete(id);
        setMoving((m) => new Set([...m].filter((x) => x !== id)));
      };
      return moveTask(id, target)
        .then(() => {
          moves.current.delete(id);
          movedAt.current.set(id, started.current);
          aims.current.delete(id);
          if (!mounted.current) return null;
          done();
          const said = lane === null ? 'Quadrant cleared' : `Moved to ${LANES.find((l) => l.id === lane)?.title ?? lane}`;
          setMoveNote((cur) => `${said}${cur.endsWith('.') ? '' : '.'}`);
          void refresh();
          return null;
        })
        .catch((e) => {
          moves.current.delete(id);
          const why = e instanceof Error && e.message !== '' ? e.message : 'Could not move the task';
          if (!mounted.current) return why;
          done();
          // The row goes back to its old lane and says why; a timed-out write may still have landed, so the board is read again.
          // It goes back to where the last good move put it (that move may not have been read yet), else to the stored lane.
          if (hadLane) {
            if (prevMark !== undefined) movedAt.current.set(id, prevMark);
            setLanes((l) => ({ ...l, [id]: prevLane ?? null }));
          } else setLanes((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== id)));
          setMoveErrors((m) => ({ ...m, [id]: why }));
          void refresh();
          return why;
        });
    },
    [refresh],
  );

  const clearMoveError = useCallback((id: string) => setMoveErrors((e) => (id in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)) : e)), []);

  const setDue = useCallback(
    (id: string, choice: DueChoice, note: string) => {
      if (dueRuns.current.has(id)) return;
      const fields = dueFields(choice, new Date());
      if (fields === null) return;
      dueRuns.current.add(id);
      // A new pick voids the older pick's settlement marker: a read begun before this one must not drop this pick's date.
      const prev = duesRef.current[id];
      const prevMark = dueAt.current.get(id);
      dueAt.current.delete(id);
      dueAims.current.set(id, fields);
      setDueBusy((b) => new Set(b).add(id));
      setDueErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)));
      setDues((d) => ({ ...d, [id]: fields }));
      setDueNote((cur) => `${note}${cur.endsWith('.') ? '' : '.'}`);
      const done = () => {
        dueRuns.current.delete(id);
        setDueBusy((b) => new Set([...b].filter((x) => x !== id)));
      };
      setTaskDue(id, choice)
        .then((r) => {
          // A clear on a repeating task writes nothing and asks first; this path has no question, so it fails plainly instead of
          // reporting a change that did not happen. The row menu's Snooze, Clear due asks.
          if (r.needsConfirm) throw new Error(DUE_REPEAT_ASK_ELSEWHERE);
          dueRuns.current.delete(id);
          dueAt.current.set(id, started.current);
          dueAims.current.delete(id);
          if (!mounted.current) return;
          done();
          void refresh();
        })
        .catch((e) => {
          dueRuns.current.delete(id);
          if (!mounted.current) return;
          done();
          // The row goes back to its old date and says why; a timed-out write may still have landed, so the board is read again.
          if (prev !== undefined) {
            if (prevMark !== undefined) dueAt.current.set(id, prevMark);
            setDues((d) => ({ ...d, [id]: prev }));
          } else setDues((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== id)));
          const why = e instanceof Error && e.message !== '' ? e.message : 'Could not set the due date';
          setDueErrors((m) => ({ ...m, [id]: why }));
          setDueNote((cur) => `Could not set the due date: ${why}${cur.endsWith('.') ? '' : '.'}`);
          void refresh();
        });
    },
    [refresh],
  );

  const clearDueError = useCallback((id: string) => {
    if (!dueRuns.current.has(id)) dueAims.current.delete(id);
    setDueErrors((e) => (id in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)) : e));
  }, []);

  const setEstimate = useCallback(
    (id: string, choice: EstimateChoice, note: string): Promise<string | null> => {
      if (estRuns.current.has(id)) return Promise.resolve(null);
      const aim = estimateField(choice);
      if (aim === undefined) return Promise.resolve('Invalid estimate');
      estRuns.current.add(id);
      // A new pick voids the older pick's settlement marker: a read begun before this one must not drop this pick's estimate.
      const had = id in estsRef.current;
      const prev = estsRef.current[id];
      const prevMark = estAt.current.get(id);
      estAt.current.delete(id);
      estAims.current.set(id, aim);
      setEstBusy((b) => new Set(b).add(id));
      setEstErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)));
      setEsts((d) => ({ ...d, [id]: aim }));
      setEstNote((cur) => `${note}${cur.endsWith('.') ? '' : '.'}`);
      const done = () => {
        estRuns.current.delete(id);
        setEstBusy((b) => new Set([...b].filter((x) => x !== id)));
      };
      return setTaskEstimate(id, choice)
        .then(() => {
          estRuns.current.delete(id);
          estAt.current.set(id, started.current);
          estAims.current.delete(id);
          if (!mounted.current) return null;
          done();
          void refresh();
          return null;
        })
        .catch((e) => {
          estRuns.current.delete(id);
          const why = e instanceof Error && e.message !== '' ? e.message : 'Could not set the estimate';
          if (!mounted.current) return why;
          done();
          // The row goes back to its old estimate and says why; a timed-out write may still have landed, so the board is read again.
          if (had) {
            if (prevMark !== undefined) estAt.current.set(id, prevMark);
            setEsts((d) => ({ ...d, [id]: prev }));
          } else setEsts((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== id)));
          setEstErrors((m) => ({ ...m, [id]: why }));
          setEstNote((cur) => `Could not set the estimate: ${why}${cur.endsWith('.') ? '' : '.'}`);
          void refresh();
          return why;
        });
    },
    [refresh],
  );

  const clearEstError = useCallback((id: string) => {
    if (!estRuns.current.has(id)) estAims.current.delete(id);
    setEstErrors((e) => (id in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)) : e));
  }, []);

  const setTags = useCallback(
    (id: string, next: TaskTag[], note: string) => {
      const keys = next.map(storedKey);
      const aim = next.map(tagKey);
      if (tagRuns.current.has(id)) return;
      tagRuns.current.add(id);
      // A new change voids the older one's settlement marker: a read begun before this one must not drop this change's tags.
      const had = id in tagOvRef.current;
      const prev = tagOvRef.current[id];
      const prevMark = tagAt.current.get(id);
      tagAt.current.delete(id);
      tagAims.current.set(id, aim);
      setTagBusy((b) => new Set(b).add(id));
      setTagErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)));
      setTagOv((d) => ({ ...d, [id]: next }));
      setTagNote((cur) => `${note}${cur.endsWith('.') ? '' : '.'}`);
      const done = () => {
        tagRuns.current.delete(id);
        setTagBusy((b) => new Set([...b].filter((x) => x !== id)));
      };
      setTaskTags(id, keys)
        .then((kept) => {
          tagRuns.current.delete(id);
          tagAt.current.set(id, started.current);
          // What the store kept (an alias may have been rewritten) is what the row shows from now on.
          tagAims.current.set(id, kept.map(tagKey));
          if (!mounted.current) return;
          done();
          setTagOv((d) => ({ ...d, [id]: kept }));
          void refresh();
        })
        .catch((e) => {
          tagRuns.current.delete(id);
          if (!mounted.current) return;
          done();
          // The row goes back to its old tags and says why; a timed-out write may still have landed, so the board is read again.
          if (had) {
            if (prevMark !== undefined) tagAt.current.set(id, prevMark);
            setTagOv((d) => ({ ...d, [id]: prev! }));
          } else setTagOv((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== id)));
          const why = e instanceof Error && e.message !== '' ? e.message : 'Could not set the tags';
          setTagErrors((m) => ({ ...m, [id]: why }));
          setTagNote((cur) => `Could not set the tags: ${why}${cur.endsWith('.') ? '' : '.'}`);
          void refresh();
        });
    },
    [refresh],
  );

  const clearTagError = useCallback((id: string) => {
    if (!tagRuns.current.has(id)) tagAims.current.delete(id);
    setTagErrors((e) => (id in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)) : e));
  }, []);

  const setSubtask = useCallback(
    (taskId: string, subId: string, done: boolean, note: string) => {
      const key = `${taskId}/${subId}`;
      if (subRuns.current.has(key)) return;
      subRuns.current.add(key);
      // A new tick voids the older tick's settlement marker: a read begun before this one must not drop this tick.
      const had = key in subOvRef.current;
      const prev = subOvRef.current[key];
      const prevMark = subAt.current.get(key);
      subAt.current.delete(key);
      subAims.current.set(key, { task: taskId, sub: subId, done });
      setSubBusy((b) => new Set(b).add(key));
      setSubErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)));
      setSubOv((d) => ({ ...d, [key]: done }));
      setSubNote((cur) => `${note}${cur.endsWith('.') ? '' : '.'}`);
      const finish = () => {
        subRuns.current.delete(key);
        setSubBusy((b) => new Set([...b].filter((x) => x !== key)));
      };
      setSubtaskDone(taskId, subId, done)
        .then((kept) => {
          subRuns.current.delete(key);
          subAt.current.set(key, started.current);
          if (!mounted.current) return;
          finish();
          // What the store kept is what the row shows until a read after the save settles it.
          setSubOv((d) => ({ ...d, [key]: kept }));
          subAims.current.set(key, { task: taskId, sub: subId, done: kept });
          void refresh();
        })
        .catch((e) => {
          subRuns.current.delete(key);
          if (!mounted.current) return;
          finish();
          // The subtask flips back and the row says why; a timed-out write may still have landed, so the board is read again.
          if (had) {
            if (prevMark !== undefined) subAt.current.set(key, prevMark);
            setSubOv((d) => ({ ...d, [key]: prev! }));
          } else setSubOv((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== key)));
          const why = e instanceof Error && e.message !== '' ? e.message : 'Could not save the tick';
          setSubErrors((m) => ({ ...m, [key]: why }));
          setSubNote((cur) => `Could not save the subtask tick: ${why}${cur.endsWith('.') ? '' : '.'}`);
          void refresh();
        });
    },
    [refresh],
  );

  const clearSubError = useCallback((id: string) => {
    const mine = (k: string) => k.startsWith(`${id}/`);
    [...subAims.current.keys()].forEach((k) => {
      if (mine(k) && !subRuns.current.has(k)) subAims.current.delete(k);
    });
    setSubErrors((e) => (Object.keys(e).some(mine) ? Object.fromEntries(Object.entries(e).filter(([k]) => !mine(k))) : e));
  }, []);

  // The row shows a failure while any of its subtasks has one.
  const subErrorsByTask = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [key, why] of Object.entries(subErrors)) {
      const id = key.slice(0, key.indexOf('/'));
      if (!(id in out)) out[id] = why;
    }
    return out;
  }, [subErrors]);

  const tasks = useMemo(() => {
    if (Object.keys(lanes).length === 0 && Object.keys(dues).length === 0 && Object.keys(ests).length === 0 && Object.keys(tagOv).length === 0 && Object.keys(subOv).length === 0) return raw;
    return raw.map((t) => {
      let out = t;
      if (t.id in lanes) out = { ...out, quadrant: lanes[t.id] ?? null };
      if (dues[t.id]) out = { ...out, ...dues[t.id]! };
      if (t.id in ests) out = { ...out, est: ests[t.id] };
      if (t.id in tagOv) out = { ...out, tags: tagOv[t.id] };
      for (const sub of t.subtasks ?? []) {
        const key = `${t.id}/${sub.id}`;
        if (key in subOv) out = withSubtaskDone(out, sub.id, subOv[key]!);
      }
      return out;
    });
  }, [raw, lanes, dues, ests, tagOv, subOv]);

  return { status, tasks, marks, hidden, lastOk, now, refresh, complete, closing, add, moving, moveErrors, moveNote, move, clearMoveError, dueBusy, dueErrors, dueNote, setDue, clearDueError, estBusy, estErrors, estNote, setEstimate, clearEstError, tagBusy, tagErrors, tagNote, setTags, clearTagError, subBusy, subErrors: subErrorsByTask, subNote, setSubtask, clearSubError };
}
