import { useCallback, useEffect, useRef, useState } from 'react';
import type { TaskItem } from '../model';
import { setTaskList } from './editTask';
import { estimateAnnouncement } from './estimateTask';
import { deleteTask, turnIntoNote, type DoneOnce } from './noteDelete';
import { REPEAT_CLEARED, snoozeTask, type SnoozeSlot } from './snooze';
import type { MenuAction } from './taskMenuItems';
import type { MenuOpenAt } from './useRowMenu';
import type { TasksBoardState } from './useTasksBoard';

/** How long "Title copied" stays in the control row. */
export const MENU_NOTE_MS = 4000;

/** The menu's last outcome in the control row: `ok` clears itself, `err` stays until tapped or the next pick. */
export type MenuNote = { kind: 'ok' | 'err'; text: string };

export interface TaskMenuState {
  /** The open menu: the task, where it opened, the card's main button, and the card's own tick (its check circle's path). */
  open: { id: string; at: MenuOpenAt; row: HTMLElement; done: () => void } | null;
  show: (id: string, at: MenuOpenAt, row: HTMLElement, done: () => void) => void;
  close: (restore: boolean) => void;
  pick: (task: TaskItem, action: MenuAction) => void;
  /** True while a write for this task runs (the menu's own lock, or the board's move, estimate or done write). */
  busy: (id: string) => boolean;
  /** True while a menu write (snooze, move, estimate, list, note, delete) for this task runs: its row shows a saving cue. Not
   * the checklist's ticks (the pop-out shows its own) nor a done (the row shows its undo). */
  saving: (id: string) => boolean;
  /** The task whose Clear due came back asking first (it repeats): its Snooze flyout shows the confirm. */
  confirm: string | null;
  note: MenuNote | null;
  clearNote: () => void;
  /** Holds the task's lock while `run` runs, with no note (the checklist pop-out says its own outcome). False, and `run` never
   * called, while the task is busy. The editor's Save and the menu's writes wait on the same lock. */
  hold: (id: string, run: () => Promise<unknown>) => boolean;
  /** The sweep's snooze: `wall2_task_snooze` with `slot` under the same per-task lock as the menu's writes, with no note. False, and
   * nothing sent, while the task is busy. A failure stays in `snoozeErrors` until `clearSnoozeError` or the next snooze of that task. */
  snooze: (id: string, slot: SnoozeSlot) => boolean;
  /** The tasks with a sweep snooze running. */
  snoozing: ReadonlySet<string>;
  snoozeErrors: Readonly<Record<string, string>>;
  clearSnoozeError: (id: string) => void;
  /** Puts a note in the control row (a checklist tick that failed after its pop-out closed, the editor's "Repeat cleared"). */
  say: (note: MenuNote) => void;
}

type Board = Pick<TasksBoardState, 'move' | 'setEstimate' | 'refresh' | 'moving' | 'estBusy' | 'closing'>;

/** "Could not move the task: <reason>", or the reason alone when it already says that much. */
const failed = (lead: string, why: string | null) => (why === null || why === '' || why === lead ? lead : `${lead}: ${why}`);

/**
 * The row menu's state and its picks. Every write goes through a command the board already has (`wall2_task_move`,
 * `wall2_task_estimate`, `wall2_task_list`, `wall2_task_snooze`, `wall2_task_done` with its five second undo), with a per-task lock here on top, so a
 * double pick cannot send two commands. A good write reads the board again; a failed one says why in the control row.
 */
