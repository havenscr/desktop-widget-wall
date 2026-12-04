import {
  IconArrowRight,
  IconArrowsMove,
  IconBookmark,
  IconCheck,
  IconChecklist,
} from "@tabler/icons-react";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { dueAnnouncement } from "./dueTask";
import { MoveMenu } from "./MoveMenu";
import { laneOf, type LaneId } from "./model";
import {
  laneTitle,
  nextWeekLine,
  overdueFact,
  sweepHeadline,
  untouchedFact,
} from "./sweepQueue";
import type { TasksBoardState } from "./useTasksBoard";
import { agesText, detailFacts, estText, type TaskItem } from "../model";
import { TagGlyph } from "../tagIcons";
import { tagVars } from "../tagStyle";

type Kind = "kept" | "next" | "moved" | "closed" | "skipped";
interface Decision {
  kind: Kind;
  lane?: LaneId;
}

/** How many tasks "Up next" lists. */
const UP_NEXT = 5;

/** What the task's last write said went wrong, in plain words, or null when it did not fail. */
function failureOf(
  d: Decision | undefined,
  id: string,
  t: TasksBoardState,
): string | null {
  if (!d) return null;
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
 * The Friday sweep: one stale task at a time on a card with four calls. Keep writes nothing, Next week is the Due write to the coming Monday,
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
}: {
  queue: TaskItem[];
  rows: readonly TaskItem[];
  board: TasksBoardState;
  now: Date;
  onSettle: (id: string) => void;
  onClose: () => void;
}) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [menu, setMenu] = useState(false);
  const [review, setReview] = useState<{ ids: string[]; done: string[] } | null>(null);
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
  const failed = (id: string) => failureOf(decisions[id], id, board);
  const phase = (id: string): Phase => {
    const d = decisions[id];
    if (!d) return "open";
    if (failed(id) !== null) return "failed";
    if (d.kind === "next" && board.dueBusy.has(id)) return "pending";
    if (d.kind === "moved" && board.moving.has(id)) return "pending";
    if (d.kind === "closed" && board.closing.has(id)) return "pending";
    return "settled";
  };
  const open = items.filter((t) => phase(t.id) === "open");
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
  useEffect(() => setMenu(false), [current?.id]);

  const close = () => {
    persist();
    onClose();
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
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
  const retry = (task: TaskItem) => {
    const d = decisions[task.id];
    if (!d) return;
    if (d.kind === "next") nextWeek(task);
    else if (d.kind === "moved" && d.lane) moveTo(task, d.lane);
    else if (d.kind === "closed") closeTask(task);
  };
  const skip = (task: TaskItem) => {
    board.clearDueError(task.id);
    board.clearMoveError(task.id);
    decide(task.id, { kind: "skipped" });
  };

  const tallyRows: [string, number][] = [
    ["Kept", tally("kept")],
    ["Next week", tally("next")],
    ["Moved", tally("moved")],
    ["Closed", tally("closed")],
  ];
  if (tally("skipped") > 0) tallyRows.push(["Skipped", tally("skipped")]);

  const reason = current ? failed(current.id) : null;
  const waiting = current ? failedItems.filter((t) => t.id !== current.id).length : 0;
  const lane = current ? laneTitle(current) : null;
  const late = current ? overdueFact(current, now) : null;
  const idle = current ? untouchedFact(current, now) : null;
  const est = current ? estText(current.est) : null;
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
    ? items
        .filter(
          (t) =>
            t.id !== current.id &&
            (phase(t.id) === "open" ||
              (review !== null &&
                review.ids.includes(t.id) &&
                !review.done.includes(t.id) &&
                phase(t.id) === "failed")),
        )
        .slice(0, UP_NEXT)
    : [];

  return (
    <div
      className="sw"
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
                <button
                  type="button"
                  className="tb-chip"
                  data-task={current.id}
                  onClick={(e) => allowed(e, current) && retry(current)}
                >
                  Try again
                </button>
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
                {tally("moved")} moved, {tally("closed")} closed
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
