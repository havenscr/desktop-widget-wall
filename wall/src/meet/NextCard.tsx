import { IconChevronRight, IconVideo } from '@tabler/icons-react';
import { useEffect, useRef } from 'react';
import { PanelSwitch } from '../ask/AskChat';
import { tip } from '../ui/HoverTip';
import { useToolsStore } from '../tools/store';
import { leaveIsFor, leaveWords, nextHeading, relationLine } from './heroModel';
import { countWords, type TodayRow } from './todayModel';
import { clockText, joinIsUrgent, laterEmpty, occurrenceId, timeRange, type Meeting, type MeetAccount } from './model';
import type { LeaveSignal } from '../signals/model';

/** The words on the row of the meeting that follows the wall's own choice: its relation to that meeting, and the leave time or Join. */
interface RowExtras {
  id: string;
  meeting: Meeting;
  note: string | null;
  leave: ReturnType<typeof leaveWords> | null;
  join: boolean;
}

function extrasOf(after: Meeting | undefined, hero: Meeting | undefined, inCall: boolean, leave: LeaveSignal | null): RowExtras | null {
  if (!after) return null;
  const note = relationLine(nextHeading(hero, after, inCall).relation);
  const leaveHere = leaveIsFor(leave, after) && leave ? leaveWords(leave.leaveAt, hero, inCall) : null;
  return { id: occurrenceId(after), meeting: after, note, leave: leaveHere, join: !leaveHere && after.canJoin };
}

function Row({ row, extras, labels, now, onPick, onJoin }: { row: TodayRow; extras: RowExtras | null; labels: Map<string, string>; now: number; onPick?: (id: string) => void; onJoin: (key: string) => void }) {
  const m = row.meeting;
  const start = Date.parse(m.start);
  const sub = extras?.leave ? { text: extras.leave.text, tone: extras.leave.amber ? 'amber' : 'cyan' } : extras?.note ? { text: extras.note, tone: 'amber' } : null;
  const hover = `${m.title}\n${timeRange(m)} · ${labels.get(m.accountId) ?? ''}${onPick && !row.onScreen ? '\nClick to show it on the left' : ''}`;
  const body = (
    <>
      <span className="meet-trow-t">{clockText(start)}</span>
      <span className="meet-trow-n">
        <span className="ellipsis">{m.title}</span>
        {sub && <span className={`meet-trow-sub meet-next-note ${sub.tone}`}>{sub.text}</span>}
      </span>
      {row.onScreen ? <span className="meet-trow-tag">On screen</span> : onPick ? <IconChevronRight className="meet-trow-go" size={22} stroke={1.8} aria-hidden="true" /> : null}
    </>
  );
  return (
    <div className="meet-trow" data-on={row.onScreen ? 'true' : undefined} data-past={row.past ? 'true' : undefined} data-pick={onPick ? 'true' : undefined}>
      {onPick ? (
        <button type="button" className="meet-trow-main" aria-label={`Show ${m.title}`} aria-pressed={row.onScreen} onClick={() => onPick(row.id)} {...tip(hover)}>
          {body}
        </button>
      ) : (
        <div className="meet-trow-main" {...tip(hover)}>
          {body}
        </div>
      )}
      {extras?.join && (
        <button type="button" className={joinIsUrgent(m, now) ? 'meet-btn cy meet-trow-join' : 'meet-btn meet-trow-join'} aria-label={`Join: ${m.title}`} onClick={() => onJoin(m.key)} {...tip('Join this meeting')}>
          <IconVideo size={22} stroke={1.8} aria-hidden="true" />
          Join
        </button>
      )}
    </div>
  );
}

/** A card heading: the plain label and count, or (when the chat is offered) the `Today · N | Ask` switch. */
function Head({ label, count, onAsk }: { label: string; count?: number; onAsk?: () => void }) {
  if (onAsk) {
    return (
      <div className="row sb meet-next-hd ask-hd">
        <PanelSwitch view="today" today={count !== undefined ? `${label} · ${count}` : label} onToday={() => {}} onAsk={onAsk} />
      </div>
    );
  }
  return (
    <div className="row sb meet-next-hd">
      <span className="k meet-k">{label}</span>
      {count !== undefined && <span className="meet-xxs">{countWords(count)}</span>}
    </div>
  );
}

