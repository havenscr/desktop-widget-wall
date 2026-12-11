import {
  IconArrowRight,
  IconArrowsMove,
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconBookmark,
  IconCalendar,
  IconCheck,
  IconChecklist,
  IconPlayerSkipForward,
} from "@tabler/icons-react";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { DatePanel } from "./DatePanel";
import { dueAnnouncement } from "./dueTask";
import { MoveMenu } from "./MoveMenu";
import { laneOf, type LaneId } from "./model";
import {
  laneTitle,
  laterOrder,
  nextWeekLine,
  overdueFact,
  sweepHeadline,
  untouchedFact,
} from "./sweepQueue";
import { dueDayOf, snoozeRows, type SnoozeResolved, type SnoozeRow, type SnoozeSlot } from "./snooze";
import type { TasksBoardState } from "./useTasksBoard";
import { agesText, detailFacts, estText, type TaskItem } from "../model";
import { TagGlyph } from "../tagIcons";
import { tagVars } from "../tagStyle";

type Kind = "kept" | "next" | "moved" | "closed" | "snoozed" | "skipped";
interface Decision {
  kind: Kind;
  lane?: LaneId;
  slot?: SnoozeSlot;
  /** The snooze row the slot came from (a day key); a retry sends that row's slot as it stands then. */
  row?: SnoozeRow["key"];
}

/** The Pick a day note when the snooze could not be sent (another write for the task is running). */
export const PICK_BUSY = "Not sent: this task is still saving. Try again in a moment";
/** The failed card's line when the snooze row it used is no longer offered (its hour has passed). */
export const SNOOZE_PASSED = "That time has passed; pick another";
/** The status line after Skip for now on the last open task. */
export const LAST_ONE = "Last one left: Skip again to leave it for next week";

/** The snooze write the sweep shares with the row menu: same command, same per-task lock. */
export interface SweepSnooze {
  /** Sends `wall2_task_snooze`; false, and nothing sent, while the task is busy. */
  run: (id: string, slot: SnoozeSlot) => boolean;
  busy: ReadonlySet<string>;
  errors: Readonly<Record<string, string>>;
  clear: (id: string) => void;
}

/** How many day keys the snooze row shows before Pick a day. */
const SNOOZE_KEYS = 5;

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The snooze keys for a task: the board's Snooze rows without Next Monday (Next week is that), at most five, in short words that fit
 * a key ("Tomorrow", "Sat 9 AM"; "Next Tuesday", "Dec 15"). */
export function sweepSnoozeKeys(
  task: Pick<TaskItem, "due_at" | "due_is_all_day">,
  now: Date,
): (SnoozeRow & { short: string; when: string })[] {
  const at: SnoozeResolved = {};
  const rows = snoozeRows(dueDayOf(task), now, at).filter((r) => r.key !== "next_mon").slice(0, SNOOZE_KEYS);
  const day = (k: string | undefined) => (k ? new Date(`${k}T12:00:00`) : null);
  return rows.map((r) => {
    if (r.key === "tomorrow_am" || r.key === "tomorrow_pm") {
      const d = day(at.tomorrow);
      return { ...r, short: "Tomorrow", when: d ? `${DAY[d.getDay()]} ${r.hint}` : r.hint };
    }
    if (r.key === "next_tue") {
      const d = day(at.next_tue);
      return { ...r, short: r.label, when: d ? `${MON[d.getMonth()]} ${d.getDate()}` : r.hint };
    }
    return { ...r, short: r.label, when: r.hint };
  });
}

/** How many tasks "Up next" lists. */
const UP_NEXT = 5;

/** What the task's last write said went wrong, in plain words, or null when it did not fail. */
function failureOf(
  d: Decision | undefined,
  id: string,
  t: TasksBoardState,
  sn: SweepSnooze,
): string | null {
  if (!d) return null;
  if (d.kind === "snoozed" && sn.errors[id] !== undefined)
    return `Could not snooze the task: ${sn.errors[id]}`;
  if (d.kind === "next" && t.dueErrors[id] !== undefined)
    return `Could not set the due date: ${t.dueErrors[id]}`;
  if (d.kind === "moved" && t.moveErrors[id] !== undefined)
    return `Could not move the task: ${t.moveErrors[id]}`;
  if (d.kind === "closed" && t.marks[id] === "failed")
    return "Could not close the task. It is still open";
  return null;
}

