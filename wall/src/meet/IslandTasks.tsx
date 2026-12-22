import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { BriefOut } from '../bridge/meetBrief';
import { openTask } from '../tasks/model';
import { addFromClick, LOCKED_NOTE, missedLine, partialOf } from './addFlow';
import { BriefTasks, briefTasksLabel, tasksForTags } from './BriefTasks';
import type { BriefTasksSlot } from './BriefV2';
import { CatchUp } from './CatchUp';
import { useCatchUp } from './FollowUps';
import { cleanFollowups, occurrenceKey } from './followupsModel';
import { selectPending, useFollowups } from './followupsStore';
import type { Meeting } from './model';
import { suggestionDraft } from './SuggestionList';
import { draftFacts, dueWords, type KnownSets, type TaskDraft } from './taskDraft';
import { TaskEditor } from './TaskEditor';
import { useTaskEdit } from './taskEditStore';
import { useKnownSets } from './useKnownSets';
import { WrapUp } from './WrapUp';

const BOARD_EVERY_MS = 120_000;
export type IslandCardKind = 'ask' | 'owed' | 'wrap' | 'catchup';
const WRAP_CLOSED_MAX = 20;

function endedWords(end: number, now: number): string {
  const min = Math.max(0, Math.round((now - end) / 60_000));
  if (min < 1) return 'ended just now';
  return min < 60 ? `ended ${min}m ago` : `ended ${Math.floor(min / 60)}h ${min % 60}m ago`;
}

/**
 * The task side of the brief card, for Island: reads the board on mount and every 2 minutes (the dedupe, the Ask task
 * context, the Add locks), queues the brief's follow-ups, and decides what the card shows in place of the brief: editor A,
 * an owed item's Add, the wrap-up after a call, or Catch up. `card` is null when the brief shows; `slot` is the brief
 * header's Tasks button and its task view.
 */
