import { IconCheck, IconChevronRight, IconClockExclamation, IconLink, IconNotes, IconPaperclip } from '@tabler/icons-react';
import { useId, type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { listColor } from './listColor';
import { dueLine, estText, marksWords, rowMarks, type RowMark, type TaskItem } from '../model';
import { UNDO_TIP, undoClick } from '../pendingTick';
import { TickWait } from '../TaskCard';
import { TaskTags } from '../TaskTags';
import { tip } from '../../ui/HoverTip';
import { useRemeasure } from '../../ui/useRemeasure';
import { useRowMenu, type MenuOpenAt } from './useRowMenu';

/** Tags a card can show beside the title; the editor lists them all. */
export const CLOSED_TAGS = 1;

/** The due chip of a closed row: only for overdue and due today. */
export function dueChip(task: TaskItem, now: Date): string | null {
  const line = dueLine(task, now);
  if (line === 'overdue') return 'Overdue';
  return line !== null && line.startsWith('today') ? 'Today' : null;
}

/**
 * The small marks of a closed row: the checklist's count pill, subtask progress (a count and a thin bar) and one icon each for notes,
 * links and files. The pill drawn here is only its look: the card is one button, so the pill's own button (`.tb-cl`) is laid over it.
 */
function Marks({ task, clOpen }: { task: TaskItem; clOpen: boolean }) {
  const m = rowMarks(task);
  if (m.clTotal === 0 && m.subTotal === 0 && !m.notes && m.links === 0 && m.files === 0) return null;
  return (
    <span className="tb-marks" data-marks="" aria-hidden="true">
      {m.clTotal > 0 && (
        <span className={`tb-clp${clOpen ? ' on' : ''}${m.clDone === m.clTotal ? ' all' : ''}`} data-cl-slot="">
          <IconChevronRight size={14} stroke={2.5} />
          {m.clDone}/{m.clTotal}
        </span>
      )}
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
 * One task on the board (v4-a): a card exactly two lines tall. A check circle, the list dot (the list's colour; a hollow ring for no
 * list), the title at one size (17 px, two lines at most; a longer title fades out at the end of line two), and a right column: the due
 * chip (overdue or due today) and the estimate on its first line, the first tag and the small marks (subtasks, notes, links, files) on
 * its second, right aligned. With no chip and no estimate the marks take the first line. A tap opens the editor over the board
 * (`onOpen`). The check circle ticks done with the usual five second undo. A right-click, the ContextMenu key, Shift+F10 or a 500 ms
 * press opens the row menu (`onMenu`, useRowMenu.ts); never on a row waiting out its undo.
 */
export function BoardRow({
  task,
  now,
  mark,
  pending,
  saving = false,
  onOpen,
  onDone,
  onUndo,
  onMenu,
  onChecklist,
  checklistOpen = false,
}: {
  task: TaskItem;
  now: number;
  mark: RowMark;
  pending: boolean;
  /** A menu write for this task is running: the row says so (aria-busy and a dimmed card) until it lands. */
  saving?: boolean;
  onOpen: () => void;
  onDone: () => void;
  onUndo: () => void;
  /** Opens the row menu at a screen point, or on the row (null) from the keyboard. Left out, no menu opens. */
  /** `done` ticks the card the way its check circle does (the row keeps its height for the undo window). */
  onMenu?: (at: MenuOpenAt, row: HTMLElement, done: () => void) => void;
  /** The checklist pill was tapped: open (or close) the checklist pop-out beside the card. Left out, the pill is only a count. */
  onChecklist?: (pill: HTMLElement) => void;
  /** This card's checklist pop-out is open. */
  checklistOpen?: boolean;
}) {
  const menu = useRowMenu((at, row) => onMenu?.(at, row, tick), onMenu !== undefined && !pending);
  const { swallowClick, ...menuHandlers } = menu;
  const info = useId();
  const listDesc = useId();
  const dot = listColor(task.list);
  const rowRef = useRef<HTMLLIElement>(null);
  // The row's rendered height, taken as it is ticked: the ticked row keeps exactly it for the undo window, so rows below never jump.
  const [tickH, setTickH] = useState<number | null>(null);
  // The check circle and the row menu's Complete both tick through here.
  const tick = () => {
    setTickH(rowRef.current?.getBoundingClientRect().height ?? null);
    onDone();
  };
  // A card's title is two lines at most; one that runs past line two fades out at its end (a mask, never dots).
  const titleRef = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  // Where the fade ends: the right edge of line two's last text, in px from the title's left edge (null while not clipped).
  const [fadeEnd, setFadeEnd] = useState<number | null>(null);
  // How much the marks line gives up so the title keeps its share of the row: 0 all, 1 no subtask bar, 2 the icons as one count.
  const [squeeze, setSqueeze] = useState(0);
  // Where the checklist pill's look sits in the card, in px from the card line's box: its button is laid exactly over it.
  const [clBox, setClBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const measurePill = () => {
    const slot = rowRef.current?.querySelector<HTMLElement>('[data-cl-slot]');
    const line = slot?.closest<HTMLElement>('.tb-line');
    const s = slot?.getBoundingClientRect();
    const l = line?.getBoundingClientRect();
    // Offsets in the line's own pixels: the stage's scale divides out.
    const scale = l && line && line.offsetWidth > 0 ? l.width / line.offsetWidth : 1;
    const next = s && l && s.width > 0 ? { left: Math.round((s.left - l.left) / scale), top: Math.round((s.top - l.top) / scale), width: Math.round(s.width / scale), height: Math.round(s.height / scale) } : null;
    setClBox((cur) => (cur && next && cur.left === next.left && cur.top === next.top && cur.width === next.width && cur.height === next.height ? cur : next));
  };
  const measureTitle = () => {
    const el = titleRef.current;
    measurePill();
    if (!el) return;
    const cut = el.scrollHeight > el.clientHeight + 1;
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
    // The right column may not squeeze the title under 55% of the row from where the title starts (after the list dot): marks give way first.
    const main = el.closest<HTMLElement>('.tb-main');
    if (main) {
      let level = 0;
      for (; level < 2; level++) {
        main.dataset.squeeze = String(level);
        const t = el.getBoundingClientRect();
        const room = main.getBoundingClientRect().right - t.left;
        if (t.width >= room * 0.55 - 1 && main.scrollWidth <= main.clientWidth + 1) break;
      }
      main.dataset.squeeze = String(level);
      setSqueeze(level);
    }
    measurePill();
  };
  useLayoutEffect(measureTitle);
  useRemeasure(titleRef, measureTitle);
  const title = task.title.trim() === '' ? 'Untitled task' : task.title;
  const at = new Date(now);
  const chip = dueChip(task, at);
  const est = estText(task.est);
  const ticked = mark === 'done' || pending;
  const tags = task.tags ?? [];
  const hasMarks = marksWords(task) !== null;
  const hasRc = !!(chip || est || tags.length > 0 || hasMarks);
  return (
    <li
      ref={rowRef}
      style={pending && tickH !== null ? { minHeight: tickH, maxHeight: tickH } : undefined}
      data-task={task.id}
      className={`tb-row${mark === 'done' ? ' done' : ''}${pending ? ' pending' : ''}${saving && !pending ? ' saving' : ''}`}
      aria-busy={saving && !pending ? true : undefined}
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
              : tick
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
          <button
            type="button"
            className="tb-main"
            aria-haspopup="dialog"
            data-squeeze={squeeze}
            aria-label={`Edit ${title}`}
            aria-describedby={hasRc ? `${listDesc} ${info}` : listDesc}
            {...menuHandlers}
            onClick={() => {
              if (!swallowClick()) onOpen();
            }}
          >
            <span
              className={`tb-ldot${dot ? '' : ' none'}`}
              data-list={task.list ?? ''}
              style={dot ? ({ '--ldot': dot } as CSSProperties) : undefined}
              aria-hidden="true"
            />
            <span id={listDesc} className="u-sr-only">
              {task.list ? `List ${task.list}.` : 'No list.'}
            </span>
            <span
              ref={titleRef}
              className={`tb-title clamp${clipped ? ' clip' : ''}`}
              style={clipped && fadeEnd !== null ? ({ '--fade-end': `${fadeEnd}px` } as CSSProperties) : undefined}
            >
              {title}
            </span>
            {mark === 'failed' ? (
              <span className="tb-err">Could not complete.</span>
            ) : (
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
                      <Marks task={task} clOpen={checklistOpen} />
                    </span>
                  )}
                  {marksWords(task) && <span className="tb-words">{marksWords(task)}</span>}
                </span>
              )
            )}
          </button>
        )}
        {!pending && onChecklist && clBox && (task.checklist?.total ?? 0) > 0 && (
          <button
            type="button"
            className="tb-cl"
            style={{ left: clBox.left, top: clBox.top, width: clBox.width, height: clBox.height }}
            aria-haspopup="dialog"
            aria-expanded={checklistOpen}
            aria-label={`Checklist, ${task.checklist?.done ?? 0} of ${task.checklist?.total ?? 0} done: ${title}`}
            onClick={(e) => onChecklist(e.currentTarget)}
            onContextMenu={(e) => e.preventDefault()}
          />
        )}
      </div>
    </li>
  );
}
