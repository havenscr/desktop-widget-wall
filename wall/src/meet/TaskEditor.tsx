import { IconCalendar, IconCheck, IconClock, IconExternalLink, IconMicrophone, IconPlus, IconX } from '@tabler/icons-react';
import { useId, useMemo, useState, type ReactNode } from 'react';
import type { TaskTag } from '../tasks/model';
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
}

/**
 * Editor A: in the brief card, in place of the card's content. Title, due with quick picks, time with quick picks and
 * All day, the four quadrants in AE Tasks order and colours, estimate, list and tags; nothing else (the foot line says the
 * rest is in AE Tasks). Every value comes from a closed set; Save stays off while the draft has a problem.
 */
export function TaskEditor({ heading, source, initial, lists, tags, now = new Date(), onSave, onCancel, foot, error, busy = false, problemOf }: TaskEditorProps) {
  const [d, setD] = useState<TaskDraft>(initial);
  const [tagMenu, setTagMenu] = useState(false);
  const id = useId();
  const picks = useMemo(() => duePicks(now), [now]);
  const problem = problemOf ? problemOf(d) : draftProblem(d, { lists, tags }, now);
  const put = (patch: Partial<TaskDraft>) => setD((old) => ({ ...old, ...patch }));
  const listChoices = d.list && !lists.includes(d.list) ? [d.list, ...lists] : lists;
  const shownTags = d.tags.map((k) => knownTag(k, tags) ?? { label: k, key: k });
  const addable = tags.filter((t) => !d.tags.some((k) => k.toLowerCase() === (t.key ?? t.label).toLowerCase()));

  return (
    <section className="mtk-editor" aria-label={heading}>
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
      <div className="mtk-ed-grid">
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
              {ESTIMATE_PICKS.map((e) => (
                <button key={e.id} type="button" role="radio" aria-checked={d.estimate === e.id} className="mtk-seg-b" onClick={() => put({ estimate: e.id })}>
                  {e.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="List" htmlFor={`${id}-list`}>
            <select id={`${id}-list`} className="mtk-select" value={d.list ?? ''} onChange={(e) => put({ list: e.target.value || null })}>
              <option value="">Default list</option>
              {listChoices.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Tags">
            <div className="mtk-tags">
              {shownTags.map((t) => (
                <span key={t.key ?? t.label} className="mtk-tag" style={tagVars(t)}>
                  <i aria-hidden="true" />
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
                      <i aria-hidden="true" />
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Field>
        </div>
      </div>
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
