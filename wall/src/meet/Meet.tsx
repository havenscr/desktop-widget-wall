import { useEffect, useState } from 'react';
import { formatClock } from '../clock/format';
import { useDayFeed } from '../ribbon/useDayEvents';
import { usePlaceStore } from '../state/places';
import { useSignalStore } from '../signals/store';
import { troubleLine } from '../tools/trouble';
import { tip } from '../ui/HoverTip';
import { useOnAirLive } from '../onair/useOnAirLiveReport';
import { useVisible } from '../ui/useVisible';
import { BriefSetup } from './BriefKey';
import { Hero } from './Hero';
import { AskChat, PanelSwitch } from '../ask/AskChat';
import { useShallow } from 'zustand/react/shallow';
import { FollowUps } from './FollowUps';
import { selectPending, useFollowups } from './followupsStore';
import { useKnownSets } from './useKnownSets';
import { useAskStore, type MeetView } from '../ask/store';
import { useConnected } from '../settings/connections';
import { Island } from './Island';
import { pickUpNext } from './islandModel';
import { NextCard, type NextCardProps } from './NextCard';
import { pickCallMeeting, refreshCallMeeting } from './callMeeting';
import {
  allRead,
  calendarNotAvailable,
  clockText,
  nextMeeting,
  occurrenceId,
  timeRange,
  visibleMeetings,
  type Meeting,
} from './model';
import { HeroChip, TroubleLine } from './parts';
import { useMeetStore } from './meetStore';
import { meetingsAfter, resolvePick, todayMeetings, todayRows } from './todayModel';
import { useMeet, type MeetState } from './useMeet';
import { ClearHero } from './ClearHero';
import { NextDayCard } from './NextDayCard';
import { useNextDay } from './useNextDay';

/** A hero that only says one thing (not set up, loading, nothing scheduled): a label, a headline and a line or two. */
function HeroNote({ label, headline, lines, children }: { label?: string; headline: string; lines?: (string | null)[]; children?: React.ReactNode }) {
  return (
    <div className="meet-hero meet-hero-note" aria-label="Next meeting">
      {label && <span className="k meet-k">{label}</span>}
      <div className="meet-count">{headline}</div>
      {(lines ?? []).filter((l): l is string => !!l).map((l) => (
        <div key={l} className="meet-xs meet-dimline">
          {l}
        </div>
      ))}
      {children}
      <HeroChip />
    </div>
  );
}

/** No calendar can be read and there is no earlier meeting to show: the headline, the last good read and the way to Tools. */
function UnavailableHero({ m }: { m: MeetState }) {
  const trouble = troubleLine(m.data?.accounts ?? []);
  return (
    <div className="meet-hero meet-hero-note" aria-label="Calendar not available">
      <div className="meet-headline-block">
        <div className="meet-headline">Calendar not available</div>
        <div className="meet-xs meet-dimline">{m.lastOk !== null ? `Last good read at ${clockText(m.lastOk)}` : 'No good read yet'}</div>
      </div>
      {trouble && <TroubleLine text={trouble} />}
      {m.notice && <div className="meet-xs meet-notice">{m.notice}</div>}
      <ReadAgain m={m} />
      <HeroChip />
    </div>
  );
}

/** Reads the calendar again now, for a state where nothing can be shown fresh. */
function ReadAgain({ m }: { m: MeetState }) {
  return (
    <button type="button" className="meet-btn meet-retry" onClick={m.refresh} {...tip('Read the calendar again now')}>
      Read again
    </button>
  );
}

