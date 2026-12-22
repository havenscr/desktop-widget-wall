import { IconCalendar, IconCheck, IconClock, IconExternalLink, IconMicrophone, IconPlus, IconX } from '@tabler/icons-react';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useListEdge } from '../ui/useListEdge';
import type { TaskTag } from '../tasks/model';
import { TagGlyph } from '../tasks/tagIcons';
import { tagVars } from '../tasks/tagStyle';
import { ESTIMATE_PICKS, MAX_PROPOSED_TAGS, QUADRANTS, TIME_PICKS, draftProblem, duePicks, knownTag, type TaskDraft } from './taskDraft';

export const EDITOR_FOOT = 'Checklist, notes and files: open it in AE Tasks after adding';

export interface TaskEditorProps {
  /** "New task" (from Ask) or "Edit task" (a suggestion). */
  heading: string;
  /** Where the task came from, one line ("Krisp action item: ...", "Your words in Ask: ..."). Plain text. */
  source?: string | null;
  initial: TaskDraft;
  lists: readonly string[];
  tags: readonly TaskTag[];
  now?: Date;
  /** Save hands the draft back; it writes nothing (Add does, from its own button). */
  onSave: (draft: TaskDraft) => void;
  onCancel: () => void;
  /** In place of the foot note (the Tasks board's checklist count and Open in AE Tasks). Meet leaves it out. */
  foot?: ReactNode;
  /** A line under the fields, e.g. why the last save failed. */
  error?: string | null;
  /** Save is being written: Save and Cancel wait. */
  busy?: boolean;
  /** In place of the editor's own check (the board lets a field left as it was pass). */
  problemOf?: (draft: TaskDraft) => string | null;
  /** Tapping the chosen estimate again clears it (the Tasks board, where a task may hold no estimate). Meet leaves it off. */
  estimateClears?: boolean;
  /** Offer "Default list" in the list picker (default on). The board turns it off for a task already in a list. */
  defaultList?: boolean;
  /** A line under the list picker, e.g. why Default list is not offered. */
  listHint?: string | null;
  /** A section under the fields, above the foot (the Tasks board's checklist). Meet leaves it out. */
  below?: ReactNode;
  /** Fields to set in the current draft, applied once each time `key` changes; every other field and the open tag menu stay
   * (the board's Keep it puts the saved due back). Meet leaves it out. */
  patch?: { key: number; fields: Partial<TaskDraft> } | null;
  /** Told the current draft on every change, so a caller that saves from outside the form (a question in the foot) saves what is shown. */
  onDraft?: (draft: TaskDraft) => void;
  /** In a card too short for every field (Meet's right card): the fields scroll between the title and the footer, which stay put. */
  scrolls?: boolean;
}

/**
 * Editor A: in the brief card, in place of the card's content. Title, due with quick picks, time with quick picks and
 * All day, the four quadrants in AE Tasks order and colours, estimate, list and tags; nothing else (the foot line says the
 * rest is in AE Tasks). Every value comes from a closed set; Save stays off while the draft has a problem.
 */
