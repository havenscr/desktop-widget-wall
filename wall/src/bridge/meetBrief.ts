import { invoke } from './tauri';

/**
 * Types and typed `invoke` wrappers for the meeting brief and the person actions (plumbing only: no screen uses them yet).
 * The native side (`wall2_meet/brief.rs`, `brief_token.rs`, `people.rs`) sends the helper one HMAC key, builds every link
 * itself and keeps it behind a key, so nothing here is ever a URL, an id, an address or a token.
 */

/** Fixed error words the brief commands reject with. */
export type BriefError = 'not-configured' | 'invalid-config' | 'not-set-up' | 'forbidden' | 'gone' | 'failed';

export type BriefState = 'ready' | 'building' | 'none';
export type MatchKind = 'client' | 'internal' | 'unknown' | 'mixed' | 'none';
/** One source's state; any word Rust does not know arrives as `failed`. */
export type SourceState = 'ok' | 'empty' | 'not-set-up' | 'failed';
export type ItemSource = 'crm' | 'mail' | 'chat' | 'note' | 'file';
/** Krisp notes open a krisp.ai link (https only), built and checked in Rust. */
export type ItemKind = 'note' | 'thread' | 'chat' | 'meeting' | 'file' | 'folder';

export interface BriefSources {
  crm: SourceState;
  mail: SourceState;
  chats: SourceState;
  notes: SourceState;
  files: SourceState;
}

export interface BriefCompany {
  name: string;
  lifecycle: string | null;
  owner: string | null;
  /** RFC 3339, or null. */
  lastActivity: string | null;
}

export interface BriefPerson {
  name: string;
  title: string | null;
  lastContact: string | null;
}

export interface BriefDeal {
  name: string;
  stage: string | null;
  /** `YYYY-MM-DD`, or null. */
  closeDate: string | null;
}

export interface BriefItem {
  id: string;
  source: ItemSource;
  kind: ItemKind;
  title: string;
  when: string | null;
  who: string | null;
  preview: string | null;
  actions: string[];
  recording: boolean;
  unverifiedSender: boolean;
  /** The client label (or a contact label) the item is grouped under; never an address. */
  group?: string | null;
  /** `b<read>-<n>` for `wall2_meet_brief_open` when Rust holds a link for the item; never the link. */
  openKey: string | null;
  /** Mail only (Meet v2): the stable thread id, `t` and 16 hex, for `readThread`. */
  thread?: string | null;
  /** Mail only (Meet v2): messages in the thread, 1 to 999. */
  messages?: number | null;
}

/** Meet v2: who the brief is about, from the CRM (never from mail signatures). */
export interface BriefHeader {
  name: string;
  role: string | null;
  company: string | null;
}

export type OpenItemOwner = 'you' | 'them' | 'both';
export type OpenItemStatus = 'ask' | 'review' | 'confirm' | 'owed' | 'done';

/** One thing to settle in the call. */
export interface OpenItem {
  title: string;
  detail: string | null;
  owner: OpenItemOwner | null;
  status: OpenItemStatus | null;
  statusLabel: string | null;
}

/** One step of where it stands. `when` is `YYYY-MM-DD`. */
export interface StandStep {
  step: string;
  state: 'done' | 'wait' | 'next';
  when: string | null;
}

export interface DigestFile {
  name: string;
  when: string | null;
}

/** The digest: why this call, what to settle, where it stands, files. Null when it is off or not built. */
export interface BriefDigest {
  why: string | null;
  whySource: 'calendly' | 'invite' | 'mail' | null;
  openItems: OpenItem[];
  stands: StandStep[];
  files: DigestFile[];
}

export interface BriefSeries {
  recurring: boolean;
  previousStart: string | null;
}

/** An accepted work meeting that overlaps this one. */
export interface BriefOverlap {
  title: string;
  start: string;
  end: string;
}

/** A suggested follow-up task (rendered by the follow-ups work; typed here). */
export interface FollowupSuggestion {
  id: string;
  title: string;
  dueWords: string | null;
  due: string | null;
  mine: boolean;
  source: 'krisp' | 'brief';
  quote: string | null;
}

export interface BriefFollowups {
  krisp: 'waiting' | 'ready' | 'none' | 'late';
  summary: string[];
  suggestions: FollowupSuggestion[];
}

/** While the brief builds: counts only. */
export interface BuildProgress {
  phase: 'mail' | 'notes' | 'summary';
  threads: number;
  messages: number;
}

/** What `wall2_meet_brief` answers. Caps: 8 people, 5 deals, 40 items, title 120, preview 200, 5 actions of 120. */
export interface BriefOut {
  state: BriefState;
  builtAt: string | null;
  start: string | null;
  stale: boolean;
  match: { kind: MatchKind; label: string | null };
  sources: BriefSources;
  company: BriefCompany | null;
  people: BriefPerson[];
  deals: BriefDeal[];
  items: BriefItem[];
  /** Meet v2: every field below is optional (an older helper or wall sends none). */
  header?: BriefHeader | null;
  digest?: BriefDigest | null;
  series?: BriefSeries | null;
  overlap?: BriefOverlap[];
  followups?: BriefFollowups | null;
  progress?: BuildProgress | null;
}

