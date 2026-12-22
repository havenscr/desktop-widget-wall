export type AccountState = 'ok' | 'signed-out' | 'needs-sign-in' | 'unavailable' | 'checking';

export interface MeetAccount {
  id: string;
  label: string;
  state: AccountState;
  /** Why the account is not connected: a short fixed-shape code such as `graph-403-ErrorAccessDenied`. */
  reason?: string;
  /** False when this account's sign-in lacks the permission to read Outlook category colours. Absent means not known. */
  colours?: boolean;
}

/** The Tools line of a connected account without the colour permission; it has to fit the row whole (about 125 px). */
export const COLOURS_LINE = 'No colours yet';

export const COLOURS_HINT = 'Sign in again to show Outlook colours';

export type Reply = 'yes' | 'maybe' | 'no' | 'none' | 'organizer';

/** One invited person: a name and how they replied. Never an address. */
export interface Person {
  name: string;
  reply: Reply;
  /**
   * Opaque person key (`p3-2`) for `wall2_meet_person_action`; Rust holds the address behind it and renews every key on
   * each next-meetings read. Null when the invite gave no address. Absent in older mocks and fixtures.
   */
  key?: string | null;
}

/**
 * Who is in a meeting and what the invite says, from the next read only; null when the calendar gave none. Names and
 * words only: Rust removes join links, meeting ids, passcodes, phone numbers and addresses by fixed rules (a best effort
 * on text that anyone who can send an invitation controls), and never sends an address.
 */
export interface MeetingDetails {
  calledBy: string | null;
  /** At most 20 named people. */
  people: Person[];
  /** Invited people not in `people`: past the 20 kept, or with no usable name. */
  peopleMore: number;
  /** The invite's own words, cleaned in Rust by the rules above (links, ids, passcodes, phone numbers and addresses removed); null when none. */
  invite: string | null;
}

export interface Meeting {
  /** Opaque key; the native side holds the join link behind it. */
  key: string;
  accountId: string;
  title: string;
  /** UTC, `2026-11-12T17:00:00Z`. */
  start: string;
  end: string;
  canJoin: boolean;
  details?: MeetingDetails | null;
  /** What the Teams actions can do for this meeting; decided in Rust. Absent in older mocks and fixtures. */
  teams?: { late: LateState; dnd?: DndState; dndUntil?: string };
  /** A recurring meeting's series tag (`s` and 16 hex, a one-way tag of Graph's series id); absent for a one-off. */
  series?: string;
}

/** Running late: `ok`, or why the key is dim (see `lateModel.ts`). */
export type LateState = 'ok' | 'not-teams' | 'not-work' | 'not-accepted' | 'not-allowed';

/** Do Not Disturb, as Rust says it (see `dndModel.ts`). `busy` and `failed` come back from a press, not from a read. */
export type DndState = 'off' | 'on-wall' | 'on-elsewhere' | 'not-work' | 'not-allowed' | 'busy' | 'failed';

export interface MeetData {
  accounts: MeetAccount[];
  meetings: Meeting[];
  /** True when part of the list is from an earlier read because an account was unavailable. */
  stale?: boolean;
  /** True when every calendar answered for the whole 24 hours, so no meetings here means there are none. */
  whole?: boolean;
  /** Settle order on the native side: an answer with a lower number is older. */
  seq?: number;
}

/**
 * The identity of one occurrence of a meeting: account, start, end and a hash of the title. Unlike `key` (which the
 * native side renews on every read and which only commands use) it is the same on every read of the same event, so
 * ticks, the chosen island kind and a call's meeting survive a refresh. `occurrenceKey` below is this with an `o:` prefix.
 */
export function occurrenceId(m: Pick<Meeting, 'accountId' | 'start' | 'end' | 'title'>): string {
  let h = 5381;
  for (const c of m.title) h = ((h * 33) ^ c.codePointAt(0)!) >>> 0;
  return `${m.accountId}|${m.start}|${m.end}|${h.toString(16)}`;
}

/**
 * "The same meeting" across reads, for the follow-ups queue, the wrap-up, owed ids, the brief, the reader and the overlap
 * flag: the occurrence with its title hash (`occurrenceId`, which Meet also keys the card by), so two meetings at the same
 * account, start and end (all-day events, duplicates) stay apart. Never the meeting's action key (`key`), which the native
 * side renews on every read; that one is only for native calls.
 */
export function occurrenceKey(m: Pick<Meeting, 'accountId' | 'start' | 'end' | 'title'>): string {
  return `o:${occurrenceId(m)}`;
}

export const NOT_CONFIGURED = 'not-configured';
export const INVALID_CONFIG = 'invalid-config';

export const REFRESH_MS = 5 * 60_000;
/** After an unavailable read: retry after 30 s, then 60 s, then the normal cadence. */
export const FAST_RETRY_MS: readonly number[] = [30_000, 60_000];
export const TICK_MS = 30_000;
/** Meet leaves "Loading meetings", and each account leaves "Checking", after at most this long. */
export const READ_LIMIT_MS = 12_000;
/** The reason the web view gives an account that did not answer in time. */
export const TIMED_OUT = 'graph-timeout';

