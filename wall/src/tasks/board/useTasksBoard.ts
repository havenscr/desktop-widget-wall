import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '../../bridge/tauri';
import { registerRetry, reportRead } from '../../tools/reports';
import { useVisible } from '../../ui/useVisible';
import { addTask, type AddDue } from './addTask';
import { LANES, type LaneId } from './model';
import { moveTask } from './moveTask';
import { FADE_MS, NOT_CONFIGURED, REFRESH_MS, type RowMark, type TaskItem } from '../model';

export type BoardStatus = 'loading' | 'ready' | 'unconfigured' | 'error';

export interface TasksBoardState {
  status: BoardStatus;
  tasks: TaskItem[];
  marks: Record<string, RowMark>;
  /** Ticked tasks that finished fading; kept out of the lanes until a read after their save settles them. */
  hidden: ReadonlySet<string>;
  lastOk: number | null;
  now: number;
  complete: (id: string) => void;
  /** Adds a task (checked first), then re-reads the board at once. Rejects with the plain reason. */
  add: (title: string, lane: LaneId, due: AddDue) => Promise<void>;
  /** Tasks whose move is being written now. */
  moving: ReadonlySet<string>;
  /** The plain reason a task's last move failed, until it is moved again or its row closes. */
  moveErrors: Record<string, string>;
  /** "Moved to <lane>", changed on every move so a screen reader hears each one. */
  moveNote: string;
  /** Moves a task to a lane: the row shows there at once, the write runs, the board re-reads. A second move of the same task while one runs is ignored. */
  move: (id: string, lane: LaneId) => void;
  clearMoveError: (id: string) => void;
}

/**
 * Every open task, from `wall2_tasks_board`. Refreshes every 2 minutes while visible and after each
 * completion. A tick shows at once (struck through, gone after 2 seconds) and is saved in the
 * background; a failed save brings the row back marked "failed". A failed read keeps the last good list.
 */
export function useTasksBoard(): TasksBoardState {
  const visible = useVisible();
  const [status, setStatus] = useState<BoardStatus>('loading');
  const [raw, setTasks] = useState<TaskItem[]>([]);
  // A move shows at once: the lane it was sent to stands in for the stored one until a read begun after the save lands.
  const [lanes, setLanes] = useState<Record<string, LaneId>>({});
  const [moving, setMoving] = useState<ReadonlySet<string>>(new Set());
  const [moveErrors, setMoveErrors] = useState<Record<string, string>>({});
  const [moveNote, setMoveNote] = useState('');
  const moves = useRef(new Set<string>());
  const movedAt = useRef(new Map<string, number>());
  // The lane each failed or running move aimed for, so a later good read that shows it there clears the error.
  const aims = useRef(new Map<string, LaneId>());
  const lanesRef = useRef<Record<string, LaneId>>({});
  lanesRef.current = lanes;
  const [marks, setMarks] = useState<Record<string, RowMark>>({});
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(false);
  const inFlight = useRef(false);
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
      const landed = [...aims.current].filter(([id, lane]) => !moves.current.has(id) && list.some((t) => t.id === id && t.quadrant === lane)).map(([id]) => id);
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

  const refresh = useCallback(async () => {
    if (inFlight.current) {
      queued.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        queued.current = false;
        await fetchList();
      } while (queued.current && mounted.current);
    } finally {
      inFlight.current = false;
      if (mounted.current) setNow(Date.now());
    }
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
      setMarks((m) => ({ ...m, [id]: 'done' }));
      const fade = setTimeout(() => {
        fades.current.delete(id);
        if (mounted.current) setHidden((h) => new Set(h).add(id));
      }, FADE_MS);
      fades.current.set(id, fade);
      invoke('wall2_task_done', { id })
        .then(() => {
          pending.current.delete(id);
          saved.current.set(id, started.current);
          if (mounted.current) void refresh();
        })
        .catch(() => {
          pending.current.delete(id);
          clearTimeout(fade);
          fades.current.delete(id);
          if (!mounted.current) return;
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
    (id: string, lane: LaneId) => {
      if (moves.current.has(id)) return;
      moves.current.add(id);
      // A new move voids the older move's settlement marker: a read begun before this one must not drop this move's lane.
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
      moveTask(id, lane)
        .then(() => {
          moves.current.delete(id);
          movedAt.current.set(id, started.current);
          aims.current.delete(id);
          if (!mounted.current) return;
          done();
          const title = LANES.find((l) => l.id === lane)?.title ?? lane;
          setMoveNote((cur) => `Moved to ${title}${cur.endsWith('.') ? '' : '.'}`);
          void refresh();
        })
        .catch((e) => {
          moves.current.delete(id);
          if (!mounted.current) return;
          done();
          // The row goes back to its old lane and says why; a timed-out write may still have landed, so the board is read again.
          // It goes back to where the last good move put it (that move may not have been read yet), else to the stored lane.
          if (prevLane !== undefined) {
            if (prevMark !== undefined) movedAt.current.set(id, prevMark);
            setLanes((l) => ({ ...l, [id]: prevLane }));
          } else setLanes((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== id)));
          setMoveErrors((m) => ({ ...m, [id]: e instanceof Error && e.message !== '' ? e.message : 'Could not move the task' }));
          void refresh();
        });
    },
    [refresh],
  );

  const clearMoveError = useCallback((id: string) => setMoveErrors((e) => (id in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)) : e)), []);

  const tasks = useMemo(() => (Object.keys(lanes).length === 0 ? raw : raw.map((t) => (lanes[t.id] ? { ...t, quadrant: lanes[t.id]! } : t))), [raw, lanes]);

  return { status, tasks, marks, hidden, lastOk, now, complete, add, moving, moveErrors, moveNote, move, clearMoveError };
}