/** Today's meetings, earlier ones included. The one in the hero is tagged; a click on another shows it in the hero. */
function Today({ total, rows, extras, labels, now, onPick, onJoin, accounts, lastOk, onAsk }: { total?: number; rows: TodayRow[]; extras: RowExtras | null; labels: Map<string, string>; now: number; onPick?: (id: string) => void; onJoin: (key: string) => void; accounts: readonly MeetAccount[]; lastOk: number | null; onAsk?: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  const shown = rows.find((r) => r.onScreen)?.id ?? null;
  // The row in the hero stays in view when the list scrolls (a long day, or a pick from elsewhere).
  useEffect(() => {
    const el = list.current?.querySelector('[data-on="true"]') as (HTMLElement & { scrollIntoView?: (o?: object) => void }) | null;
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [shown]);
  return (
    <>
      <Head label="Today" count={total ?? rows.length} onAsk={onAsk} />
      <div className="meet-trows" ref={list}>
        {rows.map((r) => (
          <Row key={r.id} row={r} extras={extras && extras.id === r.id ? extras : null} labels={labels} now={now} onPick={onPick} onJoin={onJoin} />
        ))}
      </div>
      {/* Nothing after the meeting the wall picked: the card still says why (an account not read, or plainly nothing else). */}
      <EndNote accounts={accounts} lastOk={lastOk} none={!(extras && rows.some((r) => r.id === extras.id))} />
    </>
  );
}

/** Under the rows when no meeting follows: the headline and a note per account that was not read. */
function EndNote({ accounts, lastOk, none }: { accounts: readonly MeetAccount[]; lastOk: number | null; none: boolean }) {
  const empty = laterEmpty(accounts, lastOk);
  if (!none && empty.notes.length === 0) return null;
  return (
    <div className="meet-trow-end">
      {(none || !accounts.some((a) => a.state === 'ok')) && <div className="meet-xs">{empty.headline === 'Nothing else' ? 'Nothing else today' : empty.headline}</div>}
      {empty.notes.map((n) => (
        <div key={n} className="meet-xs meet-dimline">
          {n}
        </div>
      ))}
    </div>
  );
}

/** Nothing after the hero (or nothing to say yet): the card keeps its place and says why. */
function Nothing({ accounts, lastOk, heading, onAsk }: { accounts: readonly MeetAccount[]; lastOk: number | null; heading: string; onAsk?: () => void }) {
  const empty = laterEmpty(accounts, lastOk);
  const headline = empty.headline === 'Nothing else' ? 'Nothing else today' : empty.headline;
  return (
    <>
      <Head label={heading} onAsk={onAsk} />
      <div className="meet-next-none">
        <div className="meet-next-nothing">{headline}</div>
        {empty.notes.map((n) => (
          <div key={n} className="meet-xs meet-dimline">
            {n}
          </div>
        ))}
      </div>
    </>
  );
}

/** A card that only says why there is nothing to list, with Open Tools when no calendar can be read. */
function Note({ text, link, onAsk }: { text: string; link?: boolean; onAsk?: () => void }) {
  const open = useToolsStore((s) => s.openDrawer);
  return (
    <>
      <Head label="Next" onAsk={onAsk} />
      <div className="meet-next-none">
        <div className="meet-next-nothing">
          {text}
          {link && (
            <>
              {' '}
              <button type="button" className="meet-trouble-link" onClick={() => open('accounts')}>
                Open Tools
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** The Today list's one line while On Air is live or unknown. */
export const ON_AIR_HIDDEN = 'Hidden while On Air is live';

export type NextCardProps =
  | {
      kind: 'after';
      /** Today's rows, in start order. */
      rows: TodayRow[];
      /** The heading's count when the rows are fewer than today's meetings (On Air is live). */
      total?: number;
      /** On Air is live or its state is unknown: no titles are drawn, only the heading and a line saying so. */
      hidden?: boolean;
      /** The wall's own hero and the meeting after it: the amber relation line, the leave time and Join belong to that row. */
      hero: Meeting | undefined;
      after: Meeting | undefined;
      labels: Map<string, string>;
      now: number;
      inCall: boolean;
      leave: LeaveSignal | null;
      onJoin: (key: string) => void;
      /** Shows a row's meeting in the hero; absent when the wall is not free to (a call, or an older meeting shown as last known). */
      onPick?: (id: string) => void;
      accounts: readonly MeetAccount[];
      lastOk: number | null;
    }
  | { kind: 'nothing'; accounts: readonly MeetAccount[]; lastOk: number | null; heading?: string }
  | { kind: 'note'; text: string; link?: boolean };

/**
 * The upper right card: today's meetings, the one in the hero tagged. It keeps its place in every state. `onAsk`, when given,
 * puts the `Today | Ask` switch in its heading (never while On Air hides the list).
 */
export function NextCard(p: NextCardProps & { onAsk?: () => void }) {
  return (
    <section className="panel meet-later" aria-label="Today's meetings">
      {p.kind === 'note' ? (
        <Note text={p.text} link={p.link} onAsk={p.onAsk} />
      ) : p.kind === 'nothing' ? (
        <Nothing accounts={p.accounts} lastOk={p.lastOk} heading={p.heading ?? 'Today'} onAsk={p.onAsk} />
      ) : p.hidden ? (
        <>
          <div className="row sb meet-next-hd">
            <span className="k meet-k">Today</span>
            <span className="meet-xxs">{countWords(p.total ?? 0)}</span>
          </div>
          <div className="meet-next-none">
            <div className="meet-next-nothing">{ON_AIR_HIDDEN}</div>
          </div>
        </>
      ) : p.rows.length === 0 ? (
        <Nothing accounts={p.accounts} lastOk={p.lastOk} heading="Today" onAsk={p.onAsk} />
      ) : (
        <Today total={p.total} rows={p.rows} extras={extrasOf(p.after, p.hero, p.inCall, p.leave)} labels={p.labels} now={p.now} onPick={p.onPick} onJoin={p.onJoin} accounts={p.accounts} lastOk={p.lastOk} onAsk={p.onAsk} />
      )}
    </section>
  );
}
