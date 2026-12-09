import { IconListDetails } from '@tabler/icons-react';
import { AddPickedButton, SuggestionRow, useSuggestionPicks } from './SuggestionList';
import { TaskEditor } from './TaskEditor';
import { catchUpHead } from './catchUpModel';
import { byMeeting, tickedFirst, type QueueItem } from './followupsModel';
import type { KnownSets } from './taskDraft';

export const CATCH_HINT = 'Ticked first: yours, with a date.';

export interface CatchUpProps {
  /** The pending follow-ups (deduped). */
  items: readonly QueueItem[];
  known: KnownSets;
  /** One summary line per meeting key, when the brief gave one. Plain text. */
  lines?: Readonly<Record<string, string>>;
  now?: Date;
  /** Keep for later: closes the card; the queue stays as it is. */
  onKeep: () => void;
}

function hourText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  return `${h % 12 === 0 ? 12 : h % 12}${d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * Catch up: the follow-ups of the calls since the last look, grouped by call, at the first free 15 minutes before the next
 * meeting (or once at 5 PM). Ticked first: yours, with a date. Add writes the ticked ones; Keep for later leaves the queue.
 */
export function CatchUp({ items, known, lines = {}, now = new Date(), onKeep }: CatchUpProps) {
  const picks = useSuggestionPicks(items, known, now);
  const groups = byMeeting(items);
  const editing = items.find((s) => s.id === picks.editing);
  if (editing) {
    const d = picks.draftOf(editing);
    if (d)
      return (
        <div className="mtk-card">
          <TaskEditor heading="Edit task" source={editing.quote ? `${editing.source === 'krisp' ? 'Krisp action item' : 'From the brief'}: "${editing.quote}"` : null} initial={d} lists={known.lists} tags={known.tags} now={now} onSave={(nd) => picks.saveDraft(editing.id, nd)} onCancel={() => picks.edit(null)} />
        </div>
      );
  }
  const first = groups[0] ? new Date(groups[0].start) : null;
  const head = catchUpHead(groups.length, first && !Number.isNaN(first.getTime()) ? first : null, items.length, items.filter(tickedFirst).length);
  return (
    <section className="mtk-card mtk-catch" aria-label="Catch up">
      <header className="mtk-head">
        <IconListDetails size={18} aria-hidden="true" />
        <span className="mtk-kicker">Catch up</span>
        <span className="mtk-head-name ellipsis">{head}</span>
      </header>
      <div className="mtk-catch-body">
        {groups.map((g) => (
          <div key={g.key} className="mtk-group">
            <div className="mtk-group-hd">
              <span className="mtk-group-at">{hourText(g.start)}</span>
              <span className="mtk-group-t ellipsis">{g.title}</span>
              {lines[g.key] && <span className="mtk-group-line ellipsis">{lines[g.key]}</span>}
            </div>
            <ul className="mtk-rows">
              {g.items.map((s) => (
                <SuggestionRow key={s.id} s={s} picks={picks} now={now} />
              ))}
            </ul>
          </div>
        ))}
      </div>
      <footer className="mtk-foot">
        <AddPickedButton picks={picks} />
        <button type="button" className="mtk-btn" onClick={onKeep}>
          Keep for later
        </button>
        <span className="mtk-hint" role="status">
          {picks.note ?? CATCH_HINT}
        </span>
      </footer>
    </section>
  );
}
