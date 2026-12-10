import { IconCheck, IconPencil } from '@tabler/icons-react';
import { useState, useSyncExternalStore, type MouseEvent } from 'react';
import { tip } from '../ui/HoverTip';
import { addFromClick, isLocked, LOCKED_NOTE, locksVersion, missedLine, subscribeLocks } from './addFlow';
import { tickedFirst, type Suggestion } from './followupsModel';
import { useFollowups } from './followupsStore';
import { dueLabel, proposalDraft, quadrantCode, ymd, type KnownSets, type TaskDraft } from './taskDraft';

/** The draft a suggestion starts as: its title and date (a date already gone is dropped), the defaults for the rest. */
export function suggestionDraft(s: Pick<Suggestion, 'title' | 'due'>, known: KnownSets, now: Date): TaskDraft | null {
  return proposalDraft({ title: s.title, due: s.due && s.due >= ymd(now) ? s.due : null }, known, now);
}

/** Ticks, edited drafts and the Add of a list of suggestions; shared by the wrap-up card, Catch up and the Follow-ups tab. */
export function useSuggestionPicks(items: readonly Suggestion[], known: KnownSets, now: Date) {
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, TaskDraft>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useSyncExternalStore(subscribeLocks, locksVersion);
  const handle = useFollowups((s) => s.handle);
  const draftOf = (s: Suggestion) => drafts[s.id] ?? suggestionDraft(s, known, now);
  const ticked = (s: Suggestion) => (ticks[s.id] ?? tickedFirst(s)) && draftOf(s) !== null && !isLocked(s.id);
  const picked = items.filter(ticked);

  /** Adds every ticked suggestion, one at a time: called only from the Add button's click handler. */
  const addPicked = async (e: MouseEvent) => {
    if (busy) return;
    const event = { type: e.type };
    setBusy(true);
    setNote(null);
    let added = 0;
    let failed = 0;
    let locked = 0;
    const missedNotes: string[] = [];
    for (const s of picked) {
      const d = draftOf(s);
      if (!d) continue;
      try {
        const r = await addFromClick(event, s.id, d, known, now);
        if (r) {
          added += 1;
          handle([s.id], 'added');
          const m = missedLine(r.missed);
          if (m) missedNotes.push(m);
        } else locked += 1;
      } catch {
        failed += 1;
      }
    }
    setBusy(false);
    setNote(failed > 0 ? `${added} added, ${failed} not added: check the board before trying again` : (missedNotes[0] ?? (added > 0 ? `${added} added` : locked > 0 ? LOCKED_NOTE : null)));
  };

  return {
    ticked,
    picked,
    busy,
    note,
    editing,
    draftOf,
    toggle: (s: Suggestion) => setTicks((t) => ({ ...t, [s.id]: !ticked(s) })),
    edit: (id: string | null) => setEditing(id),
    saveDraft: (id: string, d: TaskDraft) => {
      setDrafts((all) => ({ ...all, [id]: d }));
      setTicks((t) => ({ ...t, [id]: true }));
      setEditing(null);
    },
    addPicked,
  };
}

export type SuggestionPicks = ReturnType<typeof useSuggestionPicks>;

/** One row: tick, title, its list and source, due, and the pencil that opens the editor. */
export function SuggestionRow({ s, picks, now, compact = false }: { s: Suggestion; picks: SuggestionPicks; now: Date; compact?: boolean }) {
  const d = picks.draftOf(s);
  const locked = isLocked(s.id);
  const on = picks.ticked(s);
  const sub = [d?.list, s.mine ? null : 'waiting'].filter(Boolean).join(' · ');
  const from = s.source === 'krisp' ? 'Krisp' : 'Brief';
  return (
    <li className="mtk-row" data-compact={compact ? 'true' : undefined} data-locked={locked ? 'true' : undefined}>
      <button type="button" className="mtk-tick" role="checkbox" aria-checked={on} aria-label={`Add ${s.title}`} disabled={locked || !d} onClick={() => picks.toggle(s)}>
        {on && <IconCheck size={14} stroke={3} />}
      </button>
      <span className="mtk-row-main">
        <span className="mtk-row-title">{d?.title ?? s.title}</span>
        {!compact && (
          <span className="mtk-row-sub">
            {sub && `${sub} · `}
            <span className="mtk-row-from" data-from={s.source}>
              {from}
            </span>
          </span>
        )}
      </span>
      {d && d.quadrant === 'q1' && <span className="mtk-row-q">{quadrantCode(d.quadrant)}</span>}
      <span className="mtk-row-due">{locked ? 'Adding' : dueLabel(d?.due ?? null, now)}</span>
      <button type="button" className="mtk-pencil" aria-label={`Change ${s.title}`} disabled={locked || !d} onClick={() => picks.edit(s.id)} {...tip('Change before adding')}>
        <IconPencil size={14} />
      </button>
    </li>
  );
}

/** "Add 3 to task app": the one button that writes. */
export function AddPickedButton({ picks }: { picks: SuggestionPicks }) {
  const n = picks.picked.length;
  return (
    <button type="button" className="mtk-btn mtk-btn-add" disabled={n === 0 || picks.busy} onClick={(e) => void picks.addPicked(e)}>
      <IconCheck size={16} aria-hidden="true" /> {picks.busy ? 'Adding' : `Add ${n} to task app`}
    </button>
  );
}
