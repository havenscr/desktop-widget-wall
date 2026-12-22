import { IconAddressBook, IconAlertCircle, IconChevronRight, IconBrandTeams, IconCalendar, IconCheck, IconChevronLeft, IconCircle, IconCircleMinus, IconClock, IconFile, IconFileText, IconFolder, IconMail, IconMessage, IconQuestionMark, IconUsers, IconX } from '@tabler/icons-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { openBriefItem, personAction, type BriefItem, type BriefOut, type PersonAction } from '../bridge/meetBrief';
import { useOnAirLive } from '../onair/useOnAirLiveReport';
import { tip } from '../ui/HoverTip';
import { BriefConnect } from './BriefKey';
import { NOT_CHECKED, OFF_LINE, ON_AIR_LINE, REFRESH_LINE, briefView, itemById, type BriefViewModel } from './briefModel';
import { initials, invitedCount } from './heroModel';
import {
  NOTHING_ON_FILE,
  NO_AGENDA,
  NO_AGENDA_NEXT,
  NO_HISTORY,
  PEOPLE_MAX,
  hasDetails,
  invitedLine,
  inviteSize,
  layoutOf,
  markOf,
  replyTally,
  sectionsOf,
  upNextWhen,
  type LastTime,
  type Layout,
  type MiniRow,
  type Sections,
} from './islandModel';
import { occurrenceId, occurrenceKey, timeRange, type Meeting, type MeetingDetails, type Person, type Reply } from './model';
import { ADDRESS_LINES, usePersonAddress } from './personDetailsModel';
import { useIslandTasks } from './IslandTasks';
import { useBrief } from './useBrief';
import { BriefBuilding, BriefV2 } from './BriefV2';
import { isV2, upNextLines, type ThreadRow } from './briefV2Model';
import { useOverlapStore } from './overlapStore';
import { ThreadReader } from './ThreadReader';
import { useAskStore } from '../ask/store';
import { useConnected } from '../settings/connections';

const REPLY_WORDS: Record<Reply, string> = { yes: 'Said yes', maybe: 'Maybe', no: 'Declined', none: 'No reply yet', organizer: 'Organizer' };
const MINI_ICONS = { mail: IconMail, chat: IconMessage, file: IconFile, folder: IconFolder } as const;
const MARK_ICONS = { y: IconCheck, n: IconX, q: IconQuestionMark } as const;

/** The brief's quiet line (and Retry or Connect) in the card's foot; nothing when the brief has nothing to say there. */
export function BriefNote({ view, retry }: { view: BriefViewModel; retry: () => void }) {
  const line = view.stale ? REFRESH_LINE : view.mode === 'empty' ? null : view.line;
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

function Foot({ view, retry }: { view: BriefViewModel; retry: () => void }) {
  const note = <BriefNote view={view} retry={retry} />;
  const shows = view.stale || (view.mode !== 'empty' && !!view.line);
  if (!shows) return null;
  return <div className="meet-isl-foot">{note}</div>;
}

const NO_ADDRESS_TIP = 'The invite gave no address';
const FAILS: Record<'copy' | 'email' | 'teams', string> = { copy: 'Could not copy', email: 'Could not open email', teams: 'Could not open Teams' };

/** The name's tip text, redrawn whenever the row's lookup state changes while the tip is open. */
function NameTip({ subscribe, read }: { subscribe: (f: () => void) => () => void; read: () => string }) {
  return <>{useSyncExternalStore(subscribe, read)}</>;
}

/** One person: initials with the reply mark, the name (hover for the address, click to copy it), and Email and Teams keys on hover. */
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
  const mark = markOf(p.reply);
  const Mark = MARK_ICONS[mark];
  return (
    <div className="meet-isl-person" data-reply={p.reply} {...tip(`${p.name}: ${REPLY_WORDS[p.reply].toLowerCase()}`)}>
      <span className="meet-sec-av" aria-hidden="true">
        {initials(p.name)}
        <span className="meet-sec-mark" data-mark={mark}>
          <Mark size={10} stroke={3} />
        </span>
      </span>
      {name}
      {note && (
        <span className="meet-isl-reply" role="status">
          {note}
        </span>
      )}
      <span className="meet-isl-acts">
        {keys.map(({ action, Icon, cls, label }) => (
          <button key={action} type="button" className={`meet-isl-ib ${cls}`} aria-label={label} aria-disabled={p.key ? undefined : true} data-off={p.key ? undefined : 'true'} onClick={() => void run(action)} {...tip(p.key ? label : `${label}: ${NO_ADDRESS_TIP}`)}>
            <Icon size={20} stroke={1.8} aria-hidden="true" />
          </button>
        ))}
      </span>
    </div>
  );
}

