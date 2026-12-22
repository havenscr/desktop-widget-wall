import { IconAlertTriangle, IconCalendarEvent, IconCheck, IconChevronRight, IconClock, IconEdit, IconFileText } from '@tabler/icons-react';
import { useRef, useState } from 'react';
import type { BriefOut } from '../bridge/meetBrief';
import { useConnected } from '../settings/connections';
import { tip } from '../ui/HoverTip';
import { briefView } from './briefModel';
import { Popover } from './BriefV2';
import { BriefNote } from './Island';
import { NOTHING_ON_FILE } from './islandModel';
import { clockText, occurrenceId, occurrenceKey, timeRange } from './model';
import { briefChip, busyMinutes, dateText, firstUpText, hasBrief, lengthText, type Ahead, type AheadMeeting } from './nextDayModel';
import { sharpenKey, useNoteDrafts, useSharpen } from './sharpen';
import { countWords } from './todayModel';
import { useBrief, type BriefRead } from './useBrief';

const CHIP_ICONS = { ready: IconCheck, settle: IconAlertTriangle, building: IconClock } as const;

function Row({ m, out, gaveUp, label, onPick }: { m: AheadMeeting; out: BriefOut | null; gaveUp: boolean; label: string; onPick: (id: string) => void }) {
  const chip = briefChip(out, gaveUp);
  const I = chip && CHIP_ICONS[chip.tone];
  const people = m.people === undefined ? null : m.people === 1 ? '1 person' : `${m.people} people`;
  return (
    <button type="button" className="meet-nd-row" aria-label={`Show ${m.title}`} onClick={() => onPick(occurrenceId(m))} {...tip(`${m.title}\n${timeRange(m)}${label ? ` · ${label}` : ''}\nClick to show it`)}>
      <span className="meet-nd-t">{clockText(Date.parse(m.start))}</span>
      <span className="meet-nd-n ellipsis">{m.title}</span>
      {people && <span className="meet-nd-p">{people}</span>}
      <span className="meet-nd-sp" />
      {chip && I && (
        <span className="meet-nd-chip" data-tone={chip.tone}>
          <I size={16} stroke={2} aria-hidden="true" />
          {chip.text}
        </span>
      )}
      <IconChevronRight className="meet-nd-go" size={20} stroke={1.8} aria-hidden="true" />
    </button>
  );
}

/** A row that reads its own meeting's brief, for its state. */
function ReadRow(p: { m: AheadMeeting; label: string; onPick: (id: string) => void }) {
  const brief = useBrief(p.m.key, occurrenceKey(p.m), true);
  return <Row {...p} out={brief.out} gaveUp={brief.gaveUp} />;
}

/** The first meeting's brief: its words, or the line and key the brief card shows when there is none to read. Words kept from an earlier read, after one that failed, say so. */
function FirstUp({ brief, helper }: { brief: BriefRead; helper: boolean }) {
  const text = brief.gaveUp ? null : firstUpText(brief.out);
  const view = briefView(brief.out, brief.err, Date.now(), { gaveUp: brief.gaveUp, noBrief: !helper });
  const words = text ?? (view.mode === 'empty' ? NOTHING_ON_FILE : null);
  return (
    <>
      {words && (
        <div className="meet-nd-brief" data-quiet={text ? undefined : 'true'}>
          {words}
        </div>
      )}
      {(!words || view.stale) && (
        <div className="meet-nd-note">
          <BriefNote view={view} retry={brief.retry} />
        </div>
      )}
    </>
  );
}

/** The middle card of a clear day: the next day that has meetings, then its first meeting's brief. A row opens its meeting in the hero. */
export function NextDayCard({ ahead, labels, onPick }: { ahead: Ahead; labels: Map<string, string>; onPick: (id: string) => void }) {
  const helper = useConnected('brief');
  const first = ahead.meetings[0];
  const brief = useBrief(first.key, occurrenceKey(first), true);
  const [note] = useSharpen(sharpenKey(first));
  const list = ahead.meetings;
  // The editor belongs to the meeting it was opened for, whatever a refresh makes the first one. Words typed and not saved
  // when the card went away bring it back.
  const [writing, setWriting] = useState<AheadMeeting | null>(() => list.find((m) => useNoteDrafts.getState().all[sharpenKey(m)] !== undefined) ?? null);
  const writingKey = writing && sharpenKey(writing);
  const [written, setWritten] = useSharpen(writingKey);
  const noteBtn = useRef<HTMLButtonElement>(null);
  const closeNote = (outside?: boolean) => {
    setWriting(null);
    // A press elsewhere keeps the focus it took.
    if (!outside) noteBtn.current?.focus();
  };
  const toggleNote = () => {
    if (!writingKey) setWriting(first);
    else if (useNoteDrafts.getState().all[writingKey] === undefined) closeNote();
  };
  return (
    <section className="panel meet-island meet-nd" aria-label="Next day">
      <div className="meet-nd-hd">
        <IconCalendarEvent size={20} stroke={1.8} aria-hidden="true" />
        <span className="k meet-k">Next day</span>
        <span className="meet-nd-date">{dateText(Date.parse(first.start))}</span>
        <span className="meet-nd-total">{`${countWords(list.length)}, ${lengthText(busyMinutes(list))}`}</span>
      </div>
      <div className="meet-nd-rows">
        {list.map((m, i) => {
          const label = labels.get(m.accountId) ?? '';
          // The first meeting's brief is read once, for its row and for First up.
          return i === 0 ? <Row key={occurrenceId(m)} m={m} label={label} onPick={onPick} out={brief.out} gaveUp={brief.gaveUp} /> : <ReadRow key={occurrenceId(m)} m={m} label={label} onPick={onPick} />;
        })}
      </div>
      <div className="meet-nd-first">
        <div className="meet-nd-k ellipsis" {...tip(first.title)}>{`First up: ${first.title}`}</div>
        <FirstUp brief={brief} helper={helper} />
        {note.note && (
          <div className="mb-note ellipsis" {...tip(note.note)}>
            <b>Your note:</b> {note.note}
          </div>
        )}
      </div>
      <div className="meet-nd-foot">
        {hasBrief(brief.out) && (
          <button type="button" className="meet-btn" onClick={() => onPick(occurrenceId(first))} {...tip('Show this meeting and its whole brief')}>
            <IconFileText size={18} stroke={1.8} aria-hidden="true" />
            Open the brief
          </button>
        )}
        <button type="button" className="meet-btn" ref={noteBtn} aria-expanded={writing !== null} onClick={toggleNote} {...tip('A note only you see, kept on this wall')}>
          <IconEdit size={18} stroke={1.8} aria-hidden="true" />
          {note.note ? 'Edit note' : 'Add a note'}
        </button>
      </div>
      {writing && writingKey && <Popover key={writingKey} pop="note" m={{ recurring: writing.series !== undefined }} s={written} set={setWritten} onClose={closeNote} all={[]} noteKey={writingKey} title={writing.title} />}
    </section>
  );
}
