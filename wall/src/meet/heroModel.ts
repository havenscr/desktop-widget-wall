import type { CallKind, CallSignal, LeaveSignal } from '../signals/model';
import { clockText, timeRange, type Meeting, type MeetingDetails, type Person, type Reply } from './model';

const MIN = 60_000;

/** A title over this many characters drops to a smaller size on four lines. */
export const LONG_TITLE = 50;

/** The word for a call kind in the status row. */
export function callWord(kind: CallKind): string {
  return kind === 'teams' ? 'Teams' : kind === 'zoom' ? 'Zoom' : 'browser';
}

export type StatusTone = 'call' | 'now' | 'next';

/**
 * The status row's words: "In call, Teams" during a call; "Now" when the meeting has started and no call is
 * sensed; "Next, in 20 min", "Next, in 1 h 05 min" or "Next, at 3:30 PM" (more than three hours away) before it.
 */
export function statusLine(m: Pick<Meeting, 'start' | 'end'>, now: number, call: CallSignal | null): { text: string; tone: StatusTone } {
  if (call) return { text: `In call, ${callWord(call.kind)}`, tone: 'call' };
  const start = Date.parse(m.start);
  if (start <= now) return { text: 'Now', tone: 'now' };
  const mins = Math.ceil((start - now) / MIN);
  if (mins > 180) return { text: `Next, at ${clockText(start)}`, tone: 'next' };
  if (mins < 60) return { text: `Next, in ${mins} min`, tone: 'next' };
  return { text: `Next, in ${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} min`, tone: 'next' };
}

export type RingTone = 'cyan' | 'violet' | 'amber';

export interface Ring {
  /** The big number: minutes, or hours when a meeting is more than 99 minutes away. */
  value: number;
  unit: string;
  /** 0 to 1, how much of the ring is drawn. */
  frac: number;
  tone: RingTone;
  /** Under the ring: the time range before the meeting, "ends 11:30 AM" during it, "ended 11:00 AM" after it. */
  under: string;
}

/**
 * The ring. Before the start it counts minutes to go and fills for the last 30 minutes; once the meeting has
 * started it counts minutes left, as a share of the meeting's length; past the end of the meeting (a call that
 * runs over) it counts the minutes over, in amber, full, under "ended 11:00 AM". Cyan before or with no call
 * sensed, violet in a call (also before the start, for a call joined early), amber with 10 minutes or less
 * left and when over.
 */
export function ringOf(m: Pick<Meeting, 'start' | 'end'>, now: number, inCall: boolean): Ring {
  const start = Date.parse(m.start);
  const end = Date.parse(m.end);
  if (now >= end && now >= start) {
    const over = Math.floor((now - end) / MIN);
    return { value: over > 99 ? Math.floor(over / 60) : over, unit: over > 99 ? 'h over' : 'min over', frac: 1, tone: 'amber', under: `ended ${clockText(end)}` };
  }
  if (start > now) {
    const togo = Math.ceil((start - now) / MIN);
    const hours = togo > 99;
    return { value: hours ? Math.floor(togo / 60) : togo, unit: hours ? 'h to go' : 'min to go', frac: Math.min(1, togo / 30), tone: inCall ? 'violet' : 'cyan', under: timeRange(m) };
  }
  const left = Math.max(1, Math.ceil((end - now) / MIN));
  const length = Math.max(1, end - start);
  const frac = Math.min(1, Math.max(0, (end - now) / length));
  const tone: RingTone = left <= 10 ? 'amber' : inCall ? 'violet' : 'cyan';
  return { value: left > 99 ? Math.floor(left / 60) : left, unit: left > 99 ? 'h left' : 'min left', frac, tone, under: `ends ${clockText(end)}` };
}

/** Two letters for a circle: the first letters of the first and the last word. */
export function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const first = [...words[0]][0] ?? '';
  const last = words.length > 1 ? [...words[words.length - 1]][0] ?? '' : '';
  return `${first}${last}`.toUpperCase();
}

/** People who are drawn: nobody who declined. */
export function drawnPeople(d: MeetingDetails | null | undefined): Person[] {
  return (d?.people ?? []).filter((p) => p.reply !== 'no');
}

