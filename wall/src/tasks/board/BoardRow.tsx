import { IconArrowsMove, IconBolt, IconCalendarEvent, IconCheck, IconClockExclamation, IconExternalLink, IconLink, IconNotes, IconPaperclip } from '@tabler/icons-react';
import { useEffect, useId, useRef, useState } from 'react';
import { DueMenu } from './DueMenu';
import { EstimateMenu } from './EstimateMenu';
import type { EstimateChoice } from './estimateTask';
import type { DueChoice } from './dueTask';
import { MoveMenu } from './MoveMenu';
import { ratedLane, type LaneId } from './model';
import { agesText, detailFacts, dueLine, estText, marksWords, openTask, overdueText, rowMarks, type RowMark, type TaskItem } from '../model';
import { UNDO_TIP, undoClick } from '../pendingTick';
import { TickWait } from '../TaskCard';
import { TagGlyph } from '../tagIcons';
import { tagVars } from '../tagStyle';
import { TaskTags } from '../TaskTags';
import { tip } from '../../ui/HoverTip';

/** Why the Now button is off when all three slots are taken. */
export const NOW_FULL = 'Now is full: finish or take one out';

/** Tags a closed row can show beside the title; the open row lists them all. */
export const CLOSED_TAGS = 1;

/** The due chip of a closed row: only for overdue and due today. */
export function dueChip(task: TaskItem, now: Date): string | null {
  const line = dueLine(task, now);
  if (line === 'overdue') return 'Overdue';
  return line !== null && line.startsWith('today') ? 'Today' : null;
}

/** The small marks of a closed row: subtask progress (a count and a thin bar) and one icon each for notes, links and files. */
function Marks({ task }: { task: TaskItem }) {
  const m = rowMarks(task);
  if (m.subTotal === 0 && !m.notes && m.links === 0 && m.files === 0) return null;
  return (
    <span className="tb-marks" data-marks="" aria-hidden="true">
      {m.subTotal > 0 && (
        <span className="tb-sub">
          {m.subDone}/{m.subTotal}
          <i className="tb-bar">
            <i style={{ width: `${Math.round((m.subDone / m.subTotal) * 100)}%` }} />
          </i>
        </span>
      )}
      {m.notes && <IconNotes size={18} stroke={2} className="tb-mk" />}
      {m.links > 0 && <IconLink size={18} stroke={2} className="tb-mk" />}
      {m.files > 0 && <IconPaperclip size={18} stroke={2} className="tb-mk" />}
    </span>
  );
}

/**
 * One task on the board (vote 4C, rows that open). Closed: a check circle, the whole title at one size
 * (17 px; a long title wraps onto a second line, a third only when it must, never a fade or an ellipsis), a due chip when overdue or due today, the
 * estimate and the first tags. A tap opens the row in place: the full title, the
 * due line, every tag by name and "Open in AE Tasks". The check circle ticks done with the usual
 * five second undo.
 */