function People({ people, more, max, cols }: { people: readonly Person[]; more: number; max: number; cols: number }) {
  const named = people.slice(0, max);
  const hidden = people.length - named.length + more;
  return (
    <>
      <div className="meet-sec-ppl" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {named.map((p, i) => (
          <PersonRow key={`${p.name}-${i}`} p={p} />
        ))}
      </div>
      {hidden > 0 && <div className="meet-sec-none">+{hidden} more invited</div>}
    </>
  );
}

/** One section: its small cyan heading (with an optional right side) and its body. */
function Sec({ icon: I, title, when, children }: { icon: typeof IconMail; title: string; when?: string; children: ReactNode }) {
  return (
    <div className="meet-sec">
      <div className="meet-sec-hd" role="heading" aria-level={3}>
        <I size={16} stroke={2} aria-hidden="true" />
        {title}
        {when && <span className="meet-sec-when">{when}</span>}
      </div>
      {children}
    </div>
  );
}

function Warn({ line, retry }: { line: string; retry: () => void }) {
  return (
    <div className="meet-sec-warn" role="status">
      <IconAlertCircle size={18} stroke={2} aria-hidden="true" />
      <span className="meet-sec-warn-t">{line}</span>
      <button type="button" className="meet-btn meet-sec-retry" onClick={retry} {...tip('Read the brief again now')}>
        Retry
      </button>
    </div>
  );
}

function None({ text, big }: { text: string; big?: boolean }) {
  return (
    <div className="meet-sec-none" data-big={big ? 'true' : undefined}>
      <IconCircle size={big ? 18 : 16} stroke={1.8} aria-hidden="true" />
      {text}
    </div>
  );
}

/** Last time opens its note when the card can show it; Up next only shows it. */
function LastWrap({ open, children }: { open?: () => void; children: ReactNode }) {
  if (!open) return <div className="meet-sec-last">{children}</div>;
  return (
    <button type="button" className="meet-sec-last" onClick={open} {...tip('Show the whole note')}>
      {children}
    </button>
  );
}

function LastSec({ last, onOpen, failed, retry }: { last: LastTime | null; onOpen?: (id: string) => void; failed?: string; retry: () => void }) {
  return (
    <Sec icon={IconFileText} title="Last time" when={last?.when}>
      {last && (
        <LastWrap open={onOpen ? () => onOpen(last.id) : undefined}>
          <span className="meet-sec-bul">
            {last.bullets.map((b, i) => (
              <span key={`${b}-${i}`}>{b}</span>
            ))}
          </span>
          {last.actions.map((a, i) => (
            <span key={`${a.text}-${i}`} className="meet-sec-act" data-done={a.done ? 'true' : undefined}>
              {a.done ? <IconCheck size={16} stroke={2.2} aria-hidden="true" /> : <IconClock size={16} stroke={2} aria-hidden="true" />}
              <span className="ellipsis">{a.text}</span>
            </span>
          ))}
        </LastWrap>
      )}
      {failed && <Warn line={failed} retry={retry} />}
    </Sec>
  );
}

function Minis({ rows, onOpen }: { rows: readonly MiniRow[]; onOpen?: (id: string) => void }) {
  return (
    <>
      {rows.map((r) => {
        const I = MINI_ICONS[r.icon];
        const inner = (
          <>
            <I size={18} stroke={1.8} aria-hidden="true" />
            <span className="meet-sec-mt ellipsis">{r.title}</span>
            <span className="meet-sec-mw">{r.when}</span>
            <span className="meet-sec-ms ellipsis">{r.sub}</span>
          </>
        );
        // Up next only shows a row: its item belongs to another meeting's brief, which the card cannot open.
        if (!onOpen) return <div key={r.id} className="meet-sec-mini" data-static="true">{inner}</div>;
        return (
          <button key={r.id} type="button" className="meet-sec-mini" onClick={() => onOpen(r.id)} {...tip(`${r.title}\nClick to show it`)}>
            {inner}
          </button>
        );
      })}
    </>
  );
}