/** One message of a thread: plain text with its line breaks kept. */
export interface ThreadMessage {
  from: string;
  when: string | null;
  me: boolean;
  /** The message failed the helper's sender check (optional; missing means checked). */
  unverified?: boolean;
  text: string;
}

/** What `wall2_meet_brief_thread` answers: one thread, oldest first. */
export interface ThreadOut {
  subject: string;
  messages: ThreadMessage[];
}

/** What the token status commands answer: never the token, its length or any part of it. */
export interface BriefTokenStatus {
  set: boolean;
  unreadable: boolean;
}

export type PersonAction = 'copy' | 'email' | 'teams' | 'contact';

/** The brief for a meeting. `key` is the meeting key from the last `wall2_meet_next` read. */
/** `preview`: for a row that only shows a line of it; the native side then keeps no links for it. */
export const readBrief = (key: string, preview = false): Promise<BriefOut> => invoke<BriefOut>('wall2_meet_brief', preview ? { key, preview } : { key });

/** One whole thread of the meeting's brief. Rejects with a brief word, or `none` when the helper does not know it (an older helper). */
export const readThread = (key: string, thread: string): Promise<ThreadOut> => invoke<ThreadOut>('wall2_meet_brief_thread', { key, thread });

/** Open the link behind an item's `openKey` (checked again in Rust). */
export const openBriefItem = (openKey: string): Promise<void> => invoke<void>('wall2_meet_brief_open', { openKey });

export const briefTokenStatus = (): Promise<BriefTokenStatus> => invoke<BriefTokenStatus>('wall2_meet_brief_token_status');
export const setBriefToken = (value: string): Promise<void> => invoke<void>('wall2_meet_brief_token_set', { value });
export const clearBriefToken = (): Promise<void> => invoke<void>('wall2_meet_brief_token_clear');

/**
 * Copy the address, start an email, start a Teams chat or open the saved contact in classic Outlook for a listed person; `key` is
 * `Person.key`. Nothing is sent. `contact` is refused with `unavailable` unless `personContact` said `available` for that key.
 */
export const personAction = (key: string, action: PersonAction): Promise<void> => invoke<void>('wall2_meet_person_action', { key, action });

/** The one address Rust hands the page, for one person key, on a click. Never while On Air is live (`on-air`). */
export interface PersonAddress {
  address: string;
}

/** Fixed words `personAddress` can reject with: `on-air`, `gone` (no such key) and `invalid` (the stored address failed the check). */
export const personAddress = (key: string): Promise<PersonAddress> => invoke<PersonAddress>('wall2_meet_person_address', { key });

/** Tell Rust whether On Air is live, so it refuses `personAddress` (it also refuses on its own when the native recorder is on). */
export const setOnAirLive = (live: boolean): Promise<void> => invoke<void>('wall2_meet_set_on_air', { live });

/** Whether "Open contact card" is offered: one saved contact for the person and classic Outlook usable and selected. */
export interface PersonContact {
  available: boolean;
}

/** Asked when a card opens; Rust answers from its own lookup and holds the answer for the life of that read. */
export const personContact = (key: string): Promise<PersonContact> => invoke<PersonContact>('wall2_meet_person_contact', { key });

/** Fixed words `askBrief` can reject with. */
export type AskError = 'not-ready' | 'busy' | 'limit' | 'day-limit' | 'refused' | 'model-off' | 'ask-off' | 'limit-store' | 'forbidden' | 'failed' | 'not-set-up' | 'not-configured' | 'invalid-config' | 'gone';
export type AskModel = 'Sonnet' | 'Opus' | 'Claude';
export type AskState = 'off' | 'ready' | 'busy' | 'failing';

export interface AskTurn {
  q: string;
  a: string;
}

/** The answer to one question: plain text, at most 1200 characters, never markup. */
export interface AskAnswer {
  a: string;
  model: AskModel;
}

/** What `wall2_meet_brief_health` answers: two fixed words and nothing else. */
export interface BriefHealth {
  ask: { state: AskState; name: AskModel };
}

/** Ask one question about the meeting's brief. Content leaves the box only when this is called (the Enter key). */
export const askBrief = (key: string, q: string, turns: AskTurn[]): Promise<AskAnswer> => invoke<AskAnswer>('wall2_meet_brief_ask', { key, q, turns });

/** The box's ask status; never calls the model. */
export const briefHealth = (): Promise<BriefHealth> => invoke<BriefHealth>('wall2_meet_brief_health');
