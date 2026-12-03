import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '../../bridge/tauri';
import { registerRetry, reportRead } from '../../tools/reports';
import { useVisible } from '../../ui/useVisible';
import { addTask, type AddDue } from './addTask';
import type { LaneId } from './model';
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
}

/**
 * Every open task, from `wall2_tasks_board`. Refreshes every 2 minutes while visible and after each
 * completion. A tick shows at once (struck through, gone after 2 seconds) and is saved in the
 * background; a failed save brings the row back marked "failed". A failed read keeps the last good list.
 */
export function useTasksBoard(): TasksBoardState {
  const visible = useVisible();
  const [status, setStatus] = useState<BoardStatus>('loading');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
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
      if (settled.length > 0) {
        setHidden((h) => new Set([...h].filter((id) => !settled.includes(id))));
        setMarks((m) => Object.fromEntries(Object.entries(m).filter(([id]) => !settled.includes(id))));
      }
      setStatus('ready');
      setLastOk(Date.now());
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

  return { status, tasks, marks, hidden, lastOk, now, complete, add };
}