const MIN = 60_000;

/** The first meeting that has not ended yet (the list arrives sorted by start). */
export function nextMeeting(meetings: readonly Meeting[], now: number): Meeting | undefined {
  return meetings.find((m) => Date.parse(m.end) > now);
}

/** The first meeting with an online join link that has not ended yet (a plain calendar block never counts). */
export function nextJoinable(meetings: readonly Meeting[], now: number): Meeting | undefined {
  return meetings.find((m) => m.canJoin && Date.parse(m.end) > now);
}

/** Meetings after the next one that have not ended. */
export function laterMeetings(meetings: readonly Meeting[], now: number): Meeting[] {
  const live = meetings.filter((m) => Date.parse(m.end) > now);
  return live.slice(1);
}

/** 3 PM, or 3:30 PM, in local time. */
export function clockText(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  const m = d.getMinutes();
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

export function timeRange(m: Pick<Meeting, 'start' | 'end'>): string {
  return `${clockText(Date.parse(m.start))} to ${clockText(Date.parse(m.end))}`;
}

/**
 * "Now, 12 min left", "In 3 min", "In 42 min", "In 1 h 05 min", "At 3:30 PM" (more than
 * three hours away), or "Nothing in the next 24 hours".
 */
export function countdownText(m: Pick<Meeting, 'start' | 'end'> | undefined, now: number): string {
  if (!m) return 'Nothing in the next 24 hours';
  const start = Date.parse(m.start);
  const end = Date.parse(m.end);
  if (start <= now) {
    return `Now, ${Math.max(1, Math.ceil((end - now) / MIN))} min left`;
  }
  const mins = Math.ceil((start - now) / MIN);
  if (mins > 180) return `At ${clockText(start)}`;
  if (mins < 60) return `In ${mins} min`;
  return `In ${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} min`;
}

/** True when the next meeting starts within five minutes (and has not started). */
export function isSoon(m: Pick<Meeting, 'start'> | undefined, now: number): boolean {
  if (!m) return false;
  const start = Date.parse(m.start);
  return start > now && start - now <= 5 * MIN;
}

export function statusWord(state: AccountState): string {
  if (state === 'ok') return 'Connected';
  if (state === 'checking') return 'Checking';
  if (state === 'unavailable') return 'Unavailable';
  if (state === 'signed-out') return 'Signed out';
  return 'Sign-in expired';
}

/** What is wrong with an unavailable account, in plain words. */
export function unavailableWords(reason: string | undefined | null): string {
  if (reason === 'graph-network' || reason?.startsWith('token-network')) return 'Network problem';
  if (reason === TIMED_OUT) return 'Microsoft is not answering';
  const m = reason ? /^(?:graph|token)-([0-9]{3})/.exec(reason) : null;
  if (m) {
    const status = Number(m[1]);
    if (status === 429 || status >= 500) return 'Microsoft is not answering';
  }
  if (reason?.startsWith('store-')) return 'Could not use the saved sign-in on this PC';
  return 'Calendar could not be read';
}

/** The account row's one line of state. */
export function accountWords(state: AccountState, reason: string | undefined | null): string {
  return state === 'unavailable' ? unavailableWords(reason) : statusWord(state);
}

/** Every account answered its last read, so an empty list really means no meetings. */
export function allRead(accounts: readonly MeetAccount[]): boolean {
  return accounts.length > 0 && accounts.every((a) => a.state === 'ok');
}

/** True when no account could be read: at least one account, none connected, none still being asked. */
export function calendarNotAvailable(accounts: readonly { state: AccountState }[]): boolean {
  return accounts.length > 0 && accounts.every((a) => a.state !== 'ok' && a.state !== 'checking');
}

const REASON_SHAPE = /^(?:graph-[0-9]{3}(?:-[A-Za-z][A-Za-z0-9_]{0,39})?|token-[0-9]{3}(?:-[0-9]{1,7})?|graph-network|graph-timeout|graph-body|token-network(?:-(?:dns|connect|tls|timeout))?|store-write|store-read)$/;

/** Plain words for a reason code, or null when the code is not one of the known shapes. */
export function reasonText(code: string | undefined | null): string | null {
  if (!code || !REASON_SHAPE.test(code)) return null;
  if (code.startsWith('store-')) return 'Could not save the sign-in on this PC';
  if (code === 'token-network-dns') return "Could not reach Microsoft's sign-in server: name lookup failed";
  if (code === 'token-network-connect') return "Could not reach Microsoft's sign-in server: no answer";
  if (code === 'token-network-tls') return "Could not reach Microsoft's sign-in server: the secure connection failed";
  if (code === 'token-network-timeout') return "Could not reach Microsoft's sign-in server: timed out";
  if (code === 'graph-network' || code === 'token-network') return 'No connection to Microsoft';
  if (code === 'graph-timeout') return 'Microsoft did not answer in time';
  if (code === 'graph-body') return 'Calendar sent a reply that could not be read';
  if (code.startsWith('token-')) return 'Sign-in was not accepted';
  const status = Number(code.slice(6, 9));
  if (status === 403) return 'Calendar refused the request';
  if (status === 400) return 'Calendar did not understand the request';
  if (status === 429 || status >= 500) return 'Microsoft is busy';
  if (status === 401) return 'Calendar did not accept the sign-in';
  return 'Calendar could not be read';
}

/** The code itself when it is one of the known shapes, for the quiet line under an unavailable account. */
export function reasonCode(code: string | undefined | null): string | null {
  return code && REASON_SHAPE.test(code) ? code : null;
}

/** The quiet line under Unavailable: the words, then the code in brackets. Null when unknown. */
export function reasonLine(code: string | undefined | null): string | null {
  const words = reasonText(code);
  return words ? `${words} (${code})` : null;
}

/** True when the meeting is live or starts within 15 minutes: the only one whose Join is filled. */
export function joinIsUrgent(m: Pick<Meeting, 'start' | 'end'>, now: number): boolean {
  return Date.parse(m.start) - now <= 15 * MIN && Date.parse(m.end) > now;
}

/** "in 2 min" for a future moment (never "in 0 min"). */
export function relativeIn(at: number, now: number): string {
  const mins = Math.ceil((at - now) / MIN);
  if (mins <= 0) return 'in under a minute';
  if (mins < 60) return `in ${mins} min`;
  const h = Math.floor(mins / 60);
  const r = mins % 60;
  return r === 0 ? `in ${h} h` : `in ${h} h ${r} min`;
}

/** When the next read really runs: the earlier of the next fast retry and the next normal poll. Null when neither is scheduled. */
export function nextReadAt(retryAt: number | null, pollAt: number | null): number | null {
  if (retryAt === null) return pollAt;
  if (pollAt === null) return retryAt;
  return Math.min(retryAt, pollAt);
}

/** "checking again in 2 min", from the real deadline of the next read. Null when nothing is scheduled. */
export function checkAgainText(at: number | null, now: number): string | null {
  return at === null ? null : `checking again ${relativeIn(at, now)}`;
}

/** True when this account's answer cannot be trusted as current. */
export function notFresh(state: AccountState): boolean {
  return state === 'unavailable' || state === 'signed-out' || state === 'needs-sign-in';
}

/** A short line about an account that was not read, for under the LATER list. */
export function notReadLine(a: Pick<MeetAccount, 'label' | 'state'>, lastOk: number | null): string {
  if (a.state === 'signed-out') return `${a.label} is signed out`;
  if (a.state === 'needs-sign-in') return `${a.label} sign-in expired`;
  return lastOk !== null ? `${a.label} not read since ${clockText(lastOk)}` : `${a.label} has not been read`;
}

/** What LATER says when nothing else is listed: a headline and one dim line per account that was not read fresh. */
export function laterEmpty(accounts: readonly MeetAccount[], lastOk: number | null): { headline: string; notes: string[] } {
  const good = accounts.filter((a) => a.state === 'ok');
  const rest = accounts.filter((a) => a.state !== 'ok');
  if (rest.length === 0) return { headline: 'Nothing else', notes: [] };
  const notes = rest.map((a) => (a.state === 'checking' ? `${a.label} is being checked` : notReadLine(a, lastOk)));
  if (good.length > 0) return { headline: `Nothing else on ${good.map((a) => a.label).join(' and ')}`, notes };
  return { headline: rest.some((a) => a.state === 'checking') ? 'Checking calendars' : 'Calendar not read', notes };
}

/** True when an account other than the connected ones could still hold a sooner meeting: any account not ok, checking included. */
export function mayBeOutOfDate(accounts: readonly { state: AccountState }[]): boolean {
  return accounts.some((a) => a.state !== 'ok');
}

/** The meetings worth showing: never those of an account that is signed out or needs sign-in. */
export function visibleMeetings(data: MeetData | null | undefined): Meeting[] {
  if (!data) return [];
  const gone = new Set(data.accounts.filter((a) => needsSignIn(a.state)).map((a) => a.id));
  return gone.size === 0 ? data.meetings : data.meetings.filter((m) => !gone.has(m.accountId));
}

export function needsSignIn(state: AccountState): boolean {
  return state === 'signed-out' || state === 'needs-sign-in';
}

/** Short text for a sign-in that did not finish; null when there is nothing to say. */
export function signInMessage(error: string): string | null {
  switch (error) {
    case 'cancelled':
      return null;
    case 'denied':
      return 'Sign-in was declined';
    case 'timed-out':
      return 'Sign-in timed out';
    case 'busy':
      return 'A sign-in is already open';
    case NOT_CONFIGURED:
      return 'Not set up';
    default:
      return error.startsWith('token-network')
        ? `${reasonText(error) ?? "Could not reach Microsoft's sign-in server"}. The browser part worked. Network log: wall2-meet.log`
        : reasonLine(error) ?? 'Sign-in did not work';
  }
}