/** Nothing scheduled: what the calendar says, and which account could not be read when one could not. */
function EmptyHero({ m }: { m: MeetState }) {
  const accounts = m.data?.accounts ?? [];
  const checking = accounts.some((a) => a.state === 'checking');
  const problem = accounts.filter((a) => a.state !== 'ok' && a.state !== 'checking');
  const headline = checking ? 'Checking calendars' : 'Nothing scheduled in the next 24 hours';
  const sub = problem.length > 0 ? `${problem.map((a) => a.label).join(' and ')} could not be read` : m.lastOk !== null ? `Last checked at ${clockText(m.lastOk)}` : null;
  const trouble = troubleLine(accounts);
  return (
    <HeroNote headline={headline} lines={[sub]}>
      {trouble && <TroubleLine text={trouble} />}
      {!checking && <BriefSetup />}
    </HeroNote>
  );
}

/** The last known meeting when no account can be read: dimmed, marked "as of", no countdown, no keys. */
function StaleHero({ m, meeting, label, at }: { m: MeetState; meeting: Meeting; label: string; at: number }) {
  const trouble = troubleLine(m.data?.accounts ?? []);
  const clock = formatClock(new Date(m.now));
  return (
    <div className="meet-hero dimmed" aria-label="Next meeting" data-tone="stale">
      <div className="meet-hero-st">
        <span className="meet-st" data-tone="stale">
          <i aria-hidden="true" />
          Last known meeting
        </span>
        <span className="meet-time">
          {clock.time}
          <small>{clock.meridiem}</small>
        </span>
      </div>
      <div className="meet-hero-title" data-long={meeting.title.length > 50 ? 'true' : undefined} {...tip(meeting.title)}>
        {meeting.title}
      </div>
      <div className="meet-hero-below">
        <div className="meet-by ellipsis">
          {timeRange(meeting)} · {label}
        </div>
        <div className="meet-xs meet-stale">as of {clockText(at)}</div>
        {trouble && <TroubleLine text={trouble} />}
      </div>
      <div className="meet-hero-last">
        <ReadAgain m={m} />
        <HeroChip />
      </div>
    </div>
  );
}

function Layout({ hero, next, island, askKey, clear, bare }: { hero: React.ReactNode; next: NextCardProps; island: React.ReactNode; askKey: string | null; clear: boolean; bare: boolean }) {
  return (
    <section className="work meet" data-place="meet" aria-label="Meet">
      <div className="meet-body" data-bare={bare ? 'true' : undefined}>
        {hero}
        {island}
        <RightPanel next={next} askKey={askKey} clear={clear} bare={bare} />
      </div>
    </section>
  );
}

/**
 * The right panel: the Today card or the Ask chat, switched in its heading. The chat sends the
 * meeting on screen. While On Air is live (or unknown) only the Today card shows, and it hides its titles itself.
 * On a clear day (`clear`) it opens on Follow-ups when some wait, whichever tab was left, until a tab is chosen on this
 * visit to Meet; the stored tab is not changed. `bare`: nothing in the next 7 days, so there is no Today to open on: it
 * opens on Ask, and only with no Ask and no follow-ups waiting is the card left out. There the card is as tall as what it
 * holds (meet.css), and Ask takes the full height once its thread has an entry (`data-talk`).
 */
