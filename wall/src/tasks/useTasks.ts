import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import { noteRecentTask } from '../meet/followupsModel';
import { useVisible } from '../ui/useVisible';
import { registerRetry, reportRead } from '../tools/reports';
import { FADE_MS, NOT_CONFIGURED, REFRESH_MS, type RowMark, type TaskItem } from './model';

export type TasksStatus = 'loading' | 'ready' | 'unconfigured' | 'error';

export interface TasksState {
  status: TasksStatus;
  tasks: TaskItem[];
  /** Per task: 'done' while struck through, 'failed' after a save that did not work. */
  marks: Record<string, RowMark>;
  /** Tasks that finished fading out. */
  hidden: ReadonlySet<string>;
  /** Time of the last good list, or null. */
  lastOk: number | null;
  /** Open tasks after the rows shown (summary reads only), or null. */
  remaining: number | null;
  /** A `due: 'today'` read found nothing due, so these rows are the next three tasks instead. */
  nextUp: boolean;
  now: number;
  complete: (id: string) => void;
}

/** Filters for `wall2_tasks_summary`. Without them the hook reads `wall2_tasks_next`. */
export interface TasksQuery {
  tag?: string;
  notTag?: string;
  /** A task app list name (the Shelf's picked list). */
  list?: string;
  /**
   * `today`: every task due today or overdue (up to `DUE_LIMIT`), overdue first. When none is
   * due, the hook reads the next three instead (the same filters, no `due`) and sets `nextUp`.
   */
  due?: 'today';
}

/** Rows a due-today read asks for: Rust allows up to 60 with the filter. */
export const DUE_LIMIT = 60;
/** Rows a picked-list read asks for (the Shelf's list scrolls). */
export const LIST_LIMIT = 20;

interface SummaryAnswer {
  next?: TaskItem[];
  remaining?: number;
}

/**
 * The next three open tasks. Refreshes every 2 minutes while visible and after each
 * completion. A completion shows at once (struck through, gone after 2 seconds) and
 * is sent in the background; if the save fails the row comes back marked "failed".
 * A failed refresh keeps the last good list.
 */
