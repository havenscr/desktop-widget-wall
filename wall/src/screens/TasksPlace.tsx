import { IconChecklist, IconChevronDown, IconList, IconSearch, IconX } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AddBar } from '../tasks/board/AddBar';
import { BoardLane } from '../tasks/board/BoardLane';
import { FreeBar } from '../tasks/board/FreeBar';
import { DAY_END_HOUR, freeMinutes } from '../tasks/board/freeToday';
import { useDayFeed } from '../ribbon/useDayEvents';
import { useVisible } from '../ui/useVisible';
import { CountTiles } from '../tasks/board/CountTiles';
import { useAddDraft } from '../tasks/board/useAddDraft';
import { VIEWS, buildBoard, dueCounts, factCounts, listCounts, summaryText, type BoardView } from '../tasks/board/model';
import { ListMenu } from '../tasks/board/ListMenu';
import { BoardEditor } from '../tasks/board/BoardEditor';
import { TaskMenu } from '../tasks/board/TaskMenu';
import { ChecklistPop } from '../tasks/board/ChecklistPop';
import { saveTick } from '../tasks/board/checklistTask';
import { useTaskMenu } from '../tasks/board/useTaskMenu';
import { REPEAT_CLEARED } from '../tasks/board/snooze';
import { subtaskAnnouncement } from '../tasks/board/subtaskTask';
import { useKnownSets } from '../meet/useKnownSets';
import { Sweep } from '../tasks/board/Sweep';
import { keepTask, readKept, sweepChip, sweepKnob, sweepQueue, sweepWeek } from '../tasks/board/sweepQueue';
import { useTasksBoard } from '../tasks/board/useTasksBoard';
import { usePendingTicks } from '../tasks/pendingTick';
import { visibleRows, updatedText, type TaskItem } from '../tasks/model';

/** The summary text after it has held still for `ms`, so a screen reader hears the settled answer, not every keystroke. */
function useSettled(text: string, ms: number): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const t = setTimeout(() => setSettled(text), ms);
    return () => clearTimeout(t);
  }, [text, ms]);
  return settled;
}

/** How long the summary holds still before it is announced. */
export const ANNOUNCE_MS = 1000;

/**
 * The Tasks place: every open task in four quadrant lanes (urgent and important, urgent, important,
 * neither), on the house frame (the left wing keeps the clock and the day line; the board takes the
 * two columns beside it). A slim row above the lanes holds the view chips (Today opens first: overdue
 * and due today, every list), Find and a summary. Rows open in place, one at a time.
 */