/** How many people are invited, named or not. */
export function invitedCount(d: MeetingDetails | null | undefined): number {
  return d ? d.people.length + d.peopleMore : 0;
}

/** The most round things (initials circles and the "+N" one) the people block holds: 5 circles of 40 px overlapping by 8 are 168 px. */
export const MAX_CIRCLES = 5;

export interface PeopleBlock {
  /** The names drawn as initials circles: five, or four when a "+N" circle follows. */
  circles: Person[];
  /** "+N": the drawn people past five, and every invited person not named. */
  more: number;
  /** "6 invited". The wall cannot tell who is on the call, so the call does not change it. */
  head: string;
  /** "4 said yes, 1 maybe", or "No replies yet". */
  replies: string;
}

/** The people block of the hero, or null when the invite names nobody and counts nobody. */
export function peopleBlock(d: MeetingDetails | null | undefined): PeopleBlock | null {
  const total = invitedCount(d);
  if (!d || total === 0) return null;
  const drawn = drawnPeople(d);
  const yes = d.people.filter((p) => p.reply === 'yes' || p.reply === 'organizer').length;
  const maybe = d.people.filter((p) => p.reply === 'maybe').length;
  const parts = [yes > 0 ? `${yes} said yes` : '', maybe > 0 ? `${maybe} maybe` : ''].filter(Boolean);
  // At most five round things fit the block: five circles, or four and the "+N" that counts everyone else.
  const room = MAX_CIRCLES - (d.peopleMore > 0 ? 1 : 0);
  const circles = drawn.length <= room ? drawn : drawn.slice(0, MAX_CIRCLES - 1);
  return {
    circles,
    more: drawn.length - circles.length + d.peopleMore,
    head: `${total} invited`,
    replies: parts.length > 0 ? parts.join(', ') : 'No replies yet',
  };
}

