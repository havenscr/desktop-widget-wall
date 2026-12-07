import { IconBrandTeams, IconCheck, IconChecklist, IconChevronLeft, IconChevronRight, IconCircle, IconFileText, IconMail, IconUsers } from '@tabler/icons-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { personAction, type PersonAction } from '../bridge/meetBrief';
import { invoke } from '../bridge/tauri';
import { useOnAirLive } from '../onair/useOnAirLiveReport';
import { tip } from '../ui/HoverTip';
import { AskBox } from './AskBox';
import { AskPanel } from './AskPanel';
import { BriefFeed } from './BriefFeed';
import { BriefConnect } from './BriefKey';
import { OFF_LINE, REFRESH_LINE, briefView } from './briefModel';
import { initials } from './heroModel';
import { HOW_TO, indexName, inviteSize, islandKinds, stepKind, type IslandKind, type KindId } from './islandModel';
import { type MeetingDetails, type Person, type Reply } from './model';
import { ADDRESS_LINES, usePersonAddress } from './personDetailsModel';
import { useMeetStore } from './meetStore';
import { useBrief } from './useBrief';
import { useBriefAsk, type BriefAsk } from './useBriefAsk';
import type { ChecklistRead } from './useChecklist';

const ICONS = { mail: IconMail, users: IconUsers, checklist: IconChecklist } as const;

/** How many people rows the large pane draws; the rest are a count. */
export const PEOPLE_ROWS = 6;

const REPLY_WORDS: Record<Reply, string> = { yes: 'Said yes', maybe: 'Maybe', no: 'Declined', none: 'No reply yet', organizer: 'Organizer' };

function KindIcon({ kind, size }: { kind: IslandKind['icon']; size: number }) {
  const I = ICONS[kind];
  return <I size={size} stroke={1.8} aria-hidden="true" />;
}

/** The brief's quiet line (and Retry) under the island's usual pages; nothing when the brief has nothing to say. */
function BriefNote({ view, retry }: { view: ReturnType<typeof briefView>; retry: () => void }) {
  const line = view.stale ? REFRESH_LINE : view.line;
  if (!line) return null;
  if (view.mode === 'off' && line === OFF_LINE) return <BriefConnect onChanged={retry} />;
  return (
    <>
      <span className="meet-brief-note meet-xs meet-dimline ellipsis">{line}</span>
      {(view.retry || view.stale) && (
        <button type="button" className="meet-btn meet-retry" onClick={retry} {...tip('Read the brief again now')}>
          Retry
        </button>
      )}
    </>
  );
}

function InvitePane({ text }: { text: string }) {
  return (
    <div className="meet-isl-invite" data-size={inviteSize(text)} {...tip(text)}>
      {text}
    </div>
  );
}

const NO_ADDRESS_TIP = 'The invite gave no address';
const FAILS: Record<'copy' | 'email' | 'teams', string> = { copy: 'Could not copy', email: 'Could not open email', teams: 'Could not open Teams' };

/** The name's tip text, redrawn whenever the row's lookup state changes while the tip is open. */
function NameTip({ subscribe, read }: { subscribe: (f: () => void) => () => void; read: () => string }) {
  return <>{useSyncExternalStore(subscribe, read)}</>;
}

