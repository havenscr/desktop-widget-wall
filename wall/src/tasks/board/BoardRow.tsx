import { IconArrowsMove, IconCalendarEvent, IconCheck, IconClockExclamation, IconExternalLink, IconLink, IconNotes, IconPaperclip, IconTags } from '@tabler/icons-react';
import { useEffect, useId, type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { DueMenu } from './DueMenu';
import { EstimateMenu } from './EstimateMenu';
import type { EstimateChoice } from './estimateTask';
import type { DueChoice } from './dueTask';
import { MoveMenu } from './MoveMenu';
import { TagsMenu } from './TagsMenu';
import { toggledTags } from './tagsTask';
import { listColor } from './listColor';
import { ratedLane, type LaneId } from './model';
import { agesText, detailFacts, dueLine, estText, marksWords, openTask, overdueText, rowMarks, type RowMark, type TaskItem, type TaskTag } from '../model';
import { UNDO_TIP, undoClick } from '../pendingTick';
import { TickWait } from '../TaskCard';
import { TagGlyph } from '../tagIcons';
import { tagVars } from '../tagStyle';
import { TaskTags } from '../TaskTags';
import { tip } from '../../ui/HoverTip';
import { useRemeasure } from '../../ui/useRemeasure';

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
      {(m.notes || m.links > 0 || m.files > 0) && <span className="tb-mk-n">{(m.notes ? 1 : 0) + m.links + m.files}</span>}
    </span>
  );
}

/**
 * One task on the board (vote 4C, rows that open). Closed: a check circle, the whole title at one size
 * (17 px, two lines at most; a longer title fades out at the end of line two), and a right column: the due chip (overdue or due today)
 * and the estimate on its first line, the first tag and the small marks (subtasks, notes, links, files) on its second, right aligned.
 * With no chip and no estimate the marks take the first line. The row is as tall as its title or its right column, whichever is taller. A tap opens the row in place: the full title, the
 * due line, every tag by name and "Open in AE Tasks". The check circle ticks done with the usual
 * five second undo.
 */