export function useTasks(query?: TasksQuery): TasksState {
  const visible = useVisible();
  const queryKey = query ? JSON.stringify({ tag: query.tag, notTag: query.notTag, list: query.list, due: query.due }) : null;
  const [remaining, setRemaining] = useState<number | null>(null);
  const [nextUp, setNextUp] = useState(false);
  const [status, setStatus] = useState<TasksStatus>('loading');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  // Titles by id, so a completion can note its title for the Meet follow-ups (a done task is never suggested again).
  const titles = useRef(new Map<string, string>());
  useEffect(() => {
    titles.current = new Map(tasks.map((t) => [t.id, t.title]));
  }, [tasks]);
  const [marks, setMarks] = useState<Record<string, RowMark>>({});
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(false);
  const tasksRef = useRef<TaskItem[]>([]);
  const inFlight = useRef(false);
  const fades = useRef(new Set<ReturnType<typeof setTimeout>>());
  // Ids completed this session and not yet faded out; a refresh keeps them in place until then.
  const leaving = useRef(new Map<string, TaskItem>());
  const pending = useRef(new Set<string>());
  const queued = useRef(false);
  const started = useRef(0);
  const completed = useRef(new Map<string, { saved: boolean; faded: boolean; savedAfter: number }>());

  useEffect(() => {
    mounted.current = true;
    const timers = fades.current;
    return () => {
      mounted.current = false;
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  const fetchList = useCallback(async () => {
    const mine = ++started.current;
    try {
      let list: unknown;
      let more: number | null = null;
      let fallback = false;
      if (queryKey) {
        const args = JSON.parse(queryKey) as TasksQuery;
        const filters = { ...(args.tag ? { tag: args.tag } : {}), ...(args.notTag ? { notTag: args.notTag } : {}), ...(args.list ? { list: args.list } : {}) };
        let r = await invoke<SummaryAnswer>('wall2_tasks_summary', args.due ? { ...filters, due: args.due, limit: DUE_LIMIT } : args.list ? { ...filters, limit: LIST_LIMIT } : filters);
        // A summary without a `next` list is a bad answer, not an empty one.
        if (!Array.isArray(r?.next)) throw new Error('bad answer');
        if (args.due && r.next.length === 0) {
          // Nothing due today: show the next three, as the card always has.
          r = await invoke<SummaryAnswer>('wall2_tasks_summary', filters);
          if (!Array.isArray(r?.next)) throw new Error('bad answer');
          fallback = true;
        }
        list = r.next;
        more = typeof r?.remaining === 'number' && r.remaining > 0 ? r.remaining : 0;
      } else {
        list = await invoke<TaskItem[]>('wall2_tasks_next');
        // As on the summary path: anything other than a list is a failed read, not an empty one.
        if (!Array.isArray(list)) throw new Error('bad answer');
      }
      if (!mounted.current) return;
      const fresh = list as TaskItem[];
      setRemaining(more);
      setNextUp(fallback);
      // A list fetched after a completed row was saved and faded decides that row from now on:
      // gone, or open again (reopened, or a recurring task that keeps its id).
      const settled: string[] = [];
      for (const [id, c] of completed.current) {
        if (c.saved && c.faded && mine > c.savedAfter) settled.push(id);
      }
      for (const id of settled) completed.current.delete(id);
      const kept = [...leaving.current.values()].filter((t) => !fresh.some((f) => f.id === t.id));
      const next = [...fresh, ...kept];
      tasksRef.current = next;
      setTasks(next);
      if (settled.length > 0) {
        setHidden((h) => {
          const n = new Set(h);
          settled.forEach((id) => n.delete(id));
          return n;
        });
        setMarks((m) => {
          const n = { ...m };
          settled.forEach((id) => delete n[id]);
          return n;
        });
      }
      setStatus('ready');
      setLastOk(Date.now());
      reportRead('tasks', 'ok');
    } catch (e) {
      if (!mounted.current) return;
      const text = e instanceof Error ? e.message : String(e);
      if (text === NOT_CONFIGURED) setStatus('unconfigured');
      else setStatus('error');
      if (text === NOT_CONFIGURED) reportRead('tasks', 'unconfigured', 'Not set up');
      else reportRead('tasks', 'failed', 'The task app did not answer');
    }
  }, [queryKey]);

  // One list request at a time. A request made while one is running queues a single trailing one.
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

  // The Tools drawer's Retry runs this list's own refresh while it is mounted.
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
      const row = tasksRef.current.find((t) => t.id === id);
      if (row) leaving.current.set(id, row);
      const rec = { saved: false, faded: false, savedAfter: Infinity };
      completed.current.set(id, rec);
      const finish = () => {
        if (!rec.faded || !rec.saved || !mounted.current) return;
        leaving.current.delete(id);
        void refresh();
      };
      const fade = setTimeout(() => {
        fades.current.delete(fade);
        rec.faded = true;
        if (!mounted.current) return;
        setHidden((h) => new Set(h).add(id));
        finish();
      }, FADE_MS);
      fades.current.add(fade);
      invoke('wall2_task_done', { id })
        .then(() => {
          const title = titles.current.get(id);
          if (title) noteRecentTask(title);
          pending.current.delete(id);
          rec.saved = true;
          rec.savedAfter = started.current;
          finish();
        })
        .catch(() => {
          pending.current.delete(id);
          leaving.current.delete(id);
          completed.current.delete(id);
          clearTimeout(fade);
          fades.current.delete(fade);
          if (!mounted.current) return;
          setHidden((h) => {
            const n = new Set(h);
            n.delete(id);
            return n;
          });
          setMarks((m) => ({ ...m, [id]: 'failed' }));
        });
    },
    [refresh],
  );

  return { status, tasks, marks, hidden, lastOk, remaining, nextUp, now, complete };
}