/** One row of the people pane: initials, the name (hover for the address, click to copy it), the reply word, and Email and Teams keys. */
function PersonRow({ p }: { p: Person }) {
  const onAirLive = useOnAirLive();
  // The address is asked for once, the first time the pointer rests on the name; never on render of the list.
  const [asked, setAsked] = useState(false);
  const view = usePersonAddress(asked ? (p.key ?? null) : null, onAirLive);
  // While On Air is live the lookup is dropped (asked goes back to false), so the next hover after it ends asks again.
  useEffect(() => {
    if (onAirLive) setAsked(false);
  }, [onAirLive]);
  // The open name tip subscribes to this text, so the address shows the moment the lookup finishes.
  const text = onAirLive ? ADDRESS_LINES.onair : `${view.kind === 'address' ? view.address : view.kind === 'none' || view.kind === 'wait' ? ADDRESS_LINES.wait : ADDRESS_LINES[view.kind]}\nClick the name to copy`;
  const textRef = useRef(text);
  textRef.current = text;
  const subs = useRef(new Set<() => void>());
  useEffect(() => {
    subs.current.forEach((f) => f());
  }, [text]);
  const subscribe = useRef((f: () => void) => {
    subs.current.add(f);
    return () => void subs.current.delete(f);
  }).current;
  const liveRef = useRef(onAirLive);
  liveRef.current = onAirLive;
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const say = (t: string) => {
    setNote(t);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), 2200);
  };
  const run = async (action: 'copy' | 'email' | 'teams') => {
    if (!p.key) return;
    try {
      await personAction(p.key, action as PersonAction);
      if (action === 'copy') say('Copied');
    } catch {
      say(FAILS[action]);
    }
  };
  const t = tip(() => <NameTip subscribe={subscribe} read={() => textRef.current} />);
  const nameHover = {
    ...t,
    onMouseEnter: (e: React.MouseEvent) => {
      if (!liveRef.current) setAsked(true);
      t.onMouseEnter(e);
    },
    onFocus: (e: React.FocusEvent) => {
      if (!liveRef.current) setAsked(true);
      t.onFocus(e);
    },
  };
  const name = p.key ? (
    <button type="button" className="meet-isl-name meet-isl-namebtn ellipsis" onClick={() => void (liveRef.current || run('copy'))} {...nameHover}>
      {p.name}
    </button>
  ) : (
    <span className="meet-isl-name ellipsis">{p.name}</span>
  );
  const keys = [
    { action: 'email' as const, Icon: IconMail, cls: 'mint', label: `Email ${p.name}` },
    { action: 'teams' as const, Icon: IconBrandTeams, cls: 'cyan', label: `Message ${p.name} on Teams` },
  ];
  return (
    <div className="meet-isl-person" data-reply={p.reply} {...tip(`${p.name}: ${REPLY_WORDS[p.reply].toLowerCase()}`)}>
      <span className="meet-ini lg">{initials(p.name)}</span>
      {name}
      <span className="meet-isl-reply" role={note ? 'status' : undefined}>
        {note ?? REPLY_WORDS[p.reply]}
      </span>
      <span className="meet-isl-acts">
        {keys.map(({ action, Icon, cls, label }) => (
          <button key={action} type="button" className={`meet-isl-ib ${cls}`} aria-label={label} aria-disabled={p.key ? undefined : true} data-off={p.key ? undefined : 'true'} onClick={() => void run(action)} {...tip(p.key ? label : `${label}: ${NO_ADDRESS_TIP}`)}>
            <Icon size={22} stroke={1.8} aria-hidden="true" />
          </button>
        ))}
      </span>
    </div>
  );
}

function PeoplePane({ d }: { d: MeetingDetails }) {
  const named = d.people.slice(0, PEOPLE_ROWS);
  const hidden = d.people.length - named.length + d.peopleMore;
  return (
    <div className="meet-isl-people">
      {named.map((p, i) => (
        <PersonRow key={`${p.name}-${i}`} p={p} />
      ))}
      {hidden > 0 && <div className="meet-xs meet-dimline">+{hidden} more invited</div>}
    </div>
  );
}

function ChecklistPane({ items, ticked, onTick }: { items: readonly string[]; ticked: readonly number[]; onTick: (i: number) => void }) {
  return (
    <div className="meet-isl-check">
      {items.map((t, i) => {
        const on = ticked.includes(i);
        return (
          <button key={`${t}-${i}`} type="button" className="meet-isl-item" data-on={on ? 'true' : undefined} role="checkbox" aria-checked={on} onClick={() => onTick(i)} {...tip(`${t}\nClick to tick it for this meeting only`)}>
            <span className="meet-isl-box" aria-hidden="true">
              {on ? <IconCheck size={20} stroke={2.4} /> : <IconCircle size={22} stroke={1.8} />}
            </span>
            <span className="meet-isl-itext ellipsis">{t}</span>
          </button>
        );
      })}
    </div>
  );
}