export function useIslandTasks({
  briefKey,
  meeting,
  upNext,
  out,
  onAir,
  readerOpen = false,
  clearDay = false,
}: {
  briefKey: string | null;
  meeting?: Meeting;
  upNext?: Meeting;
  out: BriefOut | null;
  onAir: boolean;
  /** A clear day: Follow-ups are open beside this card, so Catch up would show the same list twice. It stays due. */
  clearDay?: boolean;
  /** The thread reader is open: Catch up waits (the wrap-up may still show). */
  readerOpen?: boolean;
}): {
  card: ReactNode | null;
  /** What the card is: an editor (Ask's or an owed item's) or an owed Add stays over On Air; the wrap-up and Catch up never show then. */
  cardKind: IslandCardKind | null;
  slot: BriefTasksSlot | undefined;
} {
  const known = useKnownSets();
  // The queue, the wrap-up, Later, the owed items and Catch up's lines key on the occurrence, never the action key (renewed on every read).
  const occ = meeting ? occurrenceKey(meeting) : null;
  const readBoard = useFollowups((x) => x.readBoard);
  const see = useFollowups((x) => x.see);
  const handle = useFollowups((x) => x.handle);
  const handled = useFollowups((x) => x.state.handled);
  const openTasks = useFollowups((x) => x.openTasks);
  const pending = useFollowups(useShallow(selectPending));
  const edit = useTaskEdit();
  const [tasksOpen, setTasksOpen] = useState(false);
  // Meetings whose wrap-up was put away with Later, newest last; a few is plenty for one day's calls.
  const [wrapClosed, setWrapClosed] = useState<readonly string[]>([]);

  useEffect(() => {
    void readBoard();
    const t = setInterval(() => void readBoard(), BOARD_EVERY_MS);
    return () => clearInterval(t);
  }, [readBoard]);

  const followups = useMemo(() => cleanFollowups(out?.followups ?? null), [out?.followups]);
  useEffect(() => {
    if (!meeting || !briefKey || !occ || !followups) return;
    see({ key: occ, title: meeting.title, start: meeting.start, end: meeting.end }, followups);
  }, [briefKey, occ, meeting, followups, see]);
  useEffect(() => setTasksOpen(false), [occ]);
  // An owed item's editor or Add belongs to the meeting it came from: another meeting on the card puts it away.
  const owedKey = edit.editing?.origin.kind === 'owed' ? edit.editing.origin.meetingKey : (edit.owedDraft?.meetingKey ?? undefined);
  const owedElsewhere = owedKey !== undefined && owedKey !== occ;
  const { close: closeEdit, clearOwed } = edit;
  const owedEditing = edit.editing?.origin.kind === 'owed';
  useEffect(() => {
    if (!owedElsewhere) return;
    // Only the owed item's editor closes; an Ask card's editor in the Ask panel is left alone.
    if (owedEditing) closeEdit();
    clearOwed();
  }, [owedElsewhere, owedEditing, closeEdit, clearOwed]);

  // Catch up is timed against the call on screen and the one after it: a free stretch is the gap before the next start.
  const busy = useMemo(
    () =>
      [meeting, upNext]
        .filter((m): m is Meeting => !!m)
        .map((m) => ({ start: Date.parse(m.start), end: Date.parse(m.end) }))
        .filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end)),
    [meeting, upNext],
  );
  const catchUp = useCatchUp(busy, pending.length);

  const now = new Date();
  let card: ReactNode | null = null;
  let cardKind: IslandCardKind | null = null;
  // Editor A opens here, in the centre card, for an Ask card's Change (Save hands the draft back to that card) or an owed item.
  if (owedElsewhere) {
    // Put away by the effect above; nothing from the other meeting is drawn meanwhile.
  } else if (edit.editing?.origin.kind === 'ask') {
    card = <TaskEditor heading="New task" source={edit.editing.source} initial={edit.editing.draft} lists={known.lists} tags={known.tags} now={now} onSave={edit.save} onCancel={edit.close} />;
    cardKind = 'ask';
  } else if (edit.editing?.origin.kind === 'owed') {
    card = <TaskEditor heading="Edit task" source={edit.editing.source} initial={edit.editing.draft} lists={known.lists} tags={known.tags} now={now} onSave={edit.save} onCancel={edit.close} />;
    cardKind = 'owed';
  } else if (edit.owedDraft) {
    // Once the item is handled (a clean add, this mount or an earlier one), the card shows only its done line: never Add.
    const done = Object.hasOwn(handled, `owed:${edit.owedDraft.id}`);
    card = <OwedAdd key={edit.owedDraft.id} owed={edit.owedDraft} known={known} done={done} onClose={edit.clearOwed} onClean={(id) => handle([`owed:${id}`], 'added')} />;
    cardKind = 'owed';
  } else if (meeting && briefKey && occ && !onAir && followups && !wrapClosed.includes(occ)) {
    const t = now.getTime();
    const end = Date.parse(meeting.end);
    const nextStarted = upNext ? Date.parse(upNext.start) <= t : false;
    if (Number.isFinite(end) && end <= t && !nextStarted) {
      cardKind = 'wrap';
      card = (
        <WrapUp
          title={meeting.title}
          ended={endedWords(end, t)}
          company={out?.company?.name ?? null}
          followups={followups}
          items={pending.filter((q) => q.meetingKey === occ)}
          known={known}
          now={now}
          onLater={() => setWrapClosed((was) => [...was.filter((k) => k !== occ), occ].slice(-WRAP_CLOSED_MAX))}
        />
      );
    }
  }
  if (!card && catchUp.due && !clearDay && !onAir && !readerOpen && pending.length > 0) {
    const lines: Record<string, string> = {};
    if (occ && followups?.summary[0]) lines[occ] = followups.summary[0];
    cardKind = 'catchup';
    card = <CatchUp items={pending} known={known} lines={lines} now={now} onKeep={catchUp.dismiss} />;
  }

  const tagWord = out?.company?.name ?? null;
  // An owed item added cleanly stops offering + Task (its handled mark lasts 30 days).
  const owed = out ? owedOf(out, occ).filter((o) => !Object.hasOwn(handled, `owed:${o.id}`)) : [];
  const shown = tagWord ? tasksForTags(openTasks, [tagWord]) : [];
  const slot: BriefTasksSlot | undefined = out
    ? {
        label: briefTasksLabel(shown.length),
        open: tasksOpen,
        toggle: () => setTasksOpen((v) => !v),
        body: (
          <BriefTasks
            tasks={shown}
            tagWord={tagWord ?? 'this client'}
            owed={owed}
            now={now}
            onOpen={openTask}
            onTask={(o) => {
              const d = suggestionDraft({ title: o.title, due: null }, known, now);
              if (d) edit.open({ origin: { kind: 'owed', id: o.id, meetingKey: occ }, draft: d, source: `Owed in mail: ${o.title}` });
            }}
          />
        ),
      }
    : undefined;
  return { card, cardKind, slot };
}