function Agenda({ text, size }: { text: string; size: 'l' | 'm' | 's' }) {
  return (
    <Sec icon={IconCalendar} title="Agenda" when="from the invite">
      <div className="meet-sec-agenda" data-size={size} {...tip(text)}>
        {text}
      </div>
    </Sec>
  );
}

/** The sections body: two columns, one column, people filling the card, or a quiet line. */
function Body({ s, layout, peopleTitle, missing, onOpen, retry, nested }: { s: Sections; layout: Layout; peopleTitle: string; missing: string | null; onOpen?: (id: string) => void; retry: () => void; nested?: boolean }) {
  const agenda = s.agenda ? <Agenda text={s.agenda} size={layout === 'one' ? inviteSize(s.agenda) : 's'} /> : null;
  const last = s.last || s.failed.last ? <LastSec last={s.last} onOpen={onOpen} failed={s.failed.last} retry={retry} /> : null;
  const threads =
    s.threads.length > 0 || s.failed.threads ? (
      <Sec icon={IconMail} title="Open threads">
        <Minis rows={s.threads} onOpen={onOpen} />
        {s.failed.threads && <Warn line={s.failed.threads} retry={retry} />}
      </Sec>
    ) : null;
  const files =
    s.files.length > 0 || s.failed.files ? (
      <Sec icon={IconFile} title="Files">
        <Minis rows={s.files} onOpen={onOpen} />
        {s.failed.files && <Warn line={s.failed.files} retry={retry} />}
      </Sec>
    ) : null;
  const max = nested ? PEOPLE_MAX.upnext : layout === 'people' ? PEOPLE_MAX.people : layout === 'two' ? PEOPLE_MAX.two : PEOPLE_MAX.one;
  const cols = layout === 'two' ? 2 : Math.min(3, Math.max(1, s.people.length));
  const people =
    s.people.length > 0 ? (
      <Sec icon={IconUsers} title={peopleTitle}>
        <People people={s.people} more={s.peopleMore} max={max} cols={cols} />
      </Sec>
    ) : null;
  const quiet = missing ? <None text={missing} /> : null;
  if (layout === 'two') {
    return (
      <div className={nested ? 'meet-sec-cols' : 'meet-isl-body meet-sec-cols'} data-cols="2">
        <div className="meet-sec-col">
          {agenda}
          {last}
        </div>
        <div className="meet-sec-col">
          {threads}
          {files}
          {people}
        </div>
      </div>
    );
  }
  return (
    <div className={nested ? 'meet-sec-cols' : 'meet-isl-body meet-sec-cols'} data-cols="1">
      <div className="meet-sec-col">
        {agenda}
        {last}
        {threads}
        {files}
        {people}
        {quiet}
      </div>
    </div>
  );
}