/** When no kind has anything: how the checklist file works, and its Open file button. Never an empty box. */
function HowTo({ checklist, reloadSoon, note: brief, top, ask, askPanel }: { checklist: ChecklistRead; reloadSoon: () => void; note: React.ReactNode; top: string | null; ask?: ReactNode; askPanel?: ReactNode }) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <section className="panel meet-island" aria-label="Meeting notes">
      <div className="meet-isl-hd">
        <span className="meet-isl-ico">
          <IconChecklist size={22} stroke={1.8} aria-hidden="true" />
        </span>
        <span className="k meet-k">Your first-meeting list</span>
        {top && <span className="meet-brief-top meet-xs meet-dimline ellipsis">{top}</span>}
        <span className="meet-src" {...tip('The list lives in a text file you write yourself')}>
          From meet-checklist.txt
        </span>
      </div>
      {askPanel ? (
        <div className="meet-isl-body meet-brief-body">{askPanel}</div>
      ) : (
      <div className="meet-isl-howto">
        {checklist.state === 'refused' && checklist.reason && <div className="meet-trouble">{checklist.reason}</div>}
        {HOW_TO.map((l) => (
          <div key={l} className="meet-isl-how">
            {l}
          </div>
        ))}
        <div className="meet-isl-howrow">
          <button
            type="button"
            className="meet-btn cy"
            onClick={() =>
              void invoke('wall2_meet_checklist_open').then(
                () => {
                  setNote(null);
                  reloadSoon();
                },
                () => setNote('Could not open meet-checklist.txt'),
              )
            }
            {...tip('Open meet-checklist.txt in the default editor; a three-line starter is written first when there is none')}
          >
            <IconFileText size={20} aria-hidden="true" />
            Open file
          </button>
          {note && <span className="meet-notice meet-xs">{note}</span>}
          {brief}
        </div>
      </div>
      )}
      {ask && <div className="meet-isl-foot">{ask}</div>}
    </section>
  );
}

/**
 * The island: one kind large at the left, "Also on file" at the right, the order line, arrows and dots under them.
 * Arrows, a click on an index row and the dots change the large kind; nothing turns by itself.
 */