export function TaskEditor({
  heading,
  source,
  initial,
  lists,
  tags,
  now = new Date(),
  onSave,
  onCancel,
  foot,
  error,
  busy = false,
  problemOf,
  estimateClears = false,
  defaultList = true,
  listHint = null,
  below,
  patch = null,
  onDraft,
  scrolls = false,
}: TaskEditorProps) {
  const [d, setD] = useState<TaskDraft>(initial);
  const patchKey = patch?.key;
  useEffect(() => {
    if (patch) setD((old) => ({ ...old, ...patch.fields }));
  }, [patchKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    onDraft?.(d);
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tagMenu, setTagMenu] = useState(false);
  const edge = useListEdge([d, tagMenu]);
  const id = useId();
  const picks = useMemo(() => duePicks(now), [now]);
  const problem = problemOf ? problemOf(d) : draftProblem(d, { lists, tags }, now);
  const put = (patch: Partial<TaskDraft>) => setD((old) => ({ ...old, ...patch }));
  const listChoices = d.list && !lists.includes(d.list) ? [d.list, ...lists] : lists;
  const shownTags = d.tags.map((k) => knownTag(k, tags) ?? { label: k, key: k });
  const addable = tags.filter((t) => !d.tags.some((k) => k.toLowerCase() === (t.key ?? t.label).toLowerCase()));

  return (
    <section className={`mtk-editor${scrolls ? ' scrolls' : ''}`} aria-label={heading}>
      <header className="mtk-ed-head">
        <h3 className="mtk-ed-title">{heading}</h3>
        {source && (
          <span className="mtk-ed-source ellipsis">
            <IconMicrophone size={14} aria-hidden="true" />
            {source}
          </span>
        )}
        <button type="button" className="mtk-close" aria-label="Close without saving" onClick={onCancel}>
          <IconX size={18} stroke={2.4} />
        </button>
      </header>
      <input className="mtk-ed-name" aria-label="Title" value={d.title} maxLength={200} onChange={(e) => put({ title: e.target.value })} />
      <div className={`mtk-ed-grid${scrolls ? ` ${edge.className} sb-fade-top` : ''}`} ref={scrolls ? edge.ref : undefined} onScroll={scrolls ? edge.onScroll : undefined}>
        <div className="mtk-ed-col">
          <Field label="Due" htmlFor={`${id}-due`}>
            <div className="mtk-input">
              <input id={`${id}-due`} type="date" value={d.due ?? ''} onChange={(e) => put({ due: e.target.value || null, ...(e.target.value ? {} : { time: null, allDay: false }) })} />
              <IconCalendar size={16} aria-hidden="true" />
            </div>
            <div className="mtk-chips" role="group" aria-label="Due quick picks">
              {picks.map((p) => (
                <button key={p.label} type="button" className="mtk-chip" aria-pressed={d.due === p.id} onClick={() => put({ due: p.id, allDay: d.time === null })}>
                  {p.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Quadrant">
            <div className="mtk-quads" role="radiogroup" aria-label="Quadrant">
              {QUADRANTS.map((q) => (
                <button key={q.id} type="button" role="radio" aria-checked={d.quadrant === q.id} className="mtk-quad" data-q={q.id} onClick={() => put({ quadrant: q.id })}>
                  <span className="mtk-quad-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="mtk-quad-code">{q.code}</span>
                  <span className="mtk-quad-label">{q.label}</span>
                  {d.quadrant === q.id && <IconCheck className="mtk-quad-tick" size={14} aria-hidden="true" />}
                </button>
              ))}
            </div>
          </Field>
        </div>
        <div className="mtk-ed-col">
          <Field label="Time" htmlFor={`${id}-time`}>
            <div className="mtk-input" data-off={!d.time || d.allDay || d.due === null ? 'true' : undefined}>
              <input id={`${id}-time`} type="time" value={d.allDay ? '' : (d.time ?? '')} disabled={d.due === null} aria-label="Time" onChange={(e) => put({ time: e.target.value || null, allDay: !e.target.value })} />
              {!d.time || d.allDay ? <span className="mtk-input-ph">{d.allDay ? 'All day' : 'No time'}</span> : null}
              <IconClock size={16} aria-hidden="true" />
            </div>
            <div className="mtk-chips" role="group" aria-label="Time quick picks">
              {TIME_PICKS.map((t) => (
                <button key={t.id} type="button" className="mtk-chip" disabled={d.due === null} aria-pressed={!d.allDay && d.time === t.id} onClick={() => put({ time: t.id, allDay: false })}>
                  {t.label}
                </button>
              ))}
              <label className="mtk-allday">
                <input type="checkbox" checked={d.allDay} disabled={d.due === null} onChange={(e) => put({ allDay: e.target.checked, time: e.target.checked ? null : d.time })} />
                All day
              </label>
            </div>
          </Field>
          <Field label="Estimate">
            <div className="mtk-seg" role="radiogroup" aria-label="Estimate">
              {ESTIMATE_PICKS.map((e) => {
                const on = d.estimate === e.id;
                const clears = estimateClears && on;
                return (
                  <button
                    key={e.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className="mtk-seg-b"
                    title={clears ? 'Tap again to clear' : undefined}
                    aria-description={clears ? 'Tap again to clear' : undefined}
                    onClick={() => put({ estimate: clears ? null : e.id })}
                  >
                    {e.label}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="List" htmlFor={`${id}-list`}>
            <select
              id={`${id}-list`}
              className="mtk-select"
              value={d.list ?? ''}
              aria-describedby={listHint ? `${id}-list-hint` : undefined}
              onChange={(e) => put({ list: e.target.value || null })}
            >
              {(defaultList || d.list === null) && <option value="">Default list</option>}
              {listChoices.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            {listHint && (
              <span id={`${id}-list-hint`} className="mtk-ed-hint">
                {listHint}
              </span>
            )}
          </Field>
          <Field label="Tags">
            <div className="mtk-tags">
              {shownTags.map((t) => (
                <span key={t.key ?? t.label} className="mtk-tag" style={tagVars(t)}>
                  <TagMark tag={t} />
                  {t.label}
                  <button type="button" aria-label={`Remove ${t.label}`} onClick={() => put({ tags: d.tags.filter((k) => k !== (t.key ?? t.label)) })}>
                    <IconX size={12} />
                  </button>
                </span>
              ))}
              {d.tags.length < MAX_PROPOSED_TAGS && addable.length > 0 && (
                <button type="button" className="mtk-tag-add" aria-expanded={tagMenu} onClick={() => setTagMenu((o) => !o)}>
                  <IconPlus size={12} aria-hidden="true" /> Tag
                </button>
              )}
              {tagMenu && (
                <div className="mtk-tag-menu" role="menu" aria-label="Add a tag">
                  {addable.map((t) => (
                    <button
                      key={t.key ?? t.label}
                      type="button"
                      role="menuitem"
                      style={tagVars(t)}
                      onClick={() => {
                        put({ tags: [...d.tags, t.key ?? t.label] });
                        setTagMenu(false);
                      }}
                    >
                      <TagMark tag={t} />
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Field>
        </div>
      </div>
      {below}
      <footer className="mtk-ed-foot">
        {foot ?? (
          <span className="mtk-ed-note">
            <IconExternalLink size={14} aria-hidden="true" />
            {EDITOR_FOOT}
          </span>
        )}
        {error && !busy && (
          <span className="mtk-ed-problem mtk-ed-error" role="alert">
            {error}
          </span>
        )}
        {problem && (
          <span className="mtk-ed-problem" role="status">
            {problem}
          </span>
        )}
        <button type="button" className="mtk-btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="mtk-btn mtk-btn-go" disabled={problem !== null || busy} onClick={() => problem === null && !busy && onSave({ ...d, title: d.title.trim() })}>
          <IconCheck size={16} aria-hidden="true" /> {busy ? 'Saving' : 'Save'}
        </button>
      </footer>
    </section>
  );
}

/** A tag's mark in a chip or the Add-tag menu: its own glyph in its colour, as the board cards draw it, or the dot when it has no icon. */
function TagMark({ tag }: { tag: Pick<TaskTag, 'icon'> }) {
  if (!tag.icon) return <i aria-hidden="true" />;
  return (
    <span className="mtk-tag-ic" aria-hidden="true">
      <TagGlyph name={tag.icon} size={14} />
    </span>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="mtk-field">
      {htmlFor ? (
        <label className="mtk-label" htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span className="mtk-label">{label}</span>
      )}
      {children}
    </div>
  );
}
