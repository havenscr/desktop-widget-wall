import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { BriefOut } from '../bridge/meetBrief';
import { openTask } from '../tasks/model';
import { addFromClick, missedLine } from './addFlow';
import { BriefTasks, briefTasksLabel, tasksForTags } from './BriefTasks';
import type { BriefTasksSlot } from './BriefV2';
import { CatchUp } from './CatchUp';
import { useCatchUp } from './FollowUps';
import { cleanFollowups } from './followupsModel';
import { selectPending, useFollowups } from './followupsStore';
import type { Meeting } from './model';
import { suggestionDraft } from './SuggestionList';
import { draftFacts } from './taskDraft';
import { TaskEditor } from './TaskEditor';
import { useTaskEdit } from './taskEditStore';
import { useKnownSets } from './useKnownSets';
import { WrapUp } from './WrapUp';

const BOARD_EVERY_MS = 120_000;

function endedWords(end: number, now: number): string {
  const min = Math.max(0, Math.round((now - end) / 60_000));
  return min < 1 ? 'ended just now' : `ended ${min} min ago`;
}

/**
 * The task side of the brief card, for Island: reads the board on mount and every 2 minutes (the dedupe, the Ask task
 * context, the Add locks), queues the brief's follow-ups, and decides what the card shows in place of the brief: editor A,
 * an owed item's Add, the wrap-up after a call, or Catch up. `card` is null when the brief shows; `slot` is the brief
 * header's Tasks button and its task view.
 */
export function useIslandTasks({ briefKey, meeting, upNext, out, onAir }: { briefKey: string | null; meeting?: Meeting; upNext?: Meeting; out: BriefOut | null; onAir: boolean }): { card: ReactNode | null; slot: BriefTasksSlot | undefined } {
  const known = useKnownSets();
  const readBoard = useFollowups((x) => x.readBoard);
  const see = useFollowups((x) => x.see);
  const openTasks = useFollowups((x) => x.openTasks);
  const pending = useFollowups(useShallow(selectPending));
  const edit = useTaskEdit();
  const [tasksOpen, setTasksOpen] = useState(false);
  const [wrapClosed, setWrapClosed] = useState<string | null>(null);
  const [owedNote, setOwedNote] = useState<string | null>(null);

  useEffect(() => {
    void readBoard();
    const t = setInterval(() => void readBoard(), BOARD_EVERY_MS);
    return () => clearInterval(t);
  }, [readBoard]);

  const followups = useMemo(() => cleanFollowups(out?.followups ?? null), [out?.followups]);
  useEffect(() => {
    if (!meeting || !briefKey || !followups) return;
    see({ key: briefKey, title: meeting.title, start: meeting.start, end: meeting.end }, followups);
  }, [briefKey, meeting, followups, see]);
  useEffect(() => setTasksOpen(false), [briefKey]);

  // Catch up is timed against the call on screen and the one after it: a free stretch is the gap before the next start.
  const busy = useMemo(
    () => [meeting, upNext].filter((m): m is Meeting => !!m).map((m) => ({ start: Date.parse(m.start), end: Date.parse(m.end) })).filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end)),
    [meeting, upNext],
  );
  const catchUp = useCatchUp(busy, pending.length);

  const now = new Date();
  let card: ReactNode | null = null;
  // An Ask card's editor opens in the Ask panel (AskTaskSlot); the card takes only the owed item's.
  if (edit.editing?.origin.kind === 'owed') {
    card = <TaskEditor heading="Edit task" source={edit.editing.source} initial={edit.editing.draft} lists={known.lists} tags={known.tags} now={now} onSave={edit.save} onCancel={edit.close} />;
  } else if (edit.owedDraft) {
    const o = edit.owedDraft;
    card = (
      <section className="mtk-owed-confirm" aria-label="Add the task">
        <h3 className="mtk-ed-title">{o.title}</h3>
        <p className="mtk-dim">{draftFacts(o.draft)}</p>
        {owedNote && <p className="mtk-note" role="status">{owedNote}</p>}
        <div className="mtk-foot">
          <button type="button" className="mtk-btn" onClick={() => (setOwedNote(null), edit.clearOwed())}>
            Cancel
          </button>
          <button
            type="button"
            className="mtk-btn mtk-btn-go"
            onClick={async (e) => {
              try {
                const r = await addFromClick(e, `owed:${o.id}`, o.draft, known, new Date());
                if (r) {
                  const m = missedLine(r.missed);
                  setOwedNote(m);
                  if (!m) edit.clearOwed();
                }
              } catch {
                setOwedNote('Not added: check the board before trying again');
              }
            }}
          >
            Add to task app
          </button>
        </div>
      </section>
    );
  } else if (meeting && briefKey && !onAir && followups && wrapClosed !== briefKey) {
    const t = now.getTime();
    const end = Date.parse(meeting.end);
    const nextStarted = upNext ? Date.parse(upNext.start) <= t : false;
    if (Number.isFinite(end) && end <= t && !nextStarted) {
      card = (
        <WrapUp
          title={meeting.title}
          ended={endedWords(end, t)}
          company={out?.company?.name ?? null}
          followups={followups}
          items={pending.filter((q) => q.meetingKey === briefKey)}
          known={known}
          now={now}
          onLater={() => setWrapClosed(briefKey)}
        />
      );
    }
  }
  if (!card && catchUp.due && !onAir && pending.length > 0) {
    const lines: Record<string, string> = {};
    if (briefKey && followups?.summary[0]) lines[briefKey] = followups.summary[0];
    card = <CatchUp items={pending} known={known} lines={lines} now={now} onKeep={catchUp.dismiss} />;
  }

  const tagWord = out?.company?.name ?? null;
  const owed = out ? owedOf(out, briefKey) : [];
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
              if (d) edit.open({ origin: { kind: 'owed', id: o.id }, draft: d, source: `Owed in mail: ${o.title}` });
            }}
          />
        ),
      }
    : undefined;
  return { card, slot };
}

/** The owed-by-you items as the brief task view lists them; the id is the item's place, kept to the lock id's characters. */
function owedOf(out: BriefOut, briefKey: string | null): { id: string; title: string }[] {
  const items = out.digest?.openItems ?? [];
  const base = (briefKey ?? 'brief').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'brief';
  return items
    .map((o, i) => ({ o, i }))
    .filter(({ o }) => o.owner === 'you' && o.status === 'owed')
    .slice(0, 6)
    .map(({ o, i }) => ({ id: `${base}-${i}`, title: o.title }));
}
