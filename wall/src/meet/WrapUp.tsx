import { IconClock, IconExternalLink, IconFileText, IconListCheck, IconLoader2, IconMicrophone, IconSquareCheck } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { AddPickedButton, SuggestionRow, useSuggestionPicks } from './SuggestionList';
import { TaskEditor } from './TaskEditor';
import type { Followups, Suggestion } from './followupsModel';
import type { KnownSets } from './taskDraft';

export const WRAP_HINT = 'Nothing is written until you press Add. Later keeps them in Follow-ups.';
export const KRISP_BADGE: Record<Followups['krisp'], string> = { waiting: 'Waiting for Krisp', ready: 'Krisp notes in', late: 'Krisp is late', none: 'No Krisp notes' };

export interface WrapUpProps {
  title: string;
  /** "ended 2m ago". */
  ended: string;
  company?: string | null;
  followups: Followups;
  /** The pending suggestions of this call (the queue, deduped). */
  items: readonly Suggestion[];
  known: KnownSets;
  /** "10:58": when the notes came in; "10:56 and 10:57": the checks so far while waiting. */
  readyAt?: string | null;
  checkedAt?: string | null;
  now?: Date;
  onOpenKrisp?: () => void;
  onTranscript?: () => void;
  onLater: () => void;
}

/**
 * The wrap-up card after a call: Krisp's notes on the left (waiting, ready, late or none), the suggested tasks on the
 * right with ticks, dates and a pencil that opens editor A in the card. Add writes only the ticked ones; Later leaves
 * them in Follow-ups.
 */
export function WrapUp({ title, ended, company, followups, items, known, readyAt, checkedAt, now = new Date(), onOpenKrisp, onTranscript, onLater }: WrapUpProps) {
  const picks = useSuggestionPicks(items, known, now);
  const editing = items.find((s) => s.id === picks.editing);
  if (editing) {
    const d = picks.draftOf(editing);
    if (d)
      return (
        <div className="mtk-card">
          <TaskEditor
            heading="Edit task"
            source={editing.quote ? `${editing.source === 'krisp' ? 'Krisp action item' : 'From the brief'}: "${editing.quote}"` : null}
            initial={d}
            lists={known.lists}
            tags={known.tags}
            now={now}
            onSave={(nd) => picks.saveDraft(editing.id, nd)}
            onCancel={() => picks.edit(null)}
          />
        </div>
      );
  }
  const k = followups.krisp;
  const fromWhere = k === 'ready' ? 'Krisp and the brief' : 'from the brief';
  return (
    <section className="mtk-card mtk-wrap" aria-label="Wrap up">
      <header className="mtk-head">
        <IconSquareCheck size={18} aria-hidden="true" />
        <span className="mtk-kicker">Wrap up</span>
        <span className="mtk-head-name ellipsis">
          {title}
          {company && <span className="mtk-head-dim"> · {company}</span>}
        </span>
        {/* The time has its own span outside the cut, so a long title or company never clips it. */}
        <span className="mtk-head-dim mtk-head-when">{ended}</span>
        <span className="mtk-badge" data-k={k}>
          {KRISP_BADGE[k]}
        </span>
      </header>
      <div className="mtk-wrap-cols">
        <div className="mtk-wrap-notes">
          <Sub icon={<IconMicrophone size={14} />} label="Krisp notes" right={k === 'ready' && readyAt ? `ready ${readyAt}` : null} />
          {k === 'waiting' && (
            <div className="mtk-wait" role="status">
              <IconLoader2 className="mtk-spin" size={20} aria-hidden="true" />
              <div>
                <div className="mtk-wait-t">Waiting for Krisp</div>
                <div className="mtk-wait-s">{checkedAt ? `Checked ${checkedAt}. ` : ''}It checks every minute until Krisp marks the notes ready.</div>
                <div className="mtk-wait-s mtk-faint">Until then, suggestions come from the brief's open items.</div>
              </div>
            </div>
          )}
          {k === 'ready' && (
            <ul className="mtk-bullets">
              {followups.summary.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          )}
          {(k === 'late' || k === 'none') && <p className="mtk-wait-s">{k === 'late' ? 'Krisp did not mark the notes ready within an hour of the end.' : 'This call has no Krisp recording.'}</p>}
          {(k === 'ready' || k === 'late') && (onOpenKrisp || onTranscript) && (
            <div className="mtk-links">
              {onOpenKrisp && (
                <button type="button" className="mtk-link" onClick={onOpenKrisp}>
                  <IconExternalLink size={14} aria-hidden="true" /> Open in Krisp
                </button>
              )}
              {onTranscript && k === 'ready' && (
                <button type="button" className="mtk-link" onClick={onTranscript}>
                  <IconFileText size={14} aria-hidden="true" /> Transcript
                </button>
              )}
            </div>
          )}
        </div>
        <div className="mtk-wrap-tasks">
          <Sub icon={<IconListCheck size={14} />} label="Suggested tasks" right={fromWhere} />
          {items.length === 0 ? (
            <p className="mtk-wait-s">No tasks suggested for this call.</p>
          ) : (
            <ul className="mtk-rows">
              {items.map((s) => (
                <SuggestionRow key={s.id} s={s} picks={picks} now={now} />
              ))}
            </ul>
          )}
        </div>
      </div>
      <footer className="mtk-foot">
        <AddPickedButton picks={picks} />
        <button type="button" className="mtk-btn" onClick={onLater}>
          <IconClock size={16} aria-hidden="true" /> Later
        </button>
        <span className="mtk-hint" role="status">
          {picks.note ?? WRAP_HINT}
        </span>
      </footer>
    </section>
  );
}

export function Sub({ icon, label, right }: { icon: ReactNode; label: string; right?: string | null }) {
  return (
    <div className="mtk-sub">
      <span className="mtk-sub-l">
        {icon}
        {label}
      </span>
      {right && <span className="mtk-sub-r">{right}</span>}
    </div>
  );
}