/** Decision input is ignored this long after a decision, so a double tap or a key repeat cannot land on the next task. */
export const DECIDE_LOCK_MS = 400;

type Phase = "open" | "pending" | "failed" | "settled";

/**
 * The Friday sweep: one stale task at a time on a card with four calls, and a row of snooze keys above them (the board's Snooze days,
 * without Next Monday, which Next week is, then Pick a day). Skip for now sends the task to the end of the pass once; a second Skip leaves
 * it skipped, and a skip is never stored, so next Friday asks again. Keep writes nothing, Next week is the Due write to the coming Monday,
 * Move opens the Move menu, Close is the done write. The card moves on at once. `queue` fixes the order when the sweep opens; each board read
 * (`rows`) then refreshes the cards and drops tasks that left the board. A decision counts as settled only once its write has succeeded
 * (`onSettle` stores it for the week). A write that fails keeps its place: its task comes back after the pass, with the reason, Try again and Skip.
 */
export function Sweep({
  queue,
  rows,
  board,
  now,
  onSettle,
  onClose,
  snooze,
  expanded,
  onExpand,
}: {
  queue: TaskItem[];
  rows: readonly TaskItem[];
  board: TasksBoardState;
  now: Date;
  onSettle: (id: string) => void;
  onClose: () => void;
  snooze: SweepSnooze;
  expanded: boolean;
  onExpand: (on: boolean) => void;
}) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [menu, setMenu] = useState(false);
  const [review, setReview] = useState<{ ids: string[]; done: string[] } | null>(null);
  /** Tasks skipped once, in the order they were skipped: they come after the rest of the pass. */
  const [later, setLater] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [pickNote, setPickNote] = useState<string | null>(null);
  /** Failed snoozes whose row has gone: their card asks for another time instead of Try again. */
  const [passed, setPassed] = useState<ReadonlySet<string>>(new Set());
  /** The task whose Skip for now changed nothing visible (it was the last open one). */
  const [lastSkip, setLastSkip] = useState<string | null>(null);
  const pickBox = useRef<HTMLDivElement>(null);
  const moveBtn = useRef<HTMLButtonElement>(null);
  const keepBtn = useRef<HTMLButtonElement>(null);
  const backBtn = useRef<HTMLButtonElement>(null);
  const lockUntil = useRef(0);
  const currentId = useRef<string | null>(null);
  const stored = useRef(new Set<string>());

  // The queue's order, with the current read's version of each task. A task that left the board before a decision is done elsewhere and drops out;
  // one decided here keeps its card (a closed task is gone from the next read).
  const byId = new Map(rows.map((t) => [t.id, t]));
  const items = queue.flatMap((q) => {
    const live = byId.get(q.id);
    return live ? [live] : decisions[q.id] !== undefined ? [q] : [];
  });
  const failed = (id: string) => failureOf(decisions[id], id, board, snooze);
  const phase = (id: string): Phase => {
    const d = decisions[id];
    if (!d) return "open";
    if (failed(id) !== null) return "failed";
    if (d.kind === "next" && board.dueBusy.has(id)) return "pending";
    if (d.kind === "moved" && board.moving.has(id)) return "pending";
    if (d.kind === "closed" && board.closing.has(id)) return "pending";
    if (d.kind === "snoozed" && snooze.busy.has(id)) return "pending";
    return "settled";
  };
  const open = laterOrder(
    items.filter((t) => phase(t.id) === "open"),
    later,
  );
  const failedItems = items.filter((t) => phase(t.id) === "failed");
  const settled = items.filter((t) => phase(t.id) === "settled");
  const candidate = review
    ? items.find((t) => review.ids.includes(t.id) && !review.done.includes(t.id) && phase(t.id) === "failed")
    : undefined;
  const current = open[0] ?? candidate ?? null;
  currentId.current = current?.id ?? null;
  const backStep = current === null && failedItems.length > 0;
  const tally = (k: Kind) => settled.filter((t) => decisions[t.id]!.kind === k).length;
  const total = items.length;
  const position = Math.min(total, settled.length + 1);

  // Only a write that has succeeded is stored for the week; a skip is not.
  const persist = () => {
    for (const t of settled) {
      if (decisions[t.id]!.kind === "skipped" || stored.current.has(t.id)) continue;
      stored.current.add(t.id);
      onSettle(t.id);
    }
  };
  const settledKey = settled.map((t) => t.id).join("\u0000");
  useEffect(persist, [settledKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    (current ? keepBtn : backBtn).current?.focus();
  }, [current?.id, backStep]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setMenu(false);
    setPicking(false);
    setPickNote(null);
  }, [current?.id]);
  // Finishing the pass returns the sweep to its normal size. `expanded` is read through a ref: only the pass ending runs this.
  const expandedNow = useRef(expanded);
  expandedNow.current = expanded;
  const passOver = current === null;
  useEffect(() => {
    if (passOver && expandedNow.current) onExpand(false);
  }, [passOver, onExpand]);

  const close = () => {
    persist();
    onExpand(false);
    onClose();
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape" && picking) {
      e.preventDefault();
      setPicking(false);
      setPickNote(null);
      requestAnimationFrame(() => pickBox.current?.querySelector<HTMLElement>(".sw-key.pick")?.focus());
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter" && e.repeat) e.preventDefault();
  };
  /** A decision tap counts only when the lock is over and the tapped key belongs to the task now showing. */
  const allowed = (e: MouseEvent<HTMLElement>, task: TaskItem) =>
    Date.now() >= lockUntil.current &&
    e.currentTarget.dataset.task === task.id &&
    currentId.current === task.id;
  const decide = (id: string, d: Decision) => {
    lockUntil.current = Date.now() + DECIDE_LOCK_MS;
    setLastSkip(null);
    if (passed.has(id))
      setPassed((p) => {
        const n = new Set(p);
        n.delete(id);
        return n;
      });
    if (review?.ids.includes(id))
      setReview((r) => (r ? { ...r, done: [...r.done, id] } : r));
    setDecisions((m) => ({ ...m, [id]: d }));
  };

  const keep = (task: TaskItem) => decide(task.id, { kind: "kept" });
  const nextWeek = (task: TaskItem) => {
    board.clearDueError(task.id);
    board.setDue(
      task.id,
      "next_week",
      dueAnnouncement("next_week", now, false),
    );
    decide(task.id, { kind: "next" });
  };
  const moveTo = (task: TaskItem, lane: LaneId) => {
    board.clearMoveError(task.id);
    board.move(task.id, lane);
    decide(task.id, { kind: "moved", lane });
  };
  const closeTask = (task: TaskItem) => {
    board.complete(task.id);
    decide(task.id, { kind: "closed" });
  };
  /** Sends the snooze and records the decision; false, with nothing recorded, when the write was refused (the task is busy). */
  const snoozeTo = (task: TaskItem, slot: SnoozeSlot, row?: SnoozeRow["key"]) => {
    if (!snooze.run(task.id, slot)) return false;
    decide(task.id, { kind: "snoozed", slot, row });
    return true;
  };
  const retry = (task: TaskItem) => {
    const d = decisions[task.id];
    if (!d) return;
    if (d.kind === "snoozed" && d.slot) {
      if (d.row === undefined) return void snoozeTo(task, d.slot);
      // A day key's slot is resolved again: "Later today" past its hour is another hour, or gone.
      const row = snoozeRows(dueDayOf(task), new Date(Date.now())).find((r) => r.key === d.row);
      if (row) return void snoozeTo(task, row.slot, row.key);
      setPassed((p) => new Set(p).add(task.id));
      return;
    }
    if (d.kind === "next") nextWeek(task);
    else if (d.kind === "moved" && d.lane) moveTo(task, d.lane);
    else if (d.kind === "closed") closeTask(task);
  };
  const skip = (task: TaskItem) => {
    board.clearDueError(task.id);
    board.clearMoveError(task.id);
    snooze.clear(task.id);
    decide(task.id, { kind: "skipped" });
  };
  /** Skip for now: to the end of the pass the first time, skipped for this pass the second; a failed write's card is skipped at once. */
  const skipForNow = (task: TaskItem) => {
    if (phase(task.id) === "failed" || later.includes(task.id)) return skip(task);
    lockUntil.current = Date.now() + DECIDE_LOCK_MS;
    setLater((l) => [...l, task.id]);
    // The last open task comes straight back: say so, or the tap looks lost.
    setLastSkip(open.some((t) => t.id !== task.id) ? null : task.id);
  };
  /** Keeps Tab inside Pick a day while it is open. */
  const trap = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button, input")].filter((x) => !x.hasAttribute("disabled"));
    if (all.length === 0) return;
    const first = all[0]!;
    const last = all[all.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const tallyRows: [string, number][] = [
    ["Kept", tally("kept")],
    ["Next week", tally("next")],
    ["Moved", tally("moved")],
    ["Closed", tally("closed")],
    ["Snoozed", tally("snoozed")],
  ];
  if (tally("skipped") > 0) tallyRows.push(["Skipped", tally("skipped")]);

  const gone = current !== null && passed.has(current.id);
  const reason = current ? (gone ? SNOOZE_PASSED : failed(current.id)) : null;
  const waiting = current ? failedItems.filter((t) => t.id !== current.id).length : 0;
  const lane = current ? laneTitle(current) : null;
  const late = current ? overdueFact(current, now) : null;
  const idle = current ? untouchedFact(current, now) : null;
  const est = current ? estText(current.est) : null;
  const dayKeys = current ? sweepSnoozeKeys(current, now) : [];
  const facts = current
    ? [
        current.list,
        ...detailFacts(current),
        agesText(
          { created_at: current.created_at, updated_at: undefined },
          now,
        ),
      ].filter((x): x is string => !!x)
    : [];
  const upNext = current
    ? [
        ...open,
        ...items.filter(
          (t) =>
            review !== null &&
            review.ids.includes(t.id) &&
            !review.done.includes(t.id) &&
            phase(t.id) === "failed",
        ),
      ]
        .filter((t) => t.id !== current.id)
        .slice(0, UP_NEXT)
    : [];

  return (
    <div
      className={`sw${expanded ? " big" : ""}`}
      role="region"
      aria-label="Friday sweep"
      onKeyDown={keys}
    >
      <div className="sw-hd">
        <span className="sw-title">
          <IconChecklist size={22} stroke={2} aria-hidden="true" />
          Weekly sweep
        </span>
        <span className="sw-sub">{sweepHeadline(total)}</span>
        <button
          type="button"
          className="tb-chip sw-expand-btn"
          onClick={() => onExpand(!expanded)}
        >
          {expanded ? (
            <IconArrowsMinimize size={18} stroke={2} aria-hidden="true" />
          ) : (
            <IconArrowsMaximize size={18} stroke={2} aria-hidden="true" />
          )}
          {expanded ? "Shrink" : "Expand"}
        </button>
        <button type="button" className="tb-chip sw-done-btn" onClick={close}>
          Done for now
        </button>
      </div>
      <span
        className="u-sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {current ? `Task ${position} of ${total}` : "Sweep done"}
      </span>
      <div className="sw-body">
        <aside className="sw-side" aria-label="Progress">
          <span className="sw-cap">TASK</span>
          <span className="sw-count">
            <b>{current ? position : total}</b> of {total}
          </span>
          <span className="sw-prog" aria-hidden="true">
            <i
              style={{
                width: `${total === 0 ? 100 : Math.round((settled.length / total) * 100)}%`,
              }}
            />
          </span>
          {waiting > 0 && (
            <span className="sw-note">
              {waiting} did not save, back to {waiting === 1 ? "it" : "them"} after
            </span>
          )}
          <dl className="sw-tally">
            {tallyRows.map(([label, n]) => (
              <div key={label} data-tally={label}>
                <dt>{label}</dt>
                <dd>{n}</dd>
              </div>
            ))}
          </dl>
        </aside>
        {current && lane ? (
          <section
            className="sw-card"
            data-lane={lane.id}
            data-task={current.id}
            aria-label="Task"
          >
            <span className="sw-lane">
              <i aria-hidden="true" />
              {lane.title}
            </span>
            <button
              type="button"
              className="tb-chip sw-skip"
              data-task={current.id}
              onClick={(e) => allowed(e, current) && skipForNow(current)}
            >
              <IconPlayerSkipForward size={18} stroke={2} aria-hidden="true" />
              Skip <small>for now</small>
            </button>
            <h2
              className={`sw-name${current.title.length > 70 ? " long" : ""}`}
            >
              {current.title}
            </h2>
            <p className="sw-facts">
              {late && <span className="late">{late}</span>}
              {idle && <span>{idle}</span>}
              {est && <span>{est}</span>}
            </p>
            <p className="sw-facts sw-more">
              {(current.tags ?? []).slice(0, 2).map((tag, i) => (
                <span
                  key={`${tag.label}-${i}`}
                  className={`t-tag tb-tag${tag.color ? "" : " t-none"}`}
                  style={tagVars(tag)}
                >
                  <TagGlyph name={tag.icon} size={16} />
                  {tag.label}
                </span>
              ))}
              {facts.map((f) => (
                <span key={f}>{f}</span>
              ))}
            </p>
            {reason && (
              <p className="sw-err" role="alert">
                <span>{reason}</span>
                {!gone && (
                  <button
                    type="button"
                    className="tb-chip"
                    data-task={current.id}
                    onClick={(e) => allowed(e, current) && retry(current)}
                  >
                    Try again
                  </button>
                )}
                <button
                  type="button"
                  className="tb-chip"
                  data-task={current.id}
                  onClick={(e) => allowed(e, current) && skip(current)}
                >
                  Skip
                </button>
              </p>
            )}
            {lastSkip === current.id && (
              <p className="sw-last" role="status">
                {LAST_ONE}
              </p>
            )}
            <div className="sw-snz" ref={pickBox}>
              {picking ? (
                <div className="sw-date" role="dialog" aria-label="Pick a day" onKeyDown={trap}>
                  <DatePanel
                    now={now}
                    busy={snooze.busy.has(current.id)}
                    note={pickNote}
                    onBack={() => {
                      setPicking(false);
                      setPickNote(null);
                      requestAnimationFrame(() => pickBox.current?.querySelector<HTMLElement>(".sw-key.pick")?.focus());
                    }}
                    onPick={(slot) => {
                      if (Date.now() < lockUntil.current || currentId.current !== current.id) return;
                      // The panel closes only once the write is on its way; a refused one keeps it open and says why.
                      if (snoozeTo(current, slot)) {
                        setPicking(false);
                        setPickNote(null);
                      } else setPickNote(PICK_BUSY);
                    }}
                  />
                </div>
              ) : (
                <>
                  <span className="sw-snz-cap" id="sw-snz-cap">
                    Or snooze to
                  </span>
                  <div
                    className="sw-snz-keys"
                    role="group"
                    aria-labelledby="sw-snz-cap"
                    style={{ gridTemplateColumns: `repeat(${dayKeys.length + 1}, minmax(0, 1fr))` }}
                  >
                    {dayKeys.map((r) => (
                      <button
                        key={r.key}
                        type="button"
                        className="sw-key snz"
                        data-task={current.id}
                        data-slot={r.slot}
                        onClick={(e) => allowed(e, current) && snoozeTo(current, r.slot, r.key)}
                      >
                        <span className="sw-key-l">{r.short}</span>
                        <span className="sw-key-s">{r.when}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      className="sw-key snz pick"
                      aria-haspopup="dialog"
                      data-task={current.id}
                      onClick={(e) => {
                        if (!allowed(e, current)) return;
                        setPicking(true);
                        requestAnimationFrame(() => pickBox.current?.querySelector<HTMLElement>(".sw-date input")?.focus());
                      }}
                    >
                      <span className="sw-key-l">
                        <IconCalendar size={20} stroke={2} aria-hidden="true" />
                        Pick a day
                      </span>
                      <span className="sw-key-s">Date and time</span>
                    </button>
                  </div>
                </>
              )}
            </div>
            <div className="sw-keys">
              <button
                type="button"
                ref={keepBtn}
                className="sw-key keep"
                data-task={current.id}
                onClick={(e) => allowed(e, current) && keep(current)}
              >
                <span className="sw-key-l">
                  <IconBookmark size={22} stroke={2} aria-hidden="true" />
                  Keep
                </span>
                <span className="sw-key-s">Ask again next Friday</span>
              </button>
              <button
                type="button"
                className="sw-key next"
                data-task={current.id}
                onClick={(e) => allowed(e, current) && nextWeek(current)}
              >
                <span className="sw-key-l">
                  <IconArrowRight size={22} stroke={2} aria-hidden="true" />
                  Next week
                </span>
                <span className="sw-key-s">{nextWeekLine(now)}</span>
              </button>
              <button
                type="button"
                ref={moveBtn}
                className="sw-key move"
                aria-haspopup="menu"
                aria-expanded={menu}
                data-task={current.id}
                onClick={(e) => allowed(e, current) && setMenu((o) => !o)}
              >
                <span className="sw-key-l">
                  <IconArrowsMove size={22} stroke={2} aria-hidden="true" />
                  Move
                </span>
                <span className="sw-key-s">Pick one of four</span>
              </button>
              <button
                type="button"
                className="sw-key close"
                data-task={current.id}
                onClick={(e) => allowed(e, current) && closeTask(current)}
              >
                <span className="sw-key-l">
                  <IconCheck size={22} stroke={2} aria-hidden="true" />
                  Close
                </span>
                <span className="sw-key-s">Ticks it done</span>
              </button>
            </div>
            {menu && moveBtn.current && (
              <MoveMenu
                anchor={moveBtn.current}
                current={laneOf(current.quadrant)}
                onPick={(l) => {
                  setMenu(false);
                  if (Date.now() >= lockUntil.current && currentId.current === current.id)
                    moveTo(current, l);
                }}
                onClose={(restore) => {
                  setMenu(false);
                  if (restore) moveBtn.current?.focus();
                }}
              />
            )}
          </section>
        ) : (
          <section
            className="sw-card sw-end"
            aria-label={backStep ? "Not saved" : "Sweep done"}
          >
            <h2 className="sw-name">
              {backStep
                ? "Not everything saved"
                : total === 0
                  ? "Nothing to sweep"
                  : "Sweep done"}
            </h2>
            <p className="sw-facts">
              <span>
                {tally("kept")} kept, {tally("next")} due next week,{" "}
                {tally("moved")} moved, {tally("closed")} closed,{" "}
                {tally("snoozed")} snoozed
                {tally("skipped") > 0 ? `, ${tally("skipped")} skipped` : ""}
              </span>
            </p>
            <div className="sw-keys sw-endkeys">
              {backStep && (
                <button
                  type="button"
                  ref={backBtn}
                  className="sw-key keep"
                  onClick={() =>
                    setReview({ ids: failedItems.map((t) => t.id), done: [] })
                  }
                >
                  <span className="sw-key-l">
                    Back to {failedItems.length} that did not save
                  </span>
                </button>
              )}
              <button
                type="button"
                ref={backStep ? undefined : backBtn}
                className="sw-key keep"
                onClick={close}
              >
                <span className="sw-key-l">Back to the board</span>
              </button>
            </div>
          </section>
        )}
        <aside className="sw-up" aria-label="Up next">
          <span className="sw-cap">UP NEXT</span>
          <ul>
            {upNext.map((t) => (
              <li key={t.id} data-lane={laneOf(t.quadrant)}>
                <i aria-hidden="true" />
                <span>{t.title}</span>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
