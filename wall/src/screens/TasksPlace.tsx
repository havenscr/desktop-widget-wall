import { IconPlus, IconSearch, IconX } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AddBar } from '../tasks/board/AddBar';
import { BoardLane } from '../tasks/board/BoardLane';
import { NowSlots } from '../tasks/board/NowSlots';
import { NOW_MAX, pruneAfterMisses, useNowSlots } from '../tasks/board/nowStore';
import { useAddDraft } from '../tasks/board/useAddDraft';
import { dueAnnouncement, dueFields, type DueChoice } from '../tasks/board/dueTask';
import { estimateAnnouncement, type EstimateChoice } from '../tasks/board/estimateTask';
import { VIEWS, buildBoard, inView, summaryText, type BoardView } from '../tasks/board/model';
import { useTasksBoard } from '../tasks/board/useTasksBoard';
import { usePendingTicks } from '../tasks/pendingTick';
import { visibleRows, updatedText } from '../tasks/model';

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
  // Ids finished from here: once a read no longer lists one, its slot frees at once (the owner finished it; no second read needed).
  const finished = useRef(new Set<string>());
  const { complete } = t;
  const ticks = usePendingTicks(
    useCallback(
      (id: string) => {
        finished.current.add(id);
        complete(id);
      },
      [complete],
    ),
  );
  const now = useNowSlots();
  const [view, setView] = useState<BoardView>('today');
  const [finding, setFinding] = useState(false);
  const [find, setFind] = useState('');
  const [pickedId, setOpenId] = useState<string | null>(null);
  const findBtn = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!finding && refocus.current) {
      refocus.current = false;
      findBtn.current?.focus();
    }
  }, [finding]);
  // Quick add: the bar stands in for the view chips; closing it returns focus to the Add button.
  const [adding, setAdding] = useState(false);
  const draft = useAddDraft({ add: t.add, view, find });
  const addBtn = useRef<HTMLButtonElement>(null);
  const refocusAdd = useRef(false);
  useEffect(() => {
    if (!adding && refocusAdd.current) {
      refocusAdd.current = false;
      addBtn.current?.focus();
    }
  }, [adding]);
  const { busy: addBusy, text: addText, clearError, setDue: setAddDue } = draft;
  const openAdd = () => {
    // A fresh draft takes the view's due; a draft in progress or in flight keeps its own.
    if (!addBusy && addText === '') setAddDue(view === 'today' ? 'today' : null);
    setAdding(true);
  };
  const closeAdd = () => {
    refocusAdd.current = true;
    // A reason already seen goes; one from a write still in flight arrives later and waits for the next open.
    if (!addBusy) clearError();
    setAdding(false);
  };
  const rows = visibleRows(t.tasks, t.hidden);
  const board = buildBoard(rows, view, find, new Date(t.now));
  // An open row whose task left the board (done, hidden by a view or Find, gone from the service) closes.
  const openId = pickedId !== null && board.lanes.some((l) => l.tasks.some((x) => x.id === pickedId)) ? pickedId : null;
  useEffect(() => {
    if (pickedId !== null && openId === null) setOpenId(null);
  }, [pickedId, openId]);
  // Every read drops the Now ids that are no longer open (done elsewhere, deleted).
  // An id goes only after two successful reads in a row miss it, so one empty or partial read cannot wipe the slots.
  const { prune } = now;
  const misses = useRef(new Map<string, number>());
  // Misses are counted once per read: this runs only when a read lands (t.lastOk rises with every read), never when a tick fades out or a task is moved.
  useEffect(() => {
    if (t.lastOk === null) return;
    const open = new Set(t.tasks.map((x) => x.id));
    prune(pruneAfterMisses(now.ids, open, misses.current).filter((id) => !t.hidden.has(id) && !(finished.current.has(id) && !open.has(id))));
  }, [t.lastOk, prune]); // eslint-disable-line react-hooks/exhaustive-deps
  // A task ticked and faded out is known done: its id goes at once, with no miss counted.
  useEffect(() => {
    if (t.hidden.size === 0) return;
    const gone = now.ids.filter((id) => t.hidden.has(id));
    if (gone.length > 0) prune(now.ids.filter((id) => !t.hidden.has(id)));
  }, [t.hidden, prune]); // eslint-disable-line react-hooks/exhaustive-deps
  // The slots show the open tasks the ids name; a task ticked and faded out leaves its slot at once.
  const nowTasks = now.ids.flatMap((id) => rows.find((x) => x.id === id) ?? []);
  // The same Set while the ids hold still, so the lanes' measure effect does not rerun on every render.
  const nowKey = nowTasks.map((x) => x.id).join('\u0000');
  const nowIds = useMemo(() => new Set(nowKey === '' ? [] : nowKey.split('\u0000')), [nowKey]);
  const nowFull = nowTasks.length >= NOW_MAX;
  const onDone = (id: string) => (t.marks[id] === 'failed' ? (finished.current.add(id), t.complete(id)) : ticks.tick(id));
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
  const onNow = (id: string) => {
    // A task that just faded out may still hold an id; clear those first so they cannot block a slot.
    prune(rows.map((x) => x.id));
    now.add(id);
  };
  const stale = t.status === 'error' && t.lastOk !== null ? updatedText(t.lastOk, t.now) : null;

  const summary = summaryText(board);
  const settledSummary = useSettled(summary, ANNOUNCE_MS);
  let note: string | null = null;
  if (t.status === 'unconfigured') note = 'Not set up';
  else if (t.status === 'loading') note = 'Loading tasks';
  else if (t.status === 'error' && t.lastOk === null) note = 'Tasks unavailable';

  return (
    <section className="work tasks-place zones" data-place="tasks" aria-label="Tasks">
      <div className="wing">
        <NowSlots tasks={nowTasks} now={t.now} marks={t.marks} pendingIds={ticks.pending} onDone={onDone} onUndo={ticks.undo} onOut={now.remove} />
      </div>
      <div className="tb">
        <div className="tb-ctl">
          {adding ? (
            <AddBar
              text={draft.text}
              lane={draft.lane}
              due={draft.due}
              busy={draft.busy}
              onText={draft.setText}
              onLane={draft.setLane}
              onDue={draft.setDue}
              onSend={() => void draft.send()}
              onClose={closeAdd}
            />
          ) : (
            <div className="tb-chips" role="group" aria-label="View">
              {VIEWS.map(({ id, label }) => (
                <button key={id} type="button" className="tb-chip" aria-pressed={view === id} onClick={() => setView(id)}>
                  {label}
                </button>
              ))}
            </div>
          )}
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
          {!adding && (
            <button type="button" ref={addBtn} className="tb-chip tb-add" onClick={openAdd}>
              <IconPlus size={20} stroke={2} aria-hidden="true" />
              Add
            </button>
          )}
          {draft.error !== null ? (
            <span className="tb-sum tb-adderr" role="alert">
              {draft.error}
            </span>
          ) : (
            <span className="tb-sum">{note ?? stale ?? summary}</span>
          )}
          <span className="u-sr-only" role="status" aria-live="polite" aria-atomic="true">
            {note ?? stale ?? settledSummary}
          </span>
        </div>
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
                setOpenId((cur) => (cur === id ? null : id));
              }}
              nowIds={nowIds}
              nowFull={nowFull}
              onDone={onDone}
              onUndo={ticks.undo}
              onNow={onNow}
              onNowOut={now.remove}
              moving={t.moving}
              moveErrors={t.moveErrors}
              onMove={t.move}
              dueBusy={t.dueBusy}
              dueErrors={t.dueErrors}
              onDue={onDue}
              estBusy={t.estBusy}
              estErrors={t.estErrors}
              onEstimate={onEstimate}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