export function BoardRow({
  task,
  now,
  mark,
  pending,
  open,
  onToggle,
  onDone,
  onUndo,
  moving,
  moveError,
  onMove,
  dueBusy,
  dueError,
  onDue,
  estBusy,
  estError,
  onEstimate,
  tagBusy,
  tagError,
  onTags,
  subBusy,
  subError,
  onSubtask,
}: {
  task: TaskItem;
  now: number;
  mark: RowMark;
  pending: boolean;
  open: boolean;
  onToggle: () => void;
  onDone: () => void;
  onUndo: () => void;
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
  /** The task's tags are being written. */
  tagBusy: boolean;
  /** Why its last tag change failed. */
  tagError?: string;
  /** The task's tags after a tick: the whole new list and the tag that was ticked or cleared. */
  onTags: (next: TaskTag[], pick: TaskTag, added: boolean) => void;
  /** The ids of this task's subtasks whose tick is being written. */
  subBusy?: ReadonlySet<string>;
  /** Why this task's last subtask tick failed. */
  subError?: string;
  /** A subtask was ticked or cleared: its id and the new state. */
  onSubtask?: (subId: string, done: boolean) => void;
}) {
  const info = useId();
  const listDesc = useId();
  const dot = listColor(task.list);
  const moveBtn = useRef<HTMLButtonElement>(null);
  const dueBtn = useRef<HTMLButtonElement>(null);
  const estBtn = useRef<HTMLButtonElement>(null);
  const tagBtn = useRef<HTMLButtonElement>(null);
  const [tagMenu, setTagMenu] = useState(false);
  const [menu, setMenu] = useState(false);
  const [dueMenu, setDueMenu] = useState(false);
  const [estMenu, setEstMenu] = useState(false);
  // A row that mounts open is one that just changed lane (or came back after a failed move): focus goes to its Move button.
  useEffect(() => {
    if (open && (moving || moveError)) moveBtn.current?.focus();
    else if (open && (dueBusy || dueError)) dueBtn.current?.focus();
    else if (open && (estBusy || estError)) estBtn.current?.focus();
    else if (open && (tagBusy || tagError)) tagBtn.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) {
      setMenu(false);
      setDueMenu(false);
      setEstMenu(false);
      setTagMenu(false);
    }
  }, [open]);
  const rowRef = useRef<HTMLLIElement>(null);
  // The row's rendered height, taken as it is ticked: the ticked row keeps exactly it for the undo window, so rows below never jump.
  const [tickH, setTickH] = useState<number | null>(null);
  // A closed row's title is two lines at most; one that runs past line two fades out at its end (a mask, never dots). An open row shows it whole.
  const titleRef = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  // Where the fade ends: the right edge of line two's last text, in px from the title's left edge (null while not clipped).
  const [fadeEnd, setFadeEnd] = useState<number | null>(null);
  // How much the marks line gives up so the title keeps its share of the row: 0 all, 1 no subtask bar, 2 the icons as one count.
  const [squeeze, setSqueeze] = useState(0);
  const measureTitle = () => {
    const el = titleRef.current;
    if (!el) return;
    const cut = !open && el.scrollHeight > el.clientHeight + 1;
    setClipped(cut);
    if (cut) {
      const box = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      let end = 0;
      for (const r of typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : []) {
        // Line two: the rects that start in the second 26 px of the box (line three and below are hidden).
        const top = r.top - box.top;
        if (r.width > 0 && top >= 26 - 4 && top < 52 - 4) end = Math.max(end, r.right - box.left);
      }
      setFadeEnd(Math.round(Math.min(end > 0 ? end : box.width, box.width)));
    } else setFadeEnd(null);
    // The right column may not squeeze the title under 55% of the row's content: marks give way first.
    const main = el.closest<HTMLElement>('.tb-main');
    if (main && !open) {
      let level = 0;
      for (; level < 2; level++) {
        main.dataset.squeeze = String(level);
        if (el.getBoundingClientRect().width >= main.clientWidth * 0.55 - 1 && main.scrollWidth <= main.clientWidth + 1) break;
      }
      main.dataset.squeeze = String(level);
      setSqueeze(level);
    }
  };
  useLayoutEffect(measureTitle);
  useRemeasure(titleRef, measureTitle);
  // An opened row is brought whole into its lane's view by the lane (BoardLane), which knows the window.
  const detail = useId();
  const title = task.title.trim() === '' ? 'Untitled task' : task.title;
  const at = new Date(now);
  const chip = dueChip(task, at);
  const late = overdueText(task, at);
  const est = estText(task.est);
  const ticked = mark === 'done' || pending;
  const tags = task.tags ?? [];
  const subs = task.subtasks ?? [];
  // The header uses the stored numbers (the closed row's), since the list can be shorter than the total.
  const marksNow = rowMarks(task);
  const subHead = marksNow.subTotal > 0 ? { done: marksNow.subDone, total: marksNow.subTotal } : { done: subs.filter((x) => x.done).length, total: subs.length };
  const hasMarks = marksWords(task) !== null;
  const hasRc = !!(chip || est || tags.length > 0 || hasMarks);
  const facts = detailFacts(task);
  const ages = agesText(task, at);
  return (
    <li
      ref={rowRef}
      style={pending && tickH !== null ? { minHeight: tickH, maxHeight: tickH } : undefined}
      aria-busy={moving || dueBusy || estBusy || tagBusy || (subBusy?.size ?? 0) > 0 ? true : undefined}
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
          onClick={
            pending
              ? undoClick(onUndo)
              : () => {
                  setTickH(rowRef.current?.getBoundingClientRect().height ?? null);
                  onDone();
                }
          }
          {...(pending ? tip(UNDO_TIP) : {})}
        >
          <i className="ck" aria-hidden="true">
            {ticked && <IconCheck size={18} stroke={3} />}
          </i>
        </button>
        {pending ? (
          <TickWait title={title} onUndo={onUndo} fade />
        ) : (
          <button type="button" className="tb-main" aria-expanded={open}
            data-squeeze={open ? undefined : squeeze}
            aria-controls={open ? detail : undefined}
            aria-label={`${open ? 'Close' : 'Open'} ${title}`}
            aria-describedby={open ? undefined : hasRc ? `${listDesc} ${info}` : listDesc}
            onClick={onToggle}
          >
            {!open && (
              <span
                className={`tb-ldot${dot ? '' : ' none'}`}
                data-list={task.list ?? ''}
                style={dot ? ({ '--ldot': dot } as CSSProperties) : undefined}
                aria-hidden="true"
              />
            )}
            {!open && (
              <span id={listDesc} className="u-sr-only">
                {task.list ? `List ${task.list}.` : 'No list.'}
              </span>
            )}
            <span
              ref={titleRef}
              className={`tb-title${open ? '' : ' clamp'}${clipped ? ' clip' : ''}`}
              style={clipped && fadeEnd !== null ? ({ '--fade-end': `${fadeEnd}px` } as CSSProperties) : undefined}
            >
              {title}
            </span>
            {mark === 'failed' ? (
              <span className="tb-err">Could not complete.</span>
            ) : (
              !open &&
              hasRc && (
                <span id={info} className="tb-rc">
                  {(chip || est) && (
                    <span className="tb-rc-top">
                      {chip && (
                        <span className={`tb-due${chip === 'Overdue' ? ' late' : ''}`}>
                          {chip === 'Overdue' && <IconClockExclamation size={16} stroke={2} aria-hidden="true" />}
                          {chip}
                        </span>
                      )}
                      {chip && ' '}
                      {est && <span className="est tb-est">{est}</span>}
                    </span>
                  )}
                  {(tags.length > 0 || hasMarks) && (
                    <span className="tb-rc-marks">
                      {tags.length > 0 && <TaskTags tags={tags.slice(0, CLOSED_TAGS)} />}
                      <Marks task={task} />
                    </span>
                  )}
                  {marksWords(task) && <span className="tb-words">{marksWords(task)}</span>}
                </span>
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
          {tagError && !tagBusy && (
            <p className="tb-err tb-moveerr tb-tagerr" role="alert">
              Could not set the tags: {tagError}
            </p>
          )}
          {subError && (
            <p className="tb-err tb-moveerr tb-suberr" role="alert">
              Could not save the tick: {subError}
            </p>
          )}
          <div className="tb-acts">
            <div className="tb-acts-line">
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
            </div>
            {/* Open and Move take the first line; Due and Tags the second, so the row is one height whatever its buttons say. */}
            <div className="tb-acts-line">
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
            <button
              type="button"
              ref={tagBtn}
              className="tb-open tb-tags-btn"
              aria-haspopup="menu"
              aria-expanded={tagMenu}
              aria-disabled={tagBusy ? true : undefined}
              onClick={() => setTagMenu((m) => !m)}
            >
              <IconTags size={18} stroke={2} aria-hidden="true" />
              {tagBusy ? 'Setting' : 'Tags'}
            </button>
            {tagMenu && tagBtn.current && (
              <TagsMenu
                anchor={tagBtn.current}
                current={tags}
                busy={tagBusy}
                onToggle={(pick) => {
                  const next = toggledTags(tags, pick);
                  onTags(next, pick, next.length > tags.length);
                }}
                onClose={(restore) => {
                  setTagMenu(false);
                  if (restore) tagBtn.current?.focus();
                }}
              />
            )}
            </div>
          </div>
          {subs.length > 0 && (
            <ul className="tb-subs" aria-label={`Subtasks, ${subHead.done} of ${subHead.total} done`}>
              {subs.map((sub) => {
                const busy = subBusy?.has(sub.id) ?? false;
                const name = sub.title.trim() === '' ? 'Untitled subtask' : sub.title;
                return (
                  <li key={sub.id}>
                    <button
                      type="button"
                      role="checkbox"
                      className={`tb-subrow${sub.done ? ' on' : ''}`}
                      data-sub={sub.id}
                      aria-checked={sub.done}
                      aria-disabled={busy ? true : undefined}
                      onClick={busy ? undefined : () => onSubtask?.(sub.id, !sub.done)}
                    >
                      <i className="ck" aria-hidden="true">
                        {sub.done && <IconCheck size={16} stroke={3} />}
                      </i>
                      <span className="tb-subtitle">{name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
