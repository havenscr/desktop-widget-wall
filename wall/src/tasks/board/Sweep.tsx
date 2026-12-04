import {
  IconArrowRight,
  IconArrowsMove,
  IconBookmark,
  IconCheck,
  IconChecklist,
} from "@tabler/icons-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { dueAnnouncement } from "./dueTask";
import { MoveMenu } from "./MoveMenu";
import { laneOf, type LaneId } from "./model";
import {
  laneTitle,
  nextWeekLine,
  overdueFact,
  sweepHeadline,
  untouchedFact,
} from "./sweep";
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

/**
 * The Friday sweep: one stale task at a time on a card with four calls. Keep writes nothing (the wall remembers it for the week), Next week is
 * the Due write to the coming Monday, Move opens the Move menu, Close is the done write. The card moves on at once; a write that fails brings
 * its task back with the reason and a way to try again or skip it. `queue` is fixed when the sweep opens.
 */
export function Sweep({
  queue,
  board,
  now,
  onKeep,
  onClose,
}: {
  queue: TaskItem[];
  board: TasksBoardState;
  now: Date;
  onKeep: (id: string) => void;
  onClose: (swept: string[]) => void;
}) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [menu, setMenu] = useState(false);
  const moveBtn = useRef<HTMLButtonElement>(null);
  const keepBtn = useRef<HTMLButtonElement>(null);
  const backBtn = useRef<HTMLButtonElement>(null);

  const failed = (id: string) => failureOf(decisions[id], id, board);
  const current =
    queue.find((t) => decisions[t.id] === undefined || failed(t.id) !== null) ??
    null;
  const settled = queue.filter(
    (t) => decisions[t.id] !== undefined && failed(t.id) === null,
  );
  const tally = (k: Kind) =>
    settled.filter((t) => decisions[t.id]!.kind === k).length;
  const total = queue.length;
  const position = Math.min(total, settled.length + 1);

  useEffect(() => {
    (current ? keepBtn : backBtn).current?.focus();
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () =>
    onClose(
      settled
        .filter((t) => decisions[t.id]!.kind !== "skipped")
        .map((t) => t.id),
    );
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };
  const decide = (id: string, d: Decision) =>
    setDecisions((m) => ({ ...m, [id]: d }));

  const keep = (task: TaskItem) => {
    onKeep(task.id);
    decide(task.id, { kind: "kept" });
  };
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
    ? queue
        .filter(
          (t) =>
            t.id !== current.id &&
            (decisions[t.id] === undefined || failed(t.id) !== null),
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
                  onClick={() => retry(current)}
                >
                  Try again
                </button>
                <button
                  type="button"
                  className="tb-chip"
                  onClick={() => skip(current)}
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
                onClick={() => keep(current)}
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
                onClick={() => nextWeek(current)}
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
                onClick={() => setMenu((o) => !o)}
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
                onClick={() => closeTask(current)}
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
          <section className="sw-card sw-end" aria-label="Sweep done">
            <h2 className="sw-name">
              {total === 0 ? "Nothing to sweep" : "Sweep done"}
            </h2>
            <p className="sw-facts">
              <span>
                {tally("kept")} kept, {tally("next")} due next week,{" "}
                {tally("moved")} moved, {tally("closed")} closed
                {tally("skipped") > 0 ? `, ${tally("skipped")} skipped` : ""}
              </span>
            </p>
            <div className="sw-keys sw-endkeys">
              <button
                type="button"
                ref={backBtn}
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