function RightPanel({ next, askKey, clear, bare }: { next: NextCardProps; askKey: string | null; clear: boolean; bare: boolean }) {
  const onAir = useOnAirLive();
  const stored = useAskStore((s) => s.meetView);
  const storeView = useAskStore((s) => s.setMeetView);
  const waiting = useFollowups((s) => selectPending(s).length > 0);
  // Kept once it opened by itself, so adding the last follow-up does not turn the card over under the pointer.
  const [opened, setOpened] = useState(false);
  // Counted from the start of the visit (this mounts with Meet), so a moment that is not clear (On Air, a call, a failed read) forgets no press.
  const choices = useAskStore((s) => s.viewChoices);
  const [before] = useState(choices);
  const pressed = choices !== before;
  useEffect(() => {
    if (!clear) setOpened(false);
    else if (waiting) setOpened(true);
  }, [clear, waiting]);
  const talk = useAskStore((s) => s.thread.length > 0);
  const setView = (v: MeetView, focus?: 'switch') => storeView(v, focus);
  // Ask needs the brief and Follow-ups need tasks; a tab that is hidden falls back to Today.
  const briefSet = useConnected('brief');
  const tasksSet = useConnected('tasks');
  const kept = (stored === 'ask' && !briefSet) || (stored === 'followups' && !tasksSet) ? 'today' : stored;
  // The stored view follows what is available, so Ask never reopens by itself when the brief returns.
  useEffect(() => {
    if (kept !== stored) useAskStore.setState({ meetView: 'today', focusTo: null });
  }, [kept, stored]);
  const auto = clear && !pressed;
  const nothing = auto && bare && next.kind === 'nothing';
  const view: MeetView = auto && tasksSet && (opened || waiting) ? 'followups' : nothing && briefSet ? 'ask' : kept;
  if (onAir) return <NextCard {...next} />;
  if (view === 'ask') {
    const today = next.kind === 'after' ? `Today · ${next.total ?? next.rows.length}` : next.kind === 'note' ? 'Next' : 'Today';
    return (
      <section className="panel meet-later ask-panel" aria-label="Ask" data-talk={talk ? 'true' : undefined}>
        <AskChat meetingKey={askKey} head={<PanelSwitch view="ask" today={today} onToday={() => setView('today', 'switch')} onAsk={() => {}} />} />
      </section>
    );
  }
  if (view === 'followups') {
    const today = next.kind === 'after' ? `Today · ${next.total ?? next.rows.length}` : next.kind === 'note' ? 'Next' : 'Today';
    return (
      <section className="panel meet-later ask-panel" aria-label="Follow-ups">
        <div className="ask-hd">
          <PanelSwitch view="followups" today={today} onToday={() => setView('today', 'switch')} onAsk={() => setView('ask', 'switch')} />
        </div>
        <FollowUpsPanel />
      </section>
    );
  }
  // Marked, so the fit check can tell this one state from a card that is missing by mistake.
  if (nothing) return <div className="meet-no-right" hidden />;
  return <NextCard {...next} onAsk={() => setView('ask', 'switch')} />;
}

/** The Follow-ups tab's body: the pending queue, deduped, with Add and Drop. */
export function FollowUpsPanel() {
  const items = useFollowups(useShallow(selectPending));
  const known = useKnownSets();
  return <FollowUps items={items} known={known} />;
}

/** What a state of the calendar puts on the screen, before a running call takes the hero. */
interface Parts {
  hero: React.ReactNode;
  next: NextCardProps;
  /** The meeting the island is about, if any. */
  meeting?: Meeting;
  /** Details the island may show (none for a dimmed, last known meeting). */
  details?: Meeting['details'];
  /** True when the calendar is in its ordinary state (a meeting is next), so a call's Next card can be rebuilt. */
  ordinary?: boolean;
  /** The meeting key the brief is read for (the hero meeting), if any. */
  briefKey?: string | null;
}

/**
 * The Meet tab: the next or running meeting as the hero at the left, an island of what the wall knows about it in the
 * centre, the meeting after it at the right. The frame clock is hidden here; the hero
 * draws the time. Every state keeps its words and fills its place. While a call is sensed the hero is the call: the
 * meeting that was current when it started, kept until it ends (or a plain call when there is none), whatever the
 * calendar says.
 */
