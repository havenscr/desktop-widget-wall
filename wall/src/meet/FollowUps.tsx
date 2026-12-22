import { useEffect, useState } from 'react';
import { AddPickedButton, SuggestionRow, useSuggestionPicks } from './SuggestionList';
import { TaskEditor } from './TaskEditor';
import { catchUpDue, type BusySpan } from './catchUpModel';
import { byMeeting, type QueueItem } from './followupsModel';
import { useFollowups } from './followupsStore';
import type { KnownSets } from './taskDraft';

/** The tab's label on Meet's right panel: "Follow-ups · 7". */
export function followUpsTabLabel(count: number): string {
  return count > 0 ? `Follow-ups · ${count}` : 'Follow-ups';
}

/**
 * Meet's Follow-ups tab: every pending suggestion, grouped by call, with ticks, the pencil and Add; Drop marks the ticked
 * ones handled without writing. It stays until each is added or dropped (the queue outlives the helper's hour).
 */
export function FollowUps({ items, known, now = new Date() }: { items: readonly QueueItem[]; known: KnownSets; now?: Date }) {
  const picks = useSuggestionPicks(items, known, now);
  const handle = useFollowups((s) => s.handle);
  const editing = items.find((s) => s.id === picks.editing);
  if (editing) {
    const d = picks.draftOf(editing);
    if (d) return <TaskEditor heading="Edit task" scrolls initial={d} lists={known.lists} tags={known.tags} now={now} onSave={(nd) => picks.saveDraft(editing.id, nd)} onCancel={() => picks.edit(null)} />;
  }
  if (items.length === 0) return <p className="mtk-empty">No follow-ups waiting.</p>;
  return (
    <section className="mtk-fu" aria-label="Follow-ups">
      <div className="mtk-fu-list">
        {byMeeting(items).map((g) => (
          <div key={g.key} className="mtk-group">
            <div className="mtk-group-hd">
              <span className="mtk-group-t ellipsis">{g.title}</span>
            </div>
            <ul className="mtk-rows">
              {g.items.map((s) => (
                <SuggestionRow key={s.id} s={s} picks={picks} now={now} compact />
              ))}
            </ul>
          </div>
        ))}
      </div>
      <footer className="mtk-foot">
        <AddPickedButton picks={picks} />
        <button type="button" className="mtk-btn" disabled={picks.picked.length === 0} onClick={() => handle(picks.picked.map((s) => s.id), 'dropped')}>
          Drop ticked
        </button>
        {picks.note && (
          <span className="mtk-hint" role="status">
            {picks.note}
          </span>
        )}
      </footer>
    </section>
  );
}

/** The count on Meet's rail key: nothing at zero. */
export function FollowUpsBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="mtk-rail-count" aria-label={`${count} follow-ups waiting`}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

export const CATCH_SHOWN_KEY = 'wall2.meet.catchUpShown';

function loadShown(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(CATCH_SHOWN_KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string').slice(-40) : []);
  } catch {
    return new Set();
  }
}

/**
 * The Catch up moment due now (a key), checked every 30 seconds, or null. `dismiss` marks it shown so it comes once per
 * free stretch and once at 5 PM.
 */
const wallNow = () => new Date();

export function useCatchUp(busy: readonly BusySpan[], pendingCount: number, nowFn: () => Date = wallNow): { due: string | null; dismiss: () => void } {
  const [due, setDue] = useState<string | null>(null);
  useEffect(() => {
    const check = () => setDue(catchUpDue(nowFn(), busy, pendingCount, loadShown()));
    check();
    const t = setInterval(check, 30_000);
    return () => clearInterval(t);
  }, [busy, pendingCount, nowFn]);
  return {
    due,
    dismiss: () => {
      if (!due) return;
      const shown = loadShown();
      shown.add(due);
      try {
        localStorage.setItem(CATCH_SHOWN_KEY, JSON.stringify([...shown].slice(-40)));
      } catch {
        /* blocked store */
      }
      setDue(null);
    },
  };
}