export function BoardRow({
  task,
  now,
  mark,
  pending,
  open,
  inNow,
  nowFull,
  onToggle,
  onDone,
  onUndo,
  onNow,
  onNowOut,
  moving,
  moveError,
  onMove,
  dueBusy,
  dueError,
  onDue,
  estBusy,
  estError,
  onEstimate,
}: {
  task: TaskItem;
  now: number;
  mark: RowMark;
  pending: boolean;
  open: boolean;
  /** The task holds a Now slot. */
  inNow: boolean;
  /** All three Now slots are taken. */
  nowFull: boolean;
  onToggle: () => void;
  onDone: () => void;
  onUndo: () => void;
  onNow: () => void;
  onNowOut: () => void;
  /** The task's move is being written. */
  moving: boolean;
  /** Why its last move failed. */
  moveError?: string;
  onMove: (lane: LaneId) => void;
  /** The task's due date is being written. */
  dueBusy: boolean;
  /** Why its last due change failed. */
  dueError?: string;
  onDue: (choice: DueChoice) => void;
  /** The task's estimate is being written. */
  estBusy: boolean;
  /** Why its last estimate change failed. */
  estError?: string;
  onEstimate: (choice: EstimateChoice) => void;
}) {
  const info = useId();
  const moveBtn = useRef<HTMLButtonElement>(null);
  const dueBtn = useRef<HTMLButtonElement>(null);
  const estBtn = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [dueMenu, setDueMenu] = useState(false);
  const [estMenu, setEstMenu] = useState(false);
  // A row that mounts open is one that just changed lane (or came back after a failed move): focus goes to its Move button.
  useEffect(() => {
    if (open && (moving || moveError)) moveBtn.current?.focus();
    else if (open && (dueBusy || dueError)) dueBtn.current?.focus();
    else if (open && (estBusy || estError)) estBtn.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) {
      setMenu(false);
      setDueMenu(false);
      setEstMenu(false);
    }
  }, [open]);
  const rowRef = useRef<HTMLLIElement>(null);
  // An opened row is brought whole into its lane's view by the lane (BoardLane), which knows the window.
  const detail = useId();
  const nowWhy = useId();
  const title = task.title.trim() === '' ? 'Untitled task' : task.title;
  const at = new Date(now);
  const chip = dueChip(task, at);
  const late = overdueText(task, at);
  const est = estText(task.est);
  const ticked = mark === 'done' || pending;
  const tags = task.tags ?? [];
  const facts = detailFacts(task);
  const ages = agesText(task, at);
  return (
    <li
      ref={rowRef}
      aria-busy={moving || dueBusy || estBusy ? true : undefined}
      data-task={task.id}
      data-open={open ? '' : undefined}
      className={`tb-row${mark === 'done' ? ' done' : ''}${pending ? ' pending' : ''}${open ? ' open' : ''}`}
      onKeyDown={
        open
          ? (e) => {
              // Escape anywhere in an open row closes it and puts focus back on the row's title.
              if (e.key !== 'Escape') return;
              e.stopPropagation();
              onToggle();
              rowRef.current?.querySelector<HTMLButtonElement>('.tb-main')?.focus();
            }
          : undefined
      }
    >
      <div className="tb-line">
        <button
          type="button"
          className={`tb-check${ticked ? ' on' : ''}`}
          aria-label={pending ? `Undo: ${title}` : `Mark done: ${title}`}
          disabled={ticked && !pending}
          onClick={pending ? undoClick(onUndo) : onDone}
          {...(pending ? tip(UNDO_TIP) : {})}
        >
          <i className="ck" aria-hidden="true">
            {ticked && <IconCheck size={18} stroke={3} />}
          </i>
        </button>
        {pending ? (
          <TickWait title={title} onUndo={onUndo} />
        ) : (
          <button type="button" className={`tb-main${marksWords(task) && !open ? ' has-marks' : ''}`} aria-expanded={open}
            aria-controls={open ? detail : undefined}
            aria-label={`${open ? 'Close' : 'Open'} ${title}`}
            aria-describedby={open ? undefined : info}
            onClick={onToggle}
          >
            <span className="tb-title">{title}</span>
            {mark === 'failed' ? (
              <span className="tb-err">Could not complete.</span>
            ) : (
              !open && (
                <>
                <span id={info} style={{ display: 'contents' }}>
                  {inNow && <span className="tb-nowchip">Now</span>}
                  {inNow && ' '}
                  {chip && (
                    <span className={`tb-due${chip === 'Overdue' ? ' late' : ''}`}>
                      {chip === 'Overdue' && <IconClockExclamation size={16} stroke={2} aria-hidden="true" />}
                      {chip}
                    </span>
                  )}
                  {chip && ' '}
                  {est && <span className="est tb-est">{est}</span>}
                  {est && ' '}
                  {tags.length > 0 && <TaskTags tags={tags.slice(0, CLOSED_TAGS)} />}
                  {marksWords(task) && <span className="tb-words">{marksWords(task)}</span>}
                </span>
                <Marks task={task} />
                </>
              )
            )}
          </button>
        )}
      </div>
      {open && !pending && (
        <div className="tb-more" id={detail}>
          <div className="tb-facts">
            {(late ?? dueLine(task, at)) && <span className={`tb-fact${late ? ' late' : ''}`}>{late ?? `Due ${dueLine(task, at)}`}</span>}
            {!late && !dueLine(task, at) && <span className="tb-fact">{est ? 'No due date' : 'No due date, no estimate'}</span>}
            <button
              type="button"
              ref={estBtn}
              className={`est tb-est tb-est-btn${est ? '' : ' none'}`}
              data-has-est={est ? '' : undefined}
              aria-label={estBusy ? 'Setting estimate' : est ? `Estimate ${est}` : 'Estimate'}
              aria-haspopup="menu"
              aria-expanded={estMenu}
              aria-disabled={estBusy ? true : undefined}
              onClick={estBusy ? undefined : () => setEstMenu((m) => !m)}
            >
              {est ?? 'Estimate'}
            </button>
            {estMenu && !estBusy && estBtn.current && (
              <EstimateMenu
                anchor={estBtn.current}
                current={task.est ?? null}
                onPick={(choice) => {
                  setEstMenu(false);
                  estBtn.current?.focus();
                  onEstimate(choice);
                }}
                onClose={(restore) => {
                  setEstMenu(false);
                  if (restore) estBtn.current?.focus();
                }}
              />
            )}
          </div>
          {(task.list || facts.length > 0 || ages) && (
            <div className="tb-facts tb-detail">
              {task.list && <span className="tb-fact tb-listname">{task.list}</span>}
              {facts.map((f) => (
                <span key={f} className="tb-fact">{f}</span>
              ))}
              {ages && <span className="tb-fact tb-ages">{ages}</span>}
            </div>
          )}
          {tags.length > 0 && (
            <div className="tb-tags">
              {tags.map((tag, i) => (
                <span key={`${tag.label}-${i}`} className={`t-tag tb-tag${tag.color ? '' : ' t-none'}`} style={tagVars(tag)}>
                  <TagGlyph name={tag.icon} size={16} />
                  {tag.label}
                </span>
              ))}
            </div>
          )}
          {moveError && !moving && (
            <p className="tb-err tb-moveerr" role="alert">
              Could not move: {moveError}
            </p>
          )}
          {dueError && !dueBusy && (
            <p className="tb-err tb-moveerr tb-dueerr" role="alert">
              Could not set the due date: {dueError}
            </p>
          )}
          {estError && !estBusy && (
            <p className="tb-err tb-moveerr tb-esterr" role="alert">
              Could not set the estimate: {estError}
            </p>
          )}
          <div className="tb-acts">
            <button type="button" className="tb-open" onClick={() => openTask(task.id)}>
              <IconExternalLink size={18} stroke={2} aria-hidden="true" />
              Open in AE Tasks
            </button>
            <button
              type="button"
              ref={moveBtn}
              className="tb-open tb-move-btn"
              aria-haspopup="menu"
              aria-expanded={menu}
              aria-disabled={moving ? true : undefined}
              onClick={moving ? undefined : () => setMenu((m) => !m)}
            >
              <IconArrowsMove size={18} stroke={2} aria-hidden="true" />
              {moving ? 'Moving' : 'Move'}
            </button>
            {menu && !moving && moveBtn.current && (
              <MoveMenu
                anchor={moveBtn.current}
                current={ratedLane(task.quadrant)}
                onPick={(lane) => {
                  setMenu(false);
                  // The menu is about to go: focus goes to Move now, so a row that stays mounted does not drop it.
                  moveBtn.current?.focus();
                  onMove(lane);
                }}
                onClose={(restore) => {
                  setMenu(false);
                  if (restore) moveBtn.current?.focus();
                }}
              />
            )}
            {/* Open, Move and Now do not fit one line in a lane: Now always takes the second, so the row is one height whatever the Now button says. */}
            <span className="tb-acts-br" aria-hidden="true" />
            {inNow ? (
              <button type="button" className="tb-open tb-now-btn" onClick={onNowOut}>
                <IconBolt size={18} stroke={2} aria-hidden="true" />
                Out of Now
              </button>
            ) : (
              <button
                type="button"
                className="tb-open tb-now-btn"
                aria-disabled={nowFull ? true : undefined}
                aria-describedby={nowFull ? nowWhy : undefined}
                onClick={nowFull ? undefined : onNow}
                {...(nowFull ? tip(NOW_FULL) : {})}
              >
                <IconBolt size={18} stroke={2} aria-hidden="true" />
                {nowFull ? 'Now is full' : 'Now'}
              </button>
            )}
            {!inNow && nowFull && (
              <span className="u-sr-only tb-now-why" id={nowWhy}>
                {NOW_FULL}
              </span>
            )}
            <button
              type="button"
              ref={dueBtn}
              className="tb-open tb-due-btn"
              aria-haspopup="menu"
              aria-expanded={dueMenu}
              aria-disabled={dueBusy ? true : undefined}
              onClick={dueBusy ? undefined : () => setDueMenu((m) => !m)}
            >
              <IconCalendarEvent size={18} stroke={2} aria-hidden="true" />
              {dueBusy ? 'Setting' : 'Due'}
            </button>
            {dueMenu && !dueBusy && dueBtn.current && (
              <DueMenu
                anchor={dueBtn.current}
                now={now}
                hasDue={!!task.due_at}
                onPick={(choice) => {
                  setDueMenu(false);
                  dueBtn.current?.focus();
                  onDue(choice);
                }}
                onClose={(restore) => {
                  setDueMenu(false);
                  if (restore) dueBtn.current?.focus();
                }}
              />
            )}
          </div>
        </div>
      )}
    </li>
  );
}
