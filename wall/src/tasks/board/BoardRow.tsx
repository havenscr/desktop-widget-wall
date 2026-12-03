import { IconCheck, IconClockExclamation, IconExternalLink } from '@tabler/icons-react';
import { useId } from 'react';
import { dueLine, estText, openTask, overdueText, type RowMark, type TaskItem } from '../model';
import { UNDO_TIP, undoClick } from '../pendingTick';
import { TickWait } from '../TaskCard';
import { TagGlyph } from '../tagIcons';
import { tagVars } from '../tagStyle';
import { TaskTags } from '../TaskTags';
import { tip } from '../../ui/HoverTip';

/** Tags a closed row can show beside the title; the open row lists them all. */
export const CLOSED_TAGS = 1;

/** The due chip of a closed row: only for overdue and due today. */
export function dueChip(task: TaskItem, now: Date): string | null {
  const line = dueLine(task, now);
  if (line === 'overdue') return 'Overdue';
  return line !== null && line.startsWith('today') ? 'Today' : null;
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
  onToggle,
  onDone,
  onUndo,
}: {
  task: TaskItem;
  now: number;
  mark: RowMark;
  pending: boolean;
  open: boolean;
  onToggle: () => void;
  onDone: () => void;
  onUndo: () => void;
}) {
  const info = useId();
  const detail = useId();
  const title = task.title.trim() === '' ? 'Untitled task' : task.title;
  const at = new Date(now);
  const chip = dueChip(task, at);
  const late = overdueText(task, at);
  const est = estText(task.est);
  const ticked = mark === 'done' || pending;
  const tags = task.tags ?? [];
  return (
    <li data-task={task.id} data-open={open ? '' : undefined} className={`tb-row${mark === 'done' ? ' done' : ''}${pending ? ' pending' : ''}${open ? ' open' : ''}`}>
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
          <button type="button" className="tb-main" aria-expanded={open}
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
                <span id={info} style={{ display: 'contents' }}>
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
            {est && <span className="est tb-est">{est}</span>}
            {!late && !dueLine(task, at) && !est && <span className="tb-fact">No due date, no estimate</span>}
          </div>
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
          <button type="button" className="tb-open" onClick={() => openTask(task.id)}>
            <IconExternalLink size={18} stroke={2} aria-hidden="true" />
            Open in AE Tasks
          </button>
        </div>
      )}
    </li>
  );
}