export function TasksPlace() {
  const t = useTasksBoard();
  const { complete } = t;
  const ticks = usePendingTicks(
    useCallback(
      (id: string) => {
        complete(id);
      },
      [complete],
    ),
  );
  const [view, setView] = useState<BoardView>('today');
  const [finding, setFinding] = useState(false);
  const [find, setFind] = useState('');
  // The List chip: null shows every list. Kept like the view chips, for as long as the place is open.
  const [pickedList, setList] = useState<string | null>(null);
  const [listMenu, setListMenu] = useState(false);
  const listBtn = useRef<HTMLButtonElement>(null);
  // The lists are read again with each good board read, so a list deleted in the task app leaves the menu (and the filter falls back).
  const known = useKnownSets(t.lastOk);
  // The editor over the board (v2-c): the task being edited, and the card that opened it (focus goes back to it on close).
  const [editId, setEditId] = useState<string | null>(null);
  const editFrom = useRef<{ el: HTMLElement | null; id: string; lane: string | null } | null>(null);
  // After a good Save: the saved task's card once the board read after the save has landed (it may have moved lane), else its old lane.
  const [savedFocus, setSavedFocus] = useState<{ id: string; lane: string | null } | null>(null);
  // Set once the post-save focus has run, so the close frame below never pulls focus back to a stale card after a fast read.
  const saveFocused = useRef(false);
  const { refresh } = t;
  const closeEditor = useCallback(
    (saved = false) => {
      setEditId(null);
      const from = editFrom.current;
      editFrom.current = null;
      saveFocused.current = false;
      requestAnimationFrame(() => {
        if (saveFocused.current) return;
        if (from?.el?.isConnected) from.el.focus();
        else document.querySelector<HTMLElement>(`.tb-row[data-task] .tb-main`)?.focus();
      });
      if (saved && from) void refresh().finally(() => setSavedFocus({ id: from.id, lane: from.lane }));
    },
    [refresh],
  );
  useEffect(() => {
    if (savedFocus === null) return;
    setSavedFocus(null);
    saveFocused.current = true;
    // The effect runs after the commit that shows the new read, so the card is found where it is now, by task id.
    const row = Array.from(document.querySelectorAll<HTMLElement>('.tb-row[data-task]')).find((el) => el.dataset.task === savedFocus.id);
    const card = row?.querySelector<HTMLElement>('.tb-main');
    if (card) card.focus();
    else Array.from(document.querySelectorAll<HTMLElement>('.tb-lane[data-lane]')).find((el) => el.dataset.lane === savedFocus.lane)?.focus();
  }, [savedFocus]);
  const findBtn = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!finding && refocus.current) {
      refocus.current = false;
      findBtn.current?.focus();
    }
  }, [finding]);
  // Create a Task: the always-open box in the left column. A fresh draft takes the view's due (Today on the Today view); a draft in
  // progress or in flight keeps its own.
  const draft = useAddDraft({ add: t.add, view, find });
  const { busy: addBusy, text: addText, setDue: setAddDue } = draft;
  useEffect(() => {
    if (!addBusy && addText === '') setAddDue(view === 'today' ? 'today' : null);
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps
  // The checklist pop-out (the card's count pill): the task and the pill. Counts its reads and ticks saw stand in for the board's
  // until the next board read lands.
  const [checkOpen, setCheckOpen] = useState<{ id: string; pill: HTMLElement } | null>(null);
  // The one lane grown over the horizon (tasks/board/useLaneGrow.ts).
  const [grownLane, setGrownLane] = useState<string | null>(null);
  const [pointedLane, setPointedLane] = useState<string | null>(null);
  const [checkSeen, setCheckSeen] = useState<{ at: number | null; counts: Record<string, { done: number; total: number }> }>({ at: null, counts: {} });
  const seen = checkSeen.at === t.lastOk ? checkSeen.counts : {};
  const lastOk = useRef(t.lastOk);
  lastOk.current = t.lastOk;
  // Counts a read or a tick saw, kept until the board's next read (a tick that lands after its pop-out closed still counts).
  const noteCounts = useCallback((id: string, c: { done: number; total: number }) => {
    const at = lastOk.current;
    setCheckSeen((cur) => ({ at, counts: { ...(cur.at === at ? cur.counts : {}), [id]: c } }));
  }, []);
  const rows = visibleRows(t.tasks, t.hidden).map((r) => (seen[r.id] && r.checklist ? { ...r, checklist: seen[r.id] } : r));
  // The Friday sweep: the chip counts stale tasks not settled this week. Every settled decision is in the week's stored record (read again when the
  // week changes), so a reload or the next Friday on a wall left running starts from the right set.
  const [sweeping, setSweeping] = useState<TaskItem[] | null>(null);
  // Expand: the sweep runs to the bottom of the wall, for this sweep only.
  const [sweepBig, setSweepBig] = useState(false);
  const sweepNow = new Date(t.now);
  const week = sweepWeek(sweepNow);
  const [settledCount, setSettledCount] = useState(0);
  const skipIds = useMemo(() => readKept(new Date(t.now)), [week, settledCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const sweepChipBtn = useRef<HTMLButtonElement>(null);
  const wasSweeping = useRef(false);
  useEffect(() => {
    if (sweeping === null && wasSweeping.current) (sweepChipBtn.current ?? findBtn.current)?.focus();
    wasSweeping.current = sweeping !== null;
  }, [sweeping]);
  const knob = sweepKnob();
  const queue = sweepQueue(rows, skipIds, sweepNow).slice(0, knob?.cap ?? undefined);
  const read = t.status === 'ready' || t.lastOk !== null;
  const chipCount = !read || sweeping !== null ? null : knob !== null ? (queue.length > 0 ? queue.length : null) : sweepChip(rows, skipIds, sweepNow);
  const menuLists = listCounts(rows, known.lists, view, find, new Date(t.now));
  // A chosen list that no longer exists (gone from the lists read and from every task) falls back to All lists.
  const list = pickedList !== null && menuLists.lists.some((l) => l.name.toLowerCase() === pickedList.toLowerCase()) ? pickedList : null;
  useEffect(() => {
    if (pickedList !== null && list === null) setList(null);
  }, [pickedList, list]);
  const board = buildBoard(rows, view, find, new Date(t.now), list);
  const onDone = (id: string) => (t.marks[id] === 'failed' ? t.complete(id) : ticks.tick(id));
  // The row menu (right-click, the ContextMenu key, Shift+F10 or a long press on a card). Open is a tap; Complete is the card's check circle.
  const menu = useTaskMenu(t, {
    openEditor: (id, row) => {
      const lane = row.closest<HTMLElement>('.tb-lane')?.dataset.lane ?? null;
      editFrom.current = { el: row, id, lane };
      setEditId(id);
    },
  });
  const menuTask = menu.open === null ? null : (rows.find((x) => x.id === menu.open!.id) ?? null);
  // A task done or gone elsewhere, the editor or the sweep opening: the menu closes.
  const menuGone = menu.open !== null && (menuTask === null || editId !== null || sweeping !== null || !menu.open.row.isConnected || ticks.pending.has(menu.open.id));
  const { close: closeMenu } = menu;
  useEffect(() => {
    if (menuGone) closeMenu(false);
  }, [menuGone, closeMenu]);
  const checkTask = checkOpen === null ? null : (rows.find((x) => x.id === checkOpen.id && (x.checklist?.total ?? 0) > 0) ?? null);
  // A task done or gone, the editor, the menu or the sweep opening, or the card drawn again elsewhere: the pop-out closes.
  const checkGone =
    checkOpen !== null && (checkTask === null || editId !== null || menu.open !== null || sweeping !== null || !checkOpen.pill.isConnected || ticks.pending.has(checkOpen.id));
  useEffect(() => {
    if (checkGone) setCheckOpen(null);
  }, [checkGone]);
  // The lane whose row menu or checklist pop-out is open.
  const heldLane = (menu.open?.row ?? checkOpen?.pill)?.closest<HTMLElement>('.tb-lane')?.dataset.lane ?? null;
  const closeCheck = useCallback((restore: boolean) => {
    setCheckOpen((cur) => {
      if (cur && restore) requestAnimationFrame(() => cur.pill.isConnected && cur.pill.focus());
      return null;
    });
  }, []);
  // Free today: the calendar's free time in the working day against the estimates on today's board, whatever view is showing.
  const day = useDayFeed(useVisible());
  const todayLanes = buildBoard(rows, 'today', '', new Date(t.now)).lanes;
  // After the working day ends, or while the calendar cannot be read, the card stays and reads "Day over" or "Calendar not read" (free is null).
  const dayOver = new Date(t.now).getHours() >= DAY_END_HOUR;
  const free = day.calendar === 'ok' && day.at !== null && !dayOver ? freeMinutes(day.events, t.now) : null;
  // The count cards and the facts line: a dash until the board has been read once.
  const unread = t.status === 'loading' || (t.lastOk === null && t.status !== 'ready');
  const counts = unread ? null : dueCounts(rows, new Date(t.now));
  const facts = unread ? null : factCounts(rows, new Date(t.now));
  const stale = t.status === 'error' && t.lastOk !== null ? updatedText(t.lastOk, t.now) : null;

  const summary = summaryText(board, list);
  // The task being edited, while it is still open on the service (a task done or gone elsewhere closes the editor).
  const editTask = editId === null ? null : (rows.find((x) => x.id === editId) ?? null);
  // The editor's checklist: the ids of this task's subtasks whose tick is being written (the board keys them task/sub).
  const subBusyOf = (id: string) => new Set([...t.subBusy].filter((k) => k.startsWith(`${id}/`)).map((k) => k.slice(id.length + 1)));
  const settledSummary = useSettled(summary, ANNOUNCE_MS);
  let note: string | null = null;
  if (t.status === 'unconfigured') note = 'Not set up';
  else if (t.status === 'loading') note = 'Loading tasks';
  else if (t.status === 'error' && t.lastOk === null) note = 'Tasks unavailable';

  return (
    <section className={`work tasks-place zones${sweeping !== null && sweepBig ? " sweep-big" : ""}`} data-place="tasks" aria-label="Tasks" inert={editTask !== null}>
      <div className="wing">
        <CountTiles counts={counts} />
        <FreeBar free={free} dayOver={dayOver} lanes={todayLanes} facts={facts} />
        <AddBar text={draft.text} lane={draft.lane} due={draft.due} busy={draft.busy} error={draft.error} onText={draft.setText} onLane={draft.setLane} onDue={draft.setDue} onSend={() => void draft.send()} onClearError={draft.clearError} />
      </div>
      <div className="tb">
        {sweeping === null && (
          <div className="tb-ctl">
            <div className="tb-chips" role="group" aria-label="View">
              {VIEWS.map(({ id, label }) => (
                <button key={id} type="button" className="tb-chip" aria-pressed={view === id} onClick={() => setView(id)}>
                  {label}
                </button>
              ))}
            </div>
            {finding ? (
              <label className="tb-find on">
                <IconSearch size={20} stroke={2} aria-hidden="true" />
                <input type="text" value={find} autoFocus placeholder="Title or tag" aria-label="Find a task" onChange={(e) => setFind(e.target.value)} />
                <button
                  type="button"
                  className="tb-find-x"
                  aria-label="Clear find"
                  onClick={() => {
                    refocus.current = true;
                    setFind('');
                    setFinding(false);
                  }}
                >
                  <IconX size={20} stroke={2} aria-hidden="true" />
                </button>
              </label>
            ) : (
              <button type="button" ref={findBtn} className="tb-chip tb-find" onClick={() => setFinding(true)}>
                <IconSearch size={20} stroke={2} aria-hidden="true" />
                Find
              </button>
            )}
            <button
              type="button"
              ref={listBtn}
              className="tb-chip tb-lists"
              aria-haspopup="menu"
              aria-expanded={listMenu}
              aria-pressed={list !== null}
              aria-label={list === null ? 'List: All lists' : `List: ${list}`}
              onClick={() => setListMenu((m) => !m)}
            >
              <IconList size={20} stroke={2} aria-hidden="true" />
              <span className="tb-lists-name">{list ?? 'All lists'}</span>
              <IconChevronDown size={18} stroke={2} aria-hidden="true" />
            </button>
            {listMenu && listBtn.current && (
              <ListMenu
                anchor={listBtn.current}
                current={list}
                all={menuLists.all}
                lists={menuLists.lists}
                onPick={(name) => {
                  setListMenu(false);
                  setList(name);
                  listBtn.current?.focus();
                }}
                onClose={(restore) => {
                  setListMenu(false);
                  if (restore) listBtn.current?.focus();
                }}
              />
            )}
            {chipCount !== null && (
              <button type="button" ref={sweepChipBtn} className="tb-chip tb-sweep" onClick={() => setSweeping(queue)}>
                <IconChecklist size={20} stroke={2} aria-hidden="true" />
                Friday sweep <b>{chipCount}</b>
              </button>
            )}
            {menu.note && (
              <button type="button" className={`tb-mnote ${menu.note.kind}`} aria-label={`${menu.note.text}. Clear`} onClick={menu.clearNote}>
                <span role={menu.note.kind === 'err' ? 'alert' : 'status'}>{menu.note.text}</span>
              </button>
            )}
            <span className="tb-sum">{note ?? stale ?? summary}</span>
            <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true">
              {note ?? stale ?? settledSummary}
            </span>
          </div>
        )}
        <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true" data-added="">
          {draft.note}
        </span>
        <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true" data-moved="">
          {t.moveNote}
        </span>
        <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true" data-due-note="">
          {t.dueNote}
        </span>
        <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true" data-est-note="">
          {t.estNote}
        </span>
        <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true" data-tag-note="">
          {t.tagNote}
        </span>
        <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true" data-sub-note="">
          {t.subNote}
        </span>
        {sweeping !== null && (
          <Sweep
            queue={sweeping}
            rows={rows}
            board={t}
            now={sweepNow}
            onSettle={(id) => {
              keepTask(id, new Date());
              setSettledCount((n) => n + 1);
            }}
            onClose={() => {
              setSweepBig(false);
              setSweeping(null);
            }}
            snooze={{ run: menu.snooze, busy: menu.snoozing, errors: menu.snoozeErrors, clear: menu.clearSnoozeError }}
            expanded={sweepBig}
            onExpand={setSweepBig}
          />
        )}
        {editTask && (
          <BoardEditor
            key={editTask.id}
            task={editTask}
            known={known}
            now={new Date(t.now)}
            onClose={(saved) => {
              t.clearSubError(editTask.id);
              closeEditor(saved);
            }}
            onSaved={() => void t.refresh()}
            subBusy={subBusyOf(editTask.id)}
            subError={t.subErrors[editTask.id]}
            onSubtask={(subId, done) => t.setSubtask(editTask.id, subId, done, subtaskAnnouncement(done))}
            held={menu.busy(editTask.id)}
            onRepeatCleared={() => menu.say({ kind: 'ok', text: REPEAT_CLEARED })}
          />
        )}
        {menu.open && menuTask && !menuGone && (
          <TaskMenu
            key={`${menu.open.id}:${menu.open.at?.x ?? 'k'}:${menu.open.at?.y ?? ''}`}
            task={menuTask}
            lists={known.lists}
            row={menu.open.row}
            at={menu.open.at}
            busy={menu.busy(menuTask.id)}
            confirm={menu.confirm === menuTask.id}
            onPick={(action) => menu.pick(menuTask, action)}
            onClose={menu.close}
          />
        )}
        {checkOpen && checkTask && !checkGone && (
          <ChecklistPop
            key={checkOpen.id}
            task={checkTask}
            pill={checkOpen.pill}
            busy={menu.busy(checkTask.id)}
            save={(run, alive) => {
              const id = checkTask.id;
              return saveTick((r) => menu.hold(id, r), run, { counts: (c) => noteCounts(id, c), late: (text) => menu.say({ kind: 'err', text }), alive });
            }}
            onCounts={(c) => noteCounts(checkTask.id, c)}
            onOpenTask={() => {
              const { id, pill } = checkOpen;
              setCheckOpen(null);
              const card = pill.closest('.tb-row')?.querySelector<HTMLElement>('.tb-main') ?? pill;
              editFrom.current = { el: card, id, lane: pill.closest<HTMLElement>('.tb-lane')?.dataset.lane ?? null };
              setEditId(id);
            }}
            onClose={closeCheck}
          />
        )}
        {sweeping === null && (
          <div className="tb-lanes">
            {board.lanes.map((lane) => (
              <BoardLane
                key={lane.id}
                lane={lane}
                now={t.now}
                marks={t.marks}
                pendingIds={ticks.pending}
                onOpen={(id) => {
                  // A tap opens the editor over the board (v2-c) in place of the old row that grew in its lane.
                  const el = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                  editFrom.current = { el, id, lane: lane.id };
                  setEditId(id);
                }}
                onDone={onDone}
                onUndo={ticks.undo}
                onMenu={menu.show}
                onChecklist={(id, pill) => {
                  if (checkOpen?.id === id) return closeCheck(true);
                  menu.close(false);
                  setCheckOpen({ id, pill });
                }}
                checklistId={checkOpen?.id ?? null}
                saving={menu.saving}
                grow={{ grown: grownLane, setGrown: setGrownLane, pointed: pointedLane, setPointed: setPointedLane, held: heldLane, covered: editId !== null }}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