export function Island({ details, checklist, reloadSoon, meetingId, briefKey = null }: { details: MeetingDetails | null | undefined; checklist: ChecklistRead; reloadSoon: () => void; meetingId: string; briefKey?: string | null }) {
  const brief = useBrief(briefKey);
  const onAir = useOnAirLive();
  const view = briefView(brief.out, brief.err, Date.now(), { gaveUp: brief.gaveUp, onAir });
  // Ask stays on the page when the brief is connected and ready but holds nothing yet (and when its last refresh failed).
  const askable = view.mode === 'empty' && brief.out?.state === 'ready' && !onAir;
  // One ask for the footer box and the island body, so the progress, the answer and Cancel show where the question was sent.
  const askState: BriefAsk = useBriefAsk(briefKey, askable, onAir);
  // Ticks and the chosen kind belong to the occurrence of the meeting, so a refresh of the calendar keeps them.
  const ticked = useMeetStore((s) => s.ticks[meetingId]) ?? [];
  const toggle = useMeetStore((s) => s.toggleTick);
  const sel = useMeetStore((s) => s.selected[meetingId]) ?? null;
  const select = useMeetStore((s) => s.select);
  const setSel = (k: KindId) => select(meetingId, k);
  const kinds = islandKinds({ details, checklist: checklist.items });
  if (view.mode === 'feed' && brief.out) return <BriefFeed out={brief.out} view={view} onAir={onAir} retry={brief.retry} briefKey={briefKey} />;
  const note = <BriefNote view={view} retry={brief.retry} />;
  const ask = askable ? <AskBox ask={askState} resetKey={briefKey} /> : null;
  const askPanel = askable && askState.view ? <AskPanel view={askState.view} onBack={askState.back} onClear={askState.clear} /> : null;
  if (kinds.length === 0) return <HowTo checklist={checklist} reloadSoon={reloadSoon} note={view.mode === 'empty' && !view.stale ? null : note} top={view.mode === 'empty' ? [view.line, ...view.sourceLines].filter(Boolean).join(' · ') : null} ask={ask ?? undefined} askPanel={askPanel} />;
  const found = kinds.findIndex((k) => k.id === sel);
  const index = found < 0 ? 0 : found;
  const cur = kinds[index];
  const others = kinds.filter((_, i) => i !== index);
  const go = (dir: 1 | -1) => setSel(kinds[stepKind(index, kinds.length, dir)].id);
  let pane: ReactNode = null;
  if (cur.id === 'invite' && details?.invite) pane = <InvitePane text={details.invite} />;
  else if (cur.id === 'people' && details) pane = <PeoplePane d={details} />;
  else if (cur.id === 'checklist') pane = <ChecklistPane items={checklist.items} ticked={ticked} onTick={(i) => toggle(meetingId, i)} />;
  const many = kinds.length > 1;
  return (
    <section className="panel meet-island" aria-label="Meeting notes">
      <div className="meet-isl-hd">
        <span className="meet-isl-ico">
          <KindIcon kind={cur.icon} size={22} />
        </span>
        <span className="k meet-k">{cur.title}</span>
        {cur.count !== undefined && <span className="meet-cnt">{cur.count}</span>}
        {view.mode === 'empty' && <span className="meet-brief-top meet-xs meet-dimline ellipsis">{[view.line, ...view.sourceLines].filter(Boolean).join(' · ')}</span>}
        <span className="meet-src" {...tip('Where these words come from')}>
          {cur.source}
        </span>
      </div>
      <div className={askPanel ? 'meet-isl-body meet-brief-body' : 'meet-isl-body'} data-many={many && !askPanel ? 'true' : undefined}>
        {askPanel}
        {!askPanel && <div className="meet-isl-main">{pane}</div>}
        {many && !askPanel && (
          <div className="meet-isl-index">
            <span className="k meet-k sm">Also on file</span>
            {others.map((k) => (
              <button key={k.id} type="button" className="meet-isl-row" onClick={() => setSel(k.id)} {...tip(`${k.title}: ${k.preview}\nClick to show it large`)}>
                <span className="meet-isl-rowhd">
                  <KindIcon kind={k.icon} size={20} />
                  <span className="meet-isl-rowname">{indexName(k)}</span>
                  {k.count !== undefined && <span className="meet-cnt">{k.count}</span>}
                </span>
                <span className="meet-xxs meet-isl-prev ellipsis">{k.preview}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="meet-isl-foot">
        {view.mode === 'empty' && !view.stale ? ask ?? <span className="meet-isl-gap" aria-hidden="true" /> : view.line || view.stale ? <>{note}{ask}</> : <span className="meet-isl-gap" aria-hidden="true" />}
        {many && (
          <>
            <button type="button" className="meet-arrow" aria-label="Previous" onClick={() => go(-1)} {...tip('Show the previous kind')}>
              <IconChevronLeft size={20} aria-hidden="true" />
            </button>
            <span className="meet-dots" role="tablist" aria-label="Kinds">
              {kinds.map((k, i) => (
                <button key={k.id} type="button" role="tab" aria-selected={i === index} aria-label={k.title} className="meet-dot" data-on={i === index ? 'true' : undefined} onClick={() => setSel(k.id)} {...tip(k.title)}>
                  <i />
                </button>
              ))}
            </span>
            <button type="button" className="meet-arrow" aria-label="Next" onClick={() => go(1)} {...tip('Show the next kind')}>
              <IconChevronRight size={20} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </section>
  );
}