export function Meet() {
  const m = useMeet();
  const call = useSignalStore((s) => s.call);
  const leave = useSignalStore((s) => s.leave);
  const callId = useMeetStore((s) => s.callId);
  const stored = useMeetStore((s) => s.anchor);
  const setAnchor = useMeetStore((s) => s.setAnchor);
  const pick = useMeetStore((s) => s.pick);
  const setPick = useMeetStore((s) => s.setPick);
  // `useOnAirLive` already fails safe: a state the signals cannot read counts as live.
  const onAir = useOnAirLive();
  const visible = useVisible();
  const onMeet = usePlaceStore((s) => s.active === 'meet');
  // A prefilled Ask question (Ask about this thread) belongs to this visit to Meet: if the Ask panel never took it, it must
  // not turn up in the field later, so leaving Meet drops it, and so do words typed there and not sent.
  useEffect(
    () => () => {
      useAskStore.getState().setDraft(null);
      useAskStore.getState().setTyped('');
    },
    [],
  );
  const day = useDayFeed(visible && onMeet);

  const accounts = m.data?.accounts ?? [];
  const labels = new Map(accounts.map((a) => [a.id, a.label]));
  const list = visibleMeetings(m.data);

  // The meeting a running call belongs to: kept for the call's whole life, found again (same occurrence) in each new read.
  const cid = call ? (callId ?? call.since) : null;
  const kept = call && stored && stored.callId === cid ? stored.meeting : undefined;
  const callMeeting = cid === null ? undefined : kept ? refreshCallMeeting(kept, list) : pickCallMeeting(list, cid);
  useEffect(() => {
    if (cid !== null && callMeeting && callMeeting !== kept) setAnchor(cid, callMeeting);
  }, [cid, callMeeting, kept, setAnchor]);

  // Today's meetings (earlier ones too) and what a pick from the list means now. A call, a meeting gone from today's list or a new day ends it.
  const dayEvents = day.at !== null ? day.events : [];
  const today = todayMeetings(list, dayEvents, m.now);
  // Nothing in the next 24 hours, by a read every calendar answered: the next day that has meetings. Titles stay off while On Air is live.
  const nextDay = useNextDay(m.quiet, visible && onMeet, m.now);
  const ahead = m.status === 'ready' && !m.stale && allRead(accounts) && !nextMeeting(list, m.now) && !call && !onAir ? nextDay : null;
  const picked = resolvePick(pick, ahead ? [...today, ...ahead.meetings] : today, call !== null || onAir);
  useEffect(() => {
    if (pick !== null && picked.clear && (m.data || call)) setPick(null);
  }, [pick, picked.clear, m.data, call, setPick]);

  /** The Today card: one row per meeting of today, the hero's tagged. `wallHero` is the wall's own choice (the amber line and Join belong to the meeting after it); `shown` is what the hero shows. */
  const after = (wallHero: Meeting | undefined, shown: Meeting | undefined, inCall: boolean, leaveSignal: typeof leave, canPick: boolean, source: readonly Meeting[] = list): NextCardProps => {
    const all = todayRows(source === list ? today : todayMeetings(source, dayEvents, m.now), shown ? occurrenceId(shown) : null, m.now);
    // While On Air is live (unknown counts as live), the list shows no titles: the heading still counts today.
    const rows = onAir ? [] : all;
    return { kind: 'after', rows, hidden: onAir, total: all.length, hero: wallHero, after: meetingsAfter(source, wallHero, m.now)[0], labels, now: m.now, inCall, leave: leaveSignal, onJoin: m.join, onPick: canPick && !onAir ? setPick : undefined, accounts, lastOk: m.lastOk };
  };

  let message: string | null = null;
  let hint: string | null = null;
  if (m.status === 'unconfigured') {
    message = 'Calendar is not connected yet.';
    hint = 'Add a calendar config file to the app config folder.';
  } else if (m.status === 'invalid') {
    message = 'Not set up';
    hint = 'meet.json is not valid. Fix or remove it in the app config folder.';
  } else if (m.status === 'loading') {
    message = 'Loading meetings';
  } else if (m.status === 'error' && !m.data) {
    message = 'Calendar unavailable';
  }

  const none = calendarNotAvailable(accounts);
  // When no account can be read, the last known meeting stays up, dimmed and marked "as of"; the headline only when there is none.
  const lastNext = none && m.lastKnown ? nextMeeting(m.lastKnown.meetings, m.now) : undefined;
  const empty = none ? !lastNext : !nextMeeting(list, m.now);

  let parts: Parts;
  if (message) {
    parts = {
      hero: (
        <HeroNote label="Meet" headline={message} lines={[hint]}>
          {m.status === 'error' && (
            <button type="button" className="meet-btn cy meet-retry" onClick={m.refresh} {...tip('Read the calendar again')}>
              Try again
            </button>
          )}
        </HeroNote>
      ),
      next: m.status === 'loading' ? { kind: 'note', text: 'Calendar not read yet.' } : { kind: 'note', text: 'No calendar can be read.', link: true },
    };
  } else if (none && empty) {
    parts = { hero: <UnavailableHero m={m} />, next: { kind: 'note', text: 'No calendar can be read.', link: true } };
  } else if (none && m.lastKnown && lastNext) {
    parts = {
      hero: <StaleHero m={m} meeting={lastNext} label={labels.get(lastNext.accountId) ?? ''} at={m.lastKnown.at} />,
      meeting: lastNext,
      next: after(lastNext, lastNext, false, null, false, m.lastKnown.meetings),
    };
  } else if (ahead && !picked.meeting) {
    parts = { hero: <ClearHero m={m} ahead={ahead} />, next: today.length > 0 ? after(undefined, undefined, false, null, true) : { kind: 'nothing', accounts, lastOk: m.lastOk } };
  } else if (empty && !picked.meeting) {
    // Nothing is left to come, but today's earlier meetings still list (and can be picked).
    parts = { hero: <EmptyHero m={m} />, next: today.length > 0 ? after(undefined, undefined, false, null, true) : { kind: 'nothing', accounts, lastOk: m.lastOk } };
  } else {
    const natural = nextMeeting(list, m.now);
    // A meeting picked from the Today list takes the hero; what the wall picks by itself does not change.
    const hero = (picked.meeting ?? natural) as Meeting;
    // Open invite finds its event in the feed the meeting came from; tomorrow's meetings are in both.
    const fromAhead = ahead?.meetings.some((x) => x.key === picked.meeting?.key) ?? false;
    parts = {
      hero: <Hero m={m} meeting={hero} label={labels.get(hero.accountId) ?? ''} events={ahead && fromAhead ? ahead.meetings : day.events} picked={picked.meeting ? { onBack: () => setPick(null) } : undefined} />,
      meeting: hero,
      details: hero.details,
      briefKey: hero.key,
      next: after(natural, hero, false, leave, true),
      ordinary: true,
    };
  }
  if (call) {
    // The call is the hero, whatever the calendar says; the Next card shows what follows the call's meeting.
    parts = {
      ...parts,
      hero: <Hero m={m} meeting={callMeeting} label={callMeeting ? (labels.get(callMeeting.accountId) ?? '') : ''} events={day.events} />,
      meeting: callMeeting,
      details: callMeeting?.details,
      briefKey: callMeeting?.key ?? null,
      next: parts.ordinary || (parts.next.kind === 'after' && !none) ? after(callMeeting, callMeeting, true, leave, false) : parts.next,
    };
  }

  return (
    <Layout
      hero={parts.hero}
      island={
        <Island
          key={parts.meeting ? occurrenceId(parts.meeting) : 'none'}
          details={parts.details}
          briefKey={parts.briefKey ?? null}
          meeting={parts.briefKey !== undefined ? parts.meeting : undefined}
          label={parts.meeting ? (labels.get(parts.meeting.accountId) ?? null) : null}
          upNext={parts.meeting && !onAir ? pickUpNext(meetingsAfter(ahead ? ahead.meetings : list, parts.meeting, m.now), m.now) : undefined}
          onPick={!onAir && !call ? setPick : undefined}
          clearDay={ahead !== null}
          idle={ahead ? ahead.meetings.length > 0 ? <NextDayCard ahead={ahead} labels={labels} onPick={setPick} /> : null : undefined}
        />
      }
      next={parts.next}
      askKey={parts.briefKey ?? null}
      clear={ahead !== null}
      bare={ahead !== null && ahead.meetings.length === 0 && !picked.meeting}
    />
  );
}
