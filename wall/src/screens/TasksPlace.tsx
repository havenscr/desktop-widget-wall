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
import { dueAnnouncement, dueFields, type DueChoice } from '../tasks/board/dueTask';
import { estimateAnnouncement, type EstimateChoice } from '../tasks/board/estimateTask';
import { tagAnnouncement } from '../tasks/board/tagsTask';
import { subtaskAnnouncement } from '../tasks/board/subtaskTask';
import { VIEWS, buildBoard, dueCounts, factCounts, inView, listCounts, summaryText, type BoardView } from '../tasks/board/model';
import { ListMenu } from '../tasks/board/ListMenu';
import { BoardEditor } from '../tasks/board/BoardEditor';
import { useKnownSets } from '../meet/useKnownSets';
import { Sweep } from '../tasks/board/Sweep';
import { keepTask, readKept, sweepChip, sweepKnob, sweepQueue, sweepWeek } from '../tasks/board/sweepQueue';
import { useTasksBoard } from '../tasks/board/useTasksBoard';
import { usePendingTicks } from '../tasks/pendingTick';
import { visibleRows, updatedText, type TaskItem, type TaskTag } from '../tasks/model';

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
  const [pickedId, setOpenId] = useState<string | null>(null);
  // The List chip: null shows every list. Kept like the view chips, for as long as the place is open.
  const [pickedList, setList] = useState<string | null>(null);
  const [listMenu, setListMenu] = useState(false);
  const listBtn = useRef<HTMLButtonElement>(null);
  const known = useKnownSets();
  // The editor over the board (v2-c): the task being edited, and the card that opened it (focus goes back to it on close).
  const [editId, setEditId] = useState<string | null>(null);
  const editFrom = useRef<HTMLElement | null>(null);
  const closeEditor = useCallback(() => {
    setEditId(null);
    const from = editFrom.current;
    editFrom.current = null;
    requestAnimationFrame(() => {
      if (from?.isConnected) from.focus();
      else document.querySelector<HTMLElement>(`.tb-row[data-task] .tb-main`)?.focus();
    });
  }, []);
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
  const rows = visibleRows(t.tasks, t.hidden);
  // The Friday sweep: the chip counts stale tasks not settled this week. Every settled decision is in the week's stored record (read again when the
  // week changes), so a reload or the next Friday on a wall left running starts from the right set.
  const [sweeping, setSweeping] = useState<TaskItem[] | null>(null);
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
  // An open row whose task left the board (done, hidden by a view or Find, gone from the service) closes.
  const openId = pickedId !== null && board.lanes.some((l) => l.tasks.some((x) => x.id === pickedId)) ? pickedId : null;
  useEffect(() => {
    if (pickedId !== null && openId === null) setOpenId(null);
  }, [pickedId, openId]);
  const onDone = (id: string) => (t.marks[id] === 'failed' ? t.complete(id) : ticks.tick(id));
  // A due pick: announced with whether the row stays in this view (the board shows it at once, so a row can leave).
  const { setDue } = t;
  const onDue = (id: string, choice: DueChoice) => {
    const task = rows.find((x) => x.id === id);
    const at = new Date();
    const fields = dueFields(choice, at);
    if (!task || fields === null) return;
    const stays = inView({ ...task, ...fields }, view, at);
    setDue(id, choice, dueAnnouncement(choice, at, !stays));
  };
  // An estimate pick: announced; the row stays in every view (no view filters by estimate).
  const { setEstimate } = t;
  const onEstimate = (id: string, choice: EstimateChoice) => {
    if (!rows.some((x) => x.id === id)) return;
    setEstimate(id, choice, estimateAnnouncement(choice));
  };
  // A tag tick: announced; the row stays in every view (no view filters by tag).
  const { setTags } = t;
  const onTags = (id: string, next: TaskTag[], pick: TaskTag, added: boolean) => {
    if (!rows.some((x) => x.id === id)) return;
    setTags(id, next, tagAnnouncement(pick, added));
  };
  // A subtask tick: announced; the row stays open and in every view.
  const { setSubtask } = t;
  const onSubtask = (id: string, subId: string, done: boolean) => {
    if (!rows.some((x) => x.id === id)) return;
    setSubtask(id, subId, done, subtaskAnnouncement(done));
  };
  // A failed subtask tick opens its row again so its reason is in view.
  const subErrorKey = Object.keys(t.subErrors).join('\u0000');
  const seenSubErrors = useRef('');
  useEffect(() => {
    const ids = subErrorKey === '' ? [] : subErrorKey.split('\u0000');
    const fresh = ids.filter((id) => !seenSubErrors.current.split('\u0000').includes(id));
    seenSubErrors.current = subErrorKey;
    const back = fresh.find((id) => board.lanes.some((l) => l.tasks.some((x) => x.id === id)));
    if (back !== undefined) setOpenId(back);
  }, [subErrorKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // A failed tag change opens its row again so its reason is in view.
  const tagErrorKey = Object.keys(t.tagErrors).join('\u0000');
  const seenTagErrors = useRef('');
  useEffect(() => {
    const ids = tagErrorKey === '' ? [] : tagErrorKey.split('\u0000');
    const fresh = ids.filter((id) => !seenTagErrors.current.split('\u0000').includes(id));
    seenTagErrors.current = tagErrorKey;
    const back = fresh.find((id) => board.lanes.some((l) => l.tasks.some((x) => x.id === id)));
    if (back !== undefined) setOpenId(back);
  }, [tagErrorKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // A failed estimate change opens its row again so its reason is in view.
  const estErrorKey = Object.keys(t.estErrors).join('\u0000');
  const seenEstErrors = useRef('');
  useEffect(() => {
    const ids = estErrorKey === '' ? [] : estErrorKey.split('\u0000');
    const fresh = ids.filter((id) => !seenEstErrors.current.split('\u0000').includes(id));
    seenEstErrors.current = estErrorKey;
    const back = fresh.find((id) => board.lanes.some((l) => l.tasks.some((x) => x.id === id)));
    if (back !== undefined) setOpenId(back);
  }, [estErrorKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // A failed due change brings its row back; the row opens again so its reason is in view.
  const dueErrorKey = Object.keys(t.dueErrors).join('\u0000');
  const seenDueErrors = useRef('');
  useEffect(() => {
    const ids = dueErrorKey === '' ? [] : dueErrorKey.split('\u0000');
    const fresh = ids.filter((id) => !seenDueErrors.current.split('\u0000').includes(id));
    seenDueErrors.current = dueErrorKey;
    const back = fresh.find((id) => board.lanes.some((l) => l.tasks.some((x) => x.id === id)));
    if (back !== undefined) setOpenId(back);
  }, [dueErrorKey]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const settledSummary = useSettled(summary, ANNOUNCE_MS);
  let note: string | null = null;
  if (t.status === 'unconfigured') note = 'Not set up';
  else if (t.status === 'loading') note = 'Loading tasks';
  else if (t.status === 'error' && t.lastOk === null) note = 'Tasks unavailable';

  return (
    <section className="work tasks-place zones" data-place="tasks" aria-label="Tasks">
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
            onClose={() => setSweeping(null)}
          />
        )}
        {editTask && <BoardEditor key={editTask.id} task={editTask} known={known} now={new Date(t.now)} onClose={closeEditor} onSaved={() => void t.refresh()} />}
        {sweeping === null && (
          <div className="tb-lanes">
            {board.lanes.map((lane) => (
              <BoardLane
                key={lane.id}
                lane={lane}
                now={t.now}
                marks={t.marks}
                pendingIds={ticks.pending}
                openId={openId}
                onToggle={(id) => {
                  t.clearMoveError(id);
                  t.clearDueError(id);
                  t.clearEstError(id);
                  t.clearTagError(id);
                  t.clearSubError(id);
                  // A tap opens the editor over the board (v2-c) in place of the old row that grew in its lane.
                  editFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                  setEditId(id);
                }}
                onDone={onDone}
                onUndo={ticks.undo}
                moving={t.moving}
                moveErrors={t.moveErrors}
                onMove={t.move}
                dueBusy={t.dueBusy}
                dueErrors={t.dueErrors}
                onDue={onDue}
                estBusy={t.estBusy}
                estErrors={t.estErrors}
                onEstimate={onEstimate}
                tagBusy={t.tagBusy}
                tagErrors={t.tagErrors}
                onTags={onTags}
                subBusy={t.subBusy}
                subErrors={t.subErrors}
                onSubtask={onSubtask}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