export function useTaskMenu(board: Board, actions: { openEditor: (id: string, row: HTMLElement) => void }): TaskMenuState {
  const [open, setOpen] = useState<TaskMenuState['open']>(null);
  const [note, setNote] = useState<MenuNote | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  /** The version the repeat question was asked about (its answer's `updatedAt`): Stop repeating sends it back. */
  const confirmAt = useRef<{ id: string; at: string | null } | null>(null);
  const openRef = useRef<TaskMenuState['open']>(null);
  openRef.current = open;
  const locks = useRef(new Set<string>());
  const [locked, setLocked] = useState<ReadonlySet<string>>(new Set());
  /** The tasks with a menu write running (a subset of `locks`: `hold` adds none). */
  const writes = useRef(new Set<string>());
  const [writing, setWriting] = useState<ReadonlySet<string>>(new Set());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // "Title copied" clears itself; a failure stays.
  useEffect(() => {
    if (note?.kind !== 'ok') return;
    const t = setTimeout(() => setNote(null), MENU_NOTE_MS);
    return () => clearTimeout(t);
  }, [note]);

  const { move, setEstimate, refresh, moving, estBusy, closing } = board;
  const busy = useCallback((id: string) => locked.has(id) || moving.has(id) || estBusy.has(id) || closing.has(id), [locked, moving, estBusy, closing]);
  const saving = useCallback((id: string) => writing.has(id) || moving.has(id) || estBusy.has(id), [writing, moving, estBusy]);

  const close = useCallback((restore: boolean) => {
    confirmAt.current = null;
    setConfirm(null);
    setOpen((cur) => {
      if (cur && restore) {
        const { row, id } = cur;
        requestAnimationFrame(() => {
          if (row.isConnected) return row.focus();
          // The row was drawn again (a move puts it in another lane), or it shows its undo while it is completed: focus goes to its
          // card there, else to the undo.
          const now = Array.from(document.querySelectorAll<HTMLElement>('.tb-row[data-task]')).find((el) => el.dataset.task === id);
          (now?.querySelector<HTMLElement>('.tb-main') ?? now?.querySelector<HTMLElement>('.tb-check'))?.focus();
        });
      }
      return null;
    });
  }, []);

  // A keyboard open (no point) for the task whose menu is already open keeps that menu where it is: a held ContextMenu key repeats
  // its keydown and may send a late contextmenu.
  const show = useCallback(
    (id: string, at: MenuOpenAt, row: HTMLElement, done: () => void) => {
      if (!(at === null && openRef.current?.id === id)) {
        confirmAt.current = null;
        setConfirm(null);
      }
      setOpen((cur) => (cur !== null && cur.id === id && at === null ? cur : { id, at, row, done }));
    },
    [],
  );
  /** Closes the menu only while it is still this task's: a write that lands late must not close another task's menu. */
  const closeIf = useCallback((id: string) => {
    if (openRef.current?.id === id) close(true);
  }, [close]);

  /** Runs one write under the task's lock; a second pick for the same task while it runs is dropped. */
  const locked1 = useCallback((id: string, run: () => Promise<string | null>, lead: string) => {
    if (locks.current.has(id)) return;
    locks.current.add(id);
    writes.current.add(id);
    setLocked(new Set(locks.current));
    setWriting(new Set(writes.current));
    setNote(null);
    void run()
      .then((why) => {
        if (why !== null && mounted.current) setNote({ kind: 'err', text: failed(lead, why) });
      })
      .finally(() => {
        locks.current.delete(id);
        writes.current.delete(id);
        if (mounted.current) {
          setLocked(new Set(locks.current));
          setWriting(new Set(writes.current));
        }
      });
  }, []);

  const hold = useCallback(
    (id: string, run: () => Promise<unknown>) => {
      if (locks.current.has(id) || busy(id)) return false;
      locks.current.add(id);
      setLocked(new Set(locks.current));
      void run()
        .catch(() => undefined)
        .finally(() => {
          locks.current.delete(id);
          if (mounted.current) setLocked(new Set(locks.current));
        });
      return true;
    },
    [busy],
  );

  const pick = useCallback(
    (task: TaskItem, action: MenuAction) => {
      const id = task.id;
      const row = open?.row ?? null;
      if (action.kind !== 'open' && action.kind !== 'copy' && action.kind !== 'keep' && busy(id)) return;
      switch (action.kind) {
        case 'open':
          close(false);
          if (row) actions.openEditor(id, row);
          return;
        case 'complete':
          // The card's own tick: the same undo as the check circle, and the row keeps its height so the lane does not jump.
          if (open?.id === id) open.done();
          close(true);
          return;
        case 'move':
          close(true);
          locked1(id, () => move(id, action.lane), 'Could not move the task');
          return;
        case 'estimate':
          close(true);
          locked1(id, () => setEstimate(id, action.choice, estimateAnnouncement(action.choice)), 'Could not set the estimate');
          return;
        case 'list':
          close(true);
          locked1(
            id,
            () =>
              setTaskList(id, action.list).then(
                () => {
                  if (mounted.current) void refresh();
                  return null;
                },
                (e: unknown) => {
                  // A timed-out write may still have landed, so the board is read again.
                  if (mounted.current) void refresh();
                  return e instanceof Error ? e.message : 'Could not set the list';
                },
              ),
            'Could not set the list',
          );
          return;
        case 'snooze': {
          // A due clear waits with the menu open: Rust reads the task first, and a repeat comes back as a question in its place.
          const asks = action.slot === 'clear' && action.stopRepeat !== true;
          const asked = confirmAt.current?.id === id ? confirmAt.current.at : null;
          const stopAt = action.stopRepeat === true ? (asked ?? undefined) : undefined;
          confirmAt.current = null;
          setConfirm(null);
          if (!asks) close(true);
          locked1(
            id,
            () =>
              snoozeTask(id, action.slot, stopAt).then(
                (r) => {
                  if (!mounted.current) return null;
                  if (r.needsConfirm) {
                    if (openRef.current?.id === id) {
                      confirmAt.current = { id, at: r.updatedAt };
                      setConfirm(id);
                    }
                    else setNote({ kind: 'err', text: 'Due not cleared: the task repeats. Clear it again to choose' });
                    return null;
                  }
                  closeIf(id);
                  setNote({ kind: 'ok', text: r.repeatCleared ? REPEAT_CLEARED : action.slot === 'clear' ? 'Due cleared' : 'Snoozed' });
                  void refresh();
                  return null;
                },
                (e: unknown) => {
                  if (!mounted.current) return null;
                  closeIf(id);
                  // A timed-out write may still have landed, so the board is read again.
                  void refresh();
                  return e instanceof Error ? e.message : typeof e === 'string' ? e : 'Could not snooze the task';
                },
              ),
            action.slot === 'clear' ? 'Could not clear the due date' : 'Could not snooze the task',
          );
          return;
        }
        case 'keep':
          confirmAt.current = null;
          setConfirm(null);
          return;
        case 'note':
        case 'delete': {
          // The menu's step asked first. A good write reads the board again, and the row leaves it.
          close(true);
          const note = action.kind === 'note';
          const lead = note ? 'Could not turn the task into a note' : 'Could not delete the task';
          const write: (id: string) => Promise<DoneOnce> = note ? turnIntoNote : deleteTask;
          locked1(
            id,
            () =>
              write(id).then(
                (r) => {
                  if (!mounted.current) return null;
                  setNote({ kind: 'ok', text: note ? (r.already ? 'Already a note' : 'Turned into a note') : r.already ? 'Already deleted' : 'Deleted' });
                  // The lock and the row's saving cue hold until the read lands and the row is gone, so a second pick cannot reach it.
                  return refresh().then(
                    () => null,
                    () => null,
                  );
                },
                (e: unknown) => {
                  if (!mounted.current) return null;
                  // A timed-out write may still have landed, so the board is read again.
                  void refresh();
                  return e instanceof Error ? e.message : typeof e === 'string' ? e : lead;
                },
              ),
            lead,
          );
          return;
        }
        case 'copy': {
          close(true);
          const title = task.title;
          const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
          if (!clip) {
            setNote({ kind: 'err', text: 'Could not reach the clipboard' });
            return;
          }
          clip.writeText(title).then(
            () => mounted.current && setNote({ kind: 'ok', text: 'Title copied' }),
            () => mounted.current && setNote({ kind: 'err', text: 'Could not reach the clipboard' }),
          );
          return;
        }
      }
    },
    [open, busy, close, closeIf, actions, locked1, move, setEstimate, refresh],
  );

  const [snoozing, setSnoozing] = useState<ReadonlySet<string>>(new Set());
  const [snoozeErrors, setSnoozeErrors] = useState<Readonly<Record<string, string>>>({});
  const clearSnoozeError = useCallback((id: string) => {
    setSnoozeErrors((m) => {
      if (m[id] === undefined) return m;
      const { [id]: _gone, ...rest } = m;
      return rest;
    });
  }, []);
  const snooze = useCallback(
    (id: string, slot: SnoozeSlot) => {
      if (locks.current.has(id) || busy(id)) return false;
      clearSnoozeError(id);
      setSnoozing((s) => new Set(s).add(id));
      const end = (why: string | null) => {
        if (!mounted.current) return;
        setSnoozing((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        });
        if (why !== null) setSnoozeErrors((m) => ({ ...m, [id]: why }));
      };
      // The same lock as the menu's writes; the outcome shows on the sweep's card, not in the control row.
      locks.current.add(id);
      writes.current.add(id);
      setLocked(new Set(locks.current));
      setWriting(new Set(writes.current));
      void snoozeTask(id, slot)
        .then(
          () => {
            end(null);
            if (mounted.current) void refresh();
          },
          (e: unknown) => {
            end(e instanceof Error && e.message !== '' ? e.message : 'Could not snooze the task');
            // A timed-out write may still have landed, so the board is read again.
            if (mounted.current) void refresh();
          },
        )
        .finally(() => {
          locks.current.delete(id);
          writes.current.delete(id);
          if (mounted.current) {
            setLocked(new Set(locks.current));
            setWriting(new Set(writes.current));
          }
        });
      return true;
    },
    [busy, clearSnoozeError, refresh],
  );

  const say = useCallback((n: MenuNote) => mounted.current && setNote(n), []);
  return {
    open,
    show,
    close,
    pick,
    busy,
    saving,
    confirm,
    note,
    say,
    clearNote: useCallback(() => setNote(null), []),
    hold,
    snooze,
    snoozing,
    snoozeErrors,
    clearSnoozeError,
  };
}