function Detail({ out, id, onBack }: { out: BriefOut; id: string; onBack: () => void }) {
  const item = itemById(out, id);
  const [fail, setFail] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onBack();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onBack]);
  if (!item) return null;
  const open = () => {
    if (!item.openKey) return;
    setFail(false);
    openBriefItem(item.openKey).catch(() => setFail(true));
  };
  const when = item.when ? new Date(item.when).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
  return (
    <div className="meet-isl-body meet-brief-detail">
      <div className="meet-brief-dhd">
        <button type="button" className="meet-btn" onClick={onBack} {...tip('Back to the brief (Escape)')}>
          <IconChevronLeft size={20} aria-hidden="true" />
          Back
        </button>
        {item.openKey && (
          <button type="button" className="meet-btn cy" onClick={open} {...tip('Open it in its own app')}>
            Open
          </button>
        )}
        {fail && <span className="meet-notice meet-xs">Could not open it</span>}
      </div>
      <div className="meet-brief-dtitle">{item.title}</div>
      <div className="meet-xs meet-brief-dmeta ellipsis">{[when, item.who].filter((s): s is string => !!s).join(' · ')}</div>
      {item.unverifiedSender && <span className="meet-brief-tag">{NOT_CHECKED}</span>}
      {item.preview && <div className="meet-brief-preview">{item.preview}</div>}
      {item.actions.length > 0 && (
        <ul className="meet-brief-acts">
          {item.actions.map((a, i) => (
            <li key={`${a}-${i}`}>{a}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The header's strip: the CRM person, company and deal; or the group label (or meeting title) with who is invited. */
function stripParts(view: BriefViewModel, out: BriefOut | null, s: Sections, layout: Layout, meeting: Meeting | undefined): [string, string[]] {
  const { who, company, deal, label } = view.strip;
  if (who || company) {
    const first = out?.state === 'ready' && out.items.length === 0 ? 'first meeting' : null;
    return [(who ?? company) as string, [who ? company : null, deal, first].filter((x): x is string => !!x)];
  }
  const head = label ?? (meeting ? meeting.title.split(',')[0].trim() : null) ?? 'Meeting brief';
  const n = s.people.length + s.peopleMore;
  const rest = n > 0 ? [`${n} invited`, ...(layout === 'people' ? [replyTally(s.people)] : [])] : [];
  return [head, rest.filter(Boolean)];
}

function Header({ icon: I, title, children }: { icon: typeof IconMail; title: string; children: ReactNode }) {
  return (
    <div className="meet-isl-hd">
      <span className="meet-isl-ico">
        <I size={22} stroke={1.8} aria-hidden="true" />
      </span>
      <span className="k meet-k meet-isl-k ellipsis">{title}</span>
      {children}
    </div>
  );
}

/** The time, where and who line under a meeting's title. */
function Meta({ items }: { items: [typeof IconMail, string][] }) {
  return (
    <div className="meet-up-meta">
      {items.map(([I, t]) => (
        <span key={t}>
          <I size={20} stroke={1.8} aria-hidden="true" />
          {t}
        </span>
      ))}
    </div>
  );
}

const quietIcon = (title: string) => (/blocked|busy|hold|focus/i.test(title) ? IconCircleMinus : IconCalendar);

/** The selected meeting has nothing on file: Up next shows the next meeting that does, or the quiet card when none does. */
function UpNext({ meeting, label, next, now, view, retry, onPick }: { meeting: Meeting; label: string | null; next: Meeting | undefined; now: number; view: BriefViewModel; retry: () => void; onPick?: (id: string) => void }) {
  const onAir = useOnAirLive();
  const noHelper = !useConnected('brief');
  const nb = useBrief(next?.key ?? null, next ? occurrenceKey(next) : null);
  if (!next) {
    return (
      <section className="panel meet-island" aria-label="Meeting notes">
        <div className="meet-isl-body meet-quiet">
          <div className="meet-up-title" data-big="true">
            {meeting.title}
          </div>
          <Meta items={[[IconClock, timeRange(meeting)], [IconUsers, invitedLine(meeting.details)], ...(label ? [[IconCalendar, label] as [typeof IconMail, string]] : [])]} />
          <None text={NOTHING_ON_FILE} big />
        </div>
        <Foot view={view} retry={retry} />
      </section>
    );
  }
  const ns = sectionsOf(nb.out, next.details, now, onAir, true);
  const nl = layoutOf(ns);
  const nview = briefView(nb.out, nb.err, now, { gaveUp: nb.gaveUp, onAir, noBrief: noHelper });
  const lines = onAir ? [] : upNextLines(nb.out);
  // The current meeting's Connect prompt wins while the brief is not connected; otherwise the next meeting's own state shows.
  const connect = view.mode === 'off' && view.line === OFF_LINE;
  return (
    <section className="panel meet-island" aria-label="Meeting notes">
      <Header icon={quietIcon(meeting.title)} title={meeting.title}>
        <span className="meet-isl-quiet ellipsis">{`${timeRange(meeting)} · nothing on file`}</span>
      </Header>
      <div className="meet-isl-body meet-upnext">
        <Sec icon={IconClock} title={lines.length > 0 ? 'Up next with something on file' : 'Up next'} when={lines.length > 0 ? upNextWhen(Date.parse(next.start), now) : undefined}>
          <div className="meet-up-title">{next.title}</div>
          {lines.length === 0 && <Meta items={[[IconClock, upNextWhen(Date.parse(next.start), now)], ...(invitedCount(next.details) > 0 ? [[IconUsers, invitedLine(next.details)] as [typeof IconMail, string]] : [])]} />}
        </Sec>
        {lines.length > 0 ? (
          <div className="mb-bul">
            {lines.map((l) => (
              <div key={l} className="mb-bul-i">
                {l}
              </div>
            ))}
          </div>
        ) : (
          <Body s={ns} layout={nl} peopleTitle={ns.known ? 'Coming' : 'New to you'} missing={nl === 'people' ? NO_AGENDA_NEXT : null} retry={nb.retry} nested />
        )}
        {onPick && (
          <div className="mb-up-go">
            <button type="button" className="meet-btn cy" onClick={() => onPick(occurrenceId(next))} {...tip('Show this meeting and its brief')}>
              <IconChevronRight size={18} aria-hidden="true" />
              Open its brief
            </button>
          </div>
        )}
      </div>
      {connect ? <Foot view={view} retry={retry} /> : <Foot view={nview} retry={nb.retry} />}
    </section>
  );
}

/**
 * The Meet notes card: the brief as sections (Agenda and Last time at the left; Open threads, Files and who is coming at the
 * right), a section with nothing is not drawn. A row opens its detail over the card; Back or Escape returns. While On Air is
 * live nothing from the brief is drawn. When the meeting has nothing on file, Up next names the next one that does.
 */
/** The item an open reader shows: found by thread id (by id and title for a row with no thread id), on the meeting it was opened on. */
function readerItem(out: BriefOut, r: { at: string | null; thread: string | null; id: string; title: string } | null, at: string | null): BriefItem | null {
  if (!r || r.at !== at) return null;
  if (r.thread) return out.items.find((i) => i.thread === r.thread) ?? null;
  const i = itemById(out, r.id);
  return i && i.title === r.title ? i : null;
}

/** The question Ask about this thread puts in the Ask field. Fixed words only: no subject or sender text. */
export const THREAD_QUESTION = 'What is the latest in this thread, and what do I need to do about it?';

export function Island({ details, briefKey = null, meeting, label = null, upNext, onPick, idle, clearDay }: { idle?: ReactNode; clearDay?: boolean; details: MeetingDetails | null | undefined; briefKey?: string | null; meeting?: Meeting; label?: string | null; upNext?: Meeting; onPick?: (id: string) => void }) {
  // "The same meeting" is its occurrence (account, start, end and a title hash). `briefKey` is the action key the native side renews on every
  // read: it goes to native calls only, so a renewed key never closes the reader or empties the brief.
  const at = meeting && briefKey ? occurrenceKey(meeting) : briefKey;
  const brief = useBrief(briefKey, at);
  const onAir = useOnAirLive();
  const noHelper = !useConnected('brief');
  const now = Date.now();
  const view = briefView(brief.out, brief.err, now, { gaveUp: brief.gaveUp, onAir, noBrief: noHelper });
  const [detail, setDetail] = useState<string | null>(null);
  // The reader is keyed by the stable thread id and the meeting it was opened on, never by the item's position: a re-read that
  // reorders the items, or a switch to another meeting, must never show (or open in Outlook) a different thread.
  const [reader, setReader] = useState<{ at: string | null; thread: string | null; id: string; title: string; wide: boolean } | null>(null);
  useEffect(() => setReader(null), [at]);
  useEffect(() => {
    if (onAir) {
      setDetail(null);
      setReader(null);
    }
  }, [onAir]);
  // The hero's overlap flag reads what this card's brief says (one read, no storage).
  const setOverlap = useOverlapStore((x) => x.set);
  const overlap = !onAir && brief.out?.state === 'ready' ? (brief.out.overlap ?? null) : null;
  useEffect(() => {
    setOverlap(at, overlap ?? []);
  }, [at, overlap, setOverlap]);
  const setDraft = useAskStore((x) => x.setDraft);
  const readerGone = !!reader && isV2(brief.out) && !readerItem(brief.out, reader, at);
  useEffect(() => {
    if (readerGone) setReader(null);
  }, [readerGone]);
  const setAskView = useAskStore((x) => x.setMeetView);
  // Editor A, the owed item's Add, the wrap-up after a call and Catch up take the card's place; the Tasks button swaps the brief's right column.
  const readerOpen = !!reader && isV2(brief.out) && !!readerItem(brief.out, reader, at);
  const tasks = useIslandTasks({ briefKey, meeting, upNext, out: isV2(brief.out) ? brief.out : null, onAir, readerOpen, clearDay });
  // A task card (the owed item's editor or Add, the wrap-up, Catch up) shows whatever state the brief is in: no meeting
  // picked, a brief still building, or none on file. An editor or an owed item's Add also stays while On Air is live.
  if (tasks.card && (!onAir || tasks.cardKind === 'owed' || tasks.cardKind === 'ask')) {
    return (
      <section className="panel meet-island mb-card" aria-label="Meeting notes">
        {tasks.card}
      </section>
    );
  }
  // With no meeting, a quiet day draws its own card here (or none); the task cards above still come first.
  if (!meeting && idle !== undefined) return idle;
  if (meeting && !onAir && brief.out?.state === 'building' && !brief.gaveUp && !brief.err) {
    return (
      <section className="panel meet-island mb-card" aria-label="Meeting notes">
        <BriefBuilding out={brief.out} title={meeting.title} />
      </section>
    );
  }
  if (meeting && briefKey && !onAir && isV2(brief.out)) {
    const out = brief.out;
    const item = readerItem(out, reader, at);
    return (
      <section className={`panel meet-island mb-card${reader?.wide && item ? ' wide' : ''}`} aria-label="Meeting notes">
        {reader && item ? (
          <ThreadReader
            key={reader.thread ?? reader.id}
            briefKey={briefKey}
            item={item}
            thread={reader.thread}
            wide={reader.wide}
            onWide={() => setReader({ ...reader, wide: !reader.wide })}
            onBack={() => setReader(null)}
            onAsk={() => {
              // The subject is sender text: it never goes into the owner's question. The fixed question is put in the field
              // (the Ask body has no thread field), and the owner sends it.
              setAskView('ask');
              setDraft(THREAD_QUESTION);
            }}
          />
        ) : (
          <BriefV2 out={out} meeting={meeting} people={details?.people ?? []} onOpen={(row: ThreadRow) => setReader({ at, thread: row.thread, id: row.id, title: row.title, wide: false })} tasks={tasks.slot} />
        )}
        {view.stale && <Foot view={view} retry={brief.retry} />}
      </section>
    );
  }
  const s = sectionsOf(brief.out, details, now, onAir);
  const layout = layoutOf(s);
  const briefQuiet = view.mode === 'empty' || view.mode === 'off';
  const bare = !!meeting && !hasDetails(details) && layout === 'none';
  // Until the first read answers, the card keeps its header with an empty body: Up next is decided on an answer, never on the empty start.
  if (bare && brief.loading && !onAir) {
    return (
      <section className="panel meet-island" aria-label="Meeting notes">
        <Header icon={IconUsers} title="Brief">
          <span className="meet-brief-strip ellipsis">{meeting.title}</span>
        </Header>
        <div className="meet-isl-body" />
      </section>
    );
  }
  // While On Air is live nothing about another meeting is drawn: the card stays this meeting's own, with the on air line.
  if (bare && briefQuiet && !onAir && !view.stale) {
    return <UpNext meeting={meeting} label={label} next={upNext} now={now} view={view} retry={brief.retry} onPick={onPick} />;
  }
  const shown = detail !== null && !onAir && itemById(brief.out, detail) ? detail : null;
  const [head, rest] = onAir ? [ON_AIR_LINE, []] : stripParts(view, brief.out, s, layout, meeting);
  const client = !onAir && !!(view.strip.who || view.strip.company);
  const noBrief = !s.last && s.threads.length === 0 && s.files.length === 0;
  const missing = layout === 'two' || onAir ? null : [!s.agenda && layout === 'people' ? NO_AGENDA : null, noBrief && view.mode === 'empty' ? NO_HISTORY : null].filter(Boolean).join(' ') || (layout === 'none' ? NOTHING_ON_FILE : null);
  const peopleTitle = layout === 'people' ? 'Who is coming' : s.known ? 'Coming' : 'New to you';
  return (
    <section className="panel meet-island" aria-label="Meeting notes">
      <Header icon={client ? IconAddressBook : IconUsers} title="Brief">
        <span className="meet-brief-strip ellipsis">
          {head}
          {rest.length > 0 && <span className="meet-brief-dim">{` · ${rest.join(' · ')}`}</span>}
        </span>
      </Header>
      {shown && brief.out ? <Detail out={brief.out} id={shown} onBack={() => setDetail(null)} /> : <Body s={s} layout={layout} peopleTitle={peopleTitle} missing={missing} onOpen={setDetail} retry={brief.retry} />}
      <Foot view={view} retry={brief.retry} />
    </section>
  );
}