/** "Called by Avery Example · Work", from the person and the account label; null with neither. */
export function calledByLine(d: MeetingDetails | null | undefined, label: string): string | null {
  const parts = [d?.calledBy ? `Called by ${d.calledBy}` : '', label].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export interface CallKeySpec {
  /** The key library id the press sends. */
  id: string;
  /** What the hero's key says; the Camera key follows the camera signal. */
  label: string;
  role: 'mute' | 'camera' | 'share' | 'leave';
}

const KEY_ROLES: readonly CallKeySpec['role'][] = ['mute', 'camera', 'share', 'leave'];
const KEY_LABEL: Record<CallKeySpec['role'], string> = { mute: 'Mute', camera: 'Camera', share: 'Share', leave: 'Leave' };

/** The four call keys for Teams or Zoom, by library id; null for a call in the browser, which takes no shortcuts. */
export function callKeys(kind: CallKind, camera: boolean): CallKeySpec[] | null {
  if (kind === 'browser') return null;
  return KEY_ROLES.map((role) => ({ id: `${kind}-${role}`, role, label: role === 'camera' ? (camera ? 'Camera on' : 'Camera off') : KEY_LABEL[role] }));
}

/** The four dashed placeholder keys of a call in the browser. */
export const BROWSER_KEYS: readonly { role: CallKeySpec['role']; label: string }[] = KEY_ROLES.map((role) => ({ role, label: KEY_LABEL[role] }));

export const MUTE_TIP = (kind: CallKind): string => `Sends ${kind === 'zoom' ? 'Alt+A' : 'Ctrl+Shift+M'} to ${callWord(kind)}. The wall cannot see whether you are muted.`;
export const BROWSER_TIP = 'A call in the browser takes no shortcuts from the wall';

/**
 * The day event Open invite opens: the one whose account, start, end and title are the hero meeting's, and only when
 * exactly one day event matches (two look-alikes would open the wrong one) and Outlook can open it.
 */
export function matchDayEvent<T extends { key: string; accountId?: string; title: string; start: string; end: string; canOpen?: boolean }>(m: Pick<Meeting, 'accountId' | 'title' | 'start' | 'end'>, events: readonly T[]): T | undefined {
  const hits = events.filter((e) => e.accountId === m.accountId && e.start === m.start && e.end === m.end && e.title === m.title);
  return hits.length === 1 && hits[0].canOpen === true ? hits[0] : undefined;
}

export interface NextHeading {
  text: string;
  amber: boolean;
  /** How the meeting after the hero sits against its end. */
  relation: 'apart' | 'back' | 'overlap';
}

/** An after-meeting starting from this long before to this long after the hero's end is back to back. */
export const BACK_TO_BACK_MS = 2 * MIN;

/**
 * "Next" in a call, "After this" before the hero starts. In amber: "Next, back to back" when the next meeting starts
 * from 2 minutes before to 2 minutes after the hero's end, and "Next, overlaps" when it starts earlier than that.
 */
export function nextHeading(hero: Pick<Meeting, 'start' | 'end'> | undefined, after: Pick<Meeting, 'start'> | undefined, inCall: boolean): NextHeading {
  if (hero && after) {
    const gap = Date.parse(after.start) - Date.parse(hero.end);
    if (Math.abs(gap) <= BACK_TO_BACK_MS) return { text: 'Next, back to back', amber: true, relation: 'back' };
    if (gap < 0) return { text: 'Next, overlaps', amber: true, relation: 'overlap' };
  }
  return { text: inCall ? 'Next' : 'After this', amber: false, relation: 'apart' };
}

/** The amber line under the heading when the next meeting is back to back or overlaps. */
export function relationLine(rel: NextHeading['relation']): string | null {
  return rel === 'back' ? 'Starts as this one ends' : rel === 'overlap' ? 'Starts before this one ends' : null;
}

export interface LeaveWords {
  text: string;
  /** Amber when the leave time is before the hero ends. */
  amber: boolean;
}

/**
 * "Leave by 11:40 AM"; in a call, ", 10 min after this" (minutes from the hero's end to the leave time) when that is 0 or
 * more, and "Leave by 11:40 AM, before this ends" in amber when it is earlier than the hero's end.
 */
export function leaveWords(leaveAt: number, hero: Pick<Meeting, 'end'> | undefined, inCall: boolean): LeaveWords {
  const base = `Leave by ${clockText(leaveAt)}`;
  if (!hero || !inCall) return { text: base, amber: false };
  const mins = Math.round((leaveAt - Date.parse(hero.end)) / MIN);
  return mins >= 0 ? { text: `${base}, ${mins} min after this`, amber: false } : { text: `${base}, before this ends`, amber: true };
}

/** True when the leave signal is for this meeting: the real start it names is this meeting's start. */
export function leaveIsFor(leave: LeaveSignal | null, m: Pick<Meeting, 'start'>): boolean {
  return leave !== null && Math.abs(leave.startsAt - Date.parse(m.start)) <= MIN;
}

/** The word on a person's card for how they replied. */
export function replyWord(reply: Reply): string {
  return { yes: 'Accepted', organizer: 'Organizer', maybe: 'Maybe', none: 'No reply', no: 'Declined' }[reply];
}

/** The mark on a person's initials: a tick, a question mark or a dash. */
export function replyMark(reply: Reply): { text: string; tone: 'yes' | 'maybe' | 'none' } {
  return reply === 'yes' || reply === 'organizer' ? { text: '\u2713', tone: 'yes' } : reply === 'maybe' ? { text: '?', tone: 'maybe' } : { text: '\u2013', tone: 'none' };
}

/** What a small key touches, for its colour: the invite (violet), people (mint), you (amber), the Teams app (cyan). */
export type KeyTint = 'invite' | 'people' | 'you' | 'teams';

/** What a working key of the deck does; `LiveKey` in `Hero.tsx` draws each. */
export type LiveKind = 'camera' | 'late' | 'dnd' | 'copy' | 'chat' | 'teams' | 'hand' | 'panel' | 'front';

/** A key of the deck: drawn dashed and dim with a tooltip when it has no `live` kind, a working key otherwise. */
export interface LaterKeySpec {
  label: string;
  /** A key icon name (`KEY_ICONS`), or `smile`. */
  icon: string;
  tint?: KeyTint;
  /** A key that works: drawn by `LiveKey` instead of as a dashed tile. */
  live?: LiveKind;
  /** The tooltip of a dashed key, when it is not "Not available yet". */
  tip?: string;
}

/** The tint of the Open invite key and of the "No join link" tile, which share the invite's colour. */
export const INVITE_TINT: KeyTint = 'invite';
export const NO_JOIN_LINK_LABEL = 'No join link';
export const CAMERA_CHECK_LABEL = 'Camera check';
export const CAMERA_CHECK_TIP = 'Opens the Camera app so you can check framing and light before the call';
export const CAMERA_CHECK_FAILED = 'Camera app not found';
/** How long the key says the Camera app was not found before it shows its label again. */
export const CAMERA_CHECK_NOTE_MS = 5000;

/** How long a key shows what happened ("Copied", or a failure word) before it shows its label again. */
export const KEY_NOTE_MS = 4000;

export const LATER_TIP = 'Not available yet';

export const COPY_JOIN_TIP = 'Copies the join link to the clipboard, with the dial-in number and conference ID when the invite has them. The page never sees the link.';
export const COPY_JOIN_NONE_TIP = 'The calendar gave this meeting no join link to copy';
export const COPIED = 'Copied';
export const COPY_FAILED = 'Could not copy';
export const OPEN_CHAT_TIP = "Opens this meeting's Teams chat in the Teams app";
export const TEAMS_ONLY_TIP = 'For Teams meetings. This meeting has no Teams join link.';
export const NO_CHAT = 'No Teams chat';
export const CHAT_FAILED = 'Could not open Teams';
export const OPEN_IN_TEAMS_TIP = "Opens the Teams app on this meeting's chat. Teams has no link to a meeting's details; Join opens the join screen.";
export const TEAMS_NOT_FOUND = 'Teams not found';
export const ZOOM_NOT_FOUND = 'Zoom not found';
export const NO_MEETING_CHAT_TIP = "This call has no calendar meeting, so the wall has no chat to open. Teams has no shortcut for the chat panel.";
export const REACTIONS_TIP = 'Teams has no keyboard shortcut for reactions, so the wall cannot send one';

/** The raise hand shortcut the library key sends. */
export const handShortcut = (kind: CallKind): string => (kind === 'zoom' ? 'Alt+Y' : 'Ctrl+Shift+K');
export const HAND_TIP = (kind: CallKind): string => `Sends ${handShortcut(kind)} to ${callWord(kind)}. The wall cannot see whether your hand is up.`;
export const PANEL_TIP = (kind: CallKind): string =>
  kind === 'zoom' ? 'Sends Alt+H to Zoom to open the chat panel.' : "Opens this meeting's Teams chat in the Teams app. Teams has no shortcut that opens the chat panel.";
export const FRONT_TIP = (kind: CallKind): string => `Brings the ${callWord(kind)} call window to the front`;

/** Positions 3 to 8 of the deck before a call; Join and Open invite hold positions 1 and 2. */
export const BEFORE_LATER: readonly LaterKeySpec[] = [
  { label: 'Copy join info', icon: 'copy', tint: 'invite', live: 'copy' },
  { label: 'Open chat', icon: 'chat', tint: 'people', live: 'chat' },
  { label: 'Running late', icon: 'timer', tint: 'people', live: 'late' },
  { label: 'Do Not Disturb', icon: 'moon', tint: 'you', live: 'dnd' },
  { label: CAMERA_CHECK_LABEL, icon: 'camera', tint: 'you', live: 'camera' },
  { label: 'Open in Teams', icon: 'window', tint: 'teams', live: 'teams' },
];

/**
 * Positions 5 to 8 of the deck in a call; Mute, Camera, Share and Leave hold positions 1 to 4. A call in the browser
 * takes no shortcuts, so all four stay dashed there.
 */
export function callLater(kind: CallKind): LaterKeySpec[] {
  const live = kind !== 'browser';
  return [
    { label: 'Raise hand', icon: 'hand', live: live ? 'hand' : undefined },
    { label: 'Reactions', icon: 'smile', tip: kind === 'teams' ? REACTIONS_TIP : undefined },
    { label: 'Chat panel', icon: 'chat', live: live ? 'panel' : undefined },
    { label: `Open in ${callWord(kind)}`, icon: 'window', live: live ? 'front' : undefined },
  ];
}