/** FNV-1a of a string, as 8 hex digits: a short id part that fits the lock id's characters. */
function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** The owed-by-you items as the brief task view lists them; the id is the item's place, kept to the lock id's characters. */
function owedOf(out: BriefOut, occ: string | null): { id: string; title: string }[] {
  const items = out.digest?.openItems ?? [];
  const base = occ ? `m${shortHash(occ)}` : 'brief';
  return items
    .map((o, i) => ({ o, i }))
    .filter(({ o }) => o.owner === 'you' && o.status === 'owed')
    .slice(0, 6)
    .map(({ o, i }) => ({ id: `${base}-${i}`, title: o.title }));
}

/**
 * An owed item's Add, after its editor Save. Add makes the task once: a press after a partial add re-runs only the writes
 * that missed on that task, and a clean add shows a done line and marks the item handled. A press while the first is
 * still landing says so.
 */
export function OwedAdd({
  owed,
  known,
  done = false,
  onClose,
  onClean,
}: {
  owed: { id: string; title: string; draft: TaskDraft };
  known: KnownSets;
  /** The item is already handled: show the done line only, so a remount never offers Add again. */
  done?: boolean;
  onClose: () => void;
  onClean: (id: string) => void;
}) {
  const lockId = `owed:${owed.id}`;
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'clean' | 'partial' | 'failed' | 'locked'; line: string | null }>(() =>
    done ? { kind: 'clean', line: 'Added to the task app' } : partialOf(lockId) ? { kind: 'partial', line: missedLine(partialOf(lockId)!.missed) } : { kind: 'idle', line: null },
  );
  const made = state.kind === 'clean' || state.kind === 'partial';
  return (
    <section className="mtk-owed-confirm" aria-label="Add the task">
      <h3 className="mtk-ed-title">{owed.title}</h3>
      <p className="mtk-dim">{[dueWords(owed.draft, new Date()), draftFacts(owed.draft)].filter(Boolean).join(' · ')}</p>
      {state.line && (
        <p className="mtk-note" role="status">
          {state.line}
        </p>
      )}
      <div className="mtk-foot">
        <button type="button" className="mtk-btn" onClick={onClose}>
          {made ? 'Close' : 'Cancel'}
        </button>
        {state.kind !== 'clean' && (
          <button
            type="button"
            className="mtk-btn mtk-btn-go"
            disabled={state.kind === 'busy'}
            onClick={async (e) => {
              setState({ kind: 'busy', line: null });
              try {
                const r = await addFromClick(e, lockId, owed.draft, known, new Date());
                if (!r) return setState({ kind: 'locked', line: LOCKED_NOTE });
                const m = missedLine(r.missed);
                if (m) return setState({ kind: 'partial', line: m });
                onClean(owed.id);
                setState({ kind: 'clean', line: 'Added to the task app' });
              } catch (err) {
                setState({ kind: 'failed', line: err instanceof Error ? err.message : 'Not added: check the board before trying again' });
              }
            }}
          >
            {state.kind === 'partial' ? 'Set the rest' : state.kind === 'busy' ? 'Adding' : 'Add to task app'}
          </button>
        )}
      </div>
    </section>
  );
}
