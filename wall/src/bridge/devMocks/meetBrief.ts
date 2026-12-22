import type { AskAnswer, BriefHealth, BriefOut, BriefTokenStatus } from '../meetBrief';
import { V2_BUILDING, V2_CLIENT, V2_INTERNAL, V2_PARTNER, V2_SERIES, V2_THREAD } from './meetBriefV2';
import { mocks } from '../tauri';

/**
 * Invented answers for the brief commands (the Meet island reads them). Every name, company and domain here is
 * made up. Three meetings: a client with history, a brand-new contact with every source empty or not set up, and a mixed
 * invite. Nothing in them is a URL, an id or an address.
 */

/** The one invented person key with a saved contact. Every other key has none. */
const CONTACT_KEY = 'p1-0';

/** The dev preview says On Air is live when the page is opened with `?onairlive=1`. */
const onAirLive = (): boolean => {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('onairlive') === '1';
  } catch {
    return false;
  }
};

const sources = (s: Partial<BriefOut['sources']>): BriefOut['sources'] => ({ crm: 'empty', mail: 'empty', chats: 'empty', notes: 'empty', files: 'empty', ...s });

export const BRIEF_CLIENT: BriefOut = {
  state: 'ready',
  builtAt: '2026-11-12T16:55:00Z',
  start: '2026-11-12T17:00:00Z',
  stale: false,
  match: { kind: 'client', label: 'Northwind Outfitters' },
  sources: sources({ crm: 'ok', mail: 'ok', chats: 'ok', notes: 'ok', files: 'ok' }),
  company: { name: 'Northwind Outfitters', lifecycle: 'Customer', owner: 'Marcus Veld', lastActivity: '2026-11-10T09:00:00Z' },
  people: [
    { name: 'Priya Calder', title: 'Head of Operations', lastContact: '2026-11-10T09:00:00Z' },
    { name: 'Tomas Reyes', title: 'Finance Lead', lastContact: '2026-10-21T14:30:00Z' },
  ],
  deals: [{ name: 'Annual renewal', stage: 'Proposal sent', closeDate: '2026-12-15' }],
  items: [
    {
      id: 'i1',
      source: 'mail',
      kind: 'thread',
      title: 'Re: renewal terms for next year',
      when: '2026-11-11T10:00:00Z',
      who: 'Priya Calder',
      preview: 'Happy to go ahead if the support hours stay the same. Can you send the revised quote?',
      actions: ['Send the revised quote'],
      recording: false,
      unverifiedSender: false,
      openKey: 'b1-0',
    },
    {
      id: 'i2',
      source: 'note',
      kind: 'meeting',
      title: 'Quarterly check-in',
      when: '2026-09-18T15:00:00Z',
      who: 'Marcus Veld',
      preview: 'Reporting is stable; they want a dashboard refresh in Q1.',
      actions: ['Scope the Q1 dashboard refresh', 'Share the usage summary'],
      recording: true,
      unverifiedSender: false,
      openKey: null,
    },
    {
      id: 'i3',
      source: 'crm',
      kind: 'note',
      title: 'Call: pricing questions',
      when: '2026-10-21T14:30:00Z',
      who: 'Marcus Veld',
      preview: null,
      actions: [],
      recording: false,
      unverifiedSender: false,
      openKey: 'b1-1',
    },
  ],
};

/** The brief of a meeting picked from the Today list (a day key, `d...`): a different client, so a pick shows in dev. */
export const BRIEF_DAY_PICK: BriefOut = {
  ...BRIEF_CLIENT,
  match: { kind: 'client', label: 'Contoso Logistics' },
  company: { name: 'Contoso Logistics', lifecycle: 'Opportunity', owner: 'Marcus Veld', lastActivity: '2026-11-09T09:00:00Z' },
  people: [{ name: 'Dana Whitfield', title: 'Fleet Manager', lastContact: '2026-11-09T09:00:00Z' }],
  deals: [{ name: 'Depot tracking pilot', stage: 'Discovery', closeDate: '2027-01-20' }],
  items: BRIEF_CLIENT.items.slice(0, 1).map((i) => ({ ...i, id: 'j1', title: 'Depot list and last month report', who: 'Dana Whitfield' })),
};

export const BRIEF_NEW_CONTACT: BriefOut = {
  state: 'ready',
  builtAt: '2026-11-12T16:55:00Z',
  start: '2026-11-12T19:00:00Z',
  stale: false,
  match: { kind: 'unknown', label: null },
  sources: sources({ crm: 'empty', mail: 'empty', chats: 'not-set-up', notes: 'not-set-up', files: 'empty' }),
  company: null,
  people: [],
  deals: [],
  items: [],
};

export const BRIEF_MIXED: BriefOut = {
  state: 'none',
  builtAt: '2026-11-12T16:55:00Z',
  start: '2026-11-12T21:00:00Z',
  stale: false,
  match: { kind: 'mixed', label: null },
  sources: sources({ crm: 'not-set-up', mail: 'not-set-up', chats: 'not-set-up', notes: 'not-set-up', files: 'not-set-up' }),
  company: null,
  people: [],
  deals: [],
  items: [],
};

/** A known client and nothing on file yet: Teams is not signed in. */
export const BRIEF_EMPTY: BriefOut = { ...BRIEF_NEW_CONTACT, match: { kind: 'client', label: 'Northwind Outfitters' }, sources: sources({ chats: 'not-set-up' }) };

export const BRIEF_BUILDING: BriefOut = { ...BRIEF_NEW_CONTACT, state: 'building' };

const KINDS: [BriefOut['items'][number]['source'], BriefOut['items'][number]['kind']][] = [['mail', 'thread'], ['chat', 'chat'], ['file', 'file'], ['file', 'folder'], ['crm', 'note'], ['note', 'meeting']];

/** Ten items, one with a 120 character title (the cap), for the 7 row limit and the ellipsis. */
export const BRIEF_MANY: BriefOut = {
  ...BRIEF_CLIENT,
  items: Array.from({ length: 10 }, (_, i) => ({
    ...BRIEF_CLIENT.items[i % BRIEF_CLIENT.items.length],
    id: `m${i}`,
    source: KINDS[i % KINDS.length][0],
    kind: KINDS[i % KINDS.length][1],
    title: i === 1 ? 'Re: the revised support hours, the renewal quote, the dashboard refresh scope and who signs off on each part before the end of the year' : `Item ${i + 1}: notes from the renewal talks`,
    unverifiedSender: i === 2,
    openKey: i % 2 === 0 ? `b1-${i}` : null,
  })),
};

/** A mixed meeting: two companies and two items that belong to neither. Items arrive interleaved, as the helper may send them. */
export const BRIEF_GROUPED: BriefOut = {
  ...BRIEF_CLIENT,
  match: { kind: 'mixed', label: null },
  items: [
    { ...BRIEF_CLIENT.items[0], id: 'g1', group: 'Northwind Outfitters' },
    { ...BRIEF_CLIENT.items[1], id: 'g2', title: 'Kickoff notes', group: 'Contoso Freight' },
    { ...BRIEF_CLIENT.items[2], id: 'g3', title: 'Call: pricing questions', group: 'Northwind Outfitters', openKey: null },
    { ...BRIEF_CLIENT.items[0], id: 'g4', title: 'Re: delivery schedule', who: 'Dana Whitlock', group: 'Contoso Freight', openKey: null },
    { ...BRIEF_CLIENT.items[1], id: 'g5', title: 'Intro call', group: null, openKey: null },
  ],
};

/** Nine items, each in its own company: the headers eat the room, so the feed shows fewer rows and counts the rest. */
export const BRIEF_MANY_GROUPS: BriefOut = {
  ...BRIEF_CLIENT,
  match: { kind: 'mixed', label: null },
  items: Array.from({ length: 9 }, (_, i) => ({ ...BRIEF_CLIENT.items[i % 3], id: `x${i}`, title: `Item ${i + 1}: notes from the talks`, group: `Company ${i + 1}`, openKey: null })),
};

/** A team meeting: no CRM match, chat and file items only. */
export const BRIEF_TEAM: BriefOut = {
  ...BRIEF_CLIENT,
  match: { kind: 'internal', label: 'Platform team' },
  sources: sources({ crm: 'empty', mail: 'ok', chats: 'ok', notes: 'ok', files: 'ok' }),
  company: null,
  people: [],
  deals: [],
  items: [
    { ...BRIEF_CLIENT.items[1], id: 't1', title: 'Design review with the platform team', preview: 'Three sizing options. Agreed to test option B first. Casey owns the load test plan.', actions: ['Write the load test plan', 'Book the follow-up review'] },
    { ...BRIEF_CLIENT.items[0], id: 't2', source: 'chat', kind: 'chat', title: 'Summary is in the channel', who: 'Casey Rowe', openKey: null },
    { ...BRIEF_CLIENT.items[0], id: 't3', source: 'file', kind: 'file', title: 'Sizing options one-pager.docx', who: 'Casey Rowe', openKey: null },
  ],
};

/** A client whose mail could not be read: the mail items are missing and the source says failed. */
export const BRIEF_MAIL_FAILED: BriefOut = {
  ...BRIEF_CLIENT,
  sources: sources({ crm: 'ok', mail: 'failed', chats: 'ok', notes: 'ok', files: 'ok' }),
  items: BRIEF_CLIENT.items.filter((i) => i.source !== 'mail'),
};

/** `?brief=v2|v2partner|v2series|v2internal|v2building|v2personal|ready|empty|building|off|forbidden|failed|many|grouped|manygroups|team|new|mixed|mailfail|blocked` picks the answer for every meeting; the default is `off`. */
const briefMode = (): string => {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('brief') ?? 'off';
  } catch {
    return 'off';
  }
};

/** `?token=off` starts with no brief key saved; the default is a saved key. */
const tokenOff = (): boolean => {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('token') === 'off';
  } catch {
    return false;
  }
};

/** `?ask=ok|slow|busy|off|limit|refused|failing` picks the ask box's answer; the default is `off`. */
const askMode = (): string => {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('ask') ?? 'off';
  } catch {
    return 'off';
  }
};

/** Invented text only. Two lines, so the panel shows a real answer shape. */
export const ASK_ANSWER: AskAnswer = {
  a: 'Priya wrote on Nov 11 that she is happy to go ahead if the support hours stay the same, and asked for a revised quote. The brief does not say what the current hours are.',
  model: 'Sonnet',
};

const ASK_HEALTH: Record<string, BriefHealth['ask']> = {
  ok: { state: 'ready', name: 'Sonnet' },
  slow: { state: 'ready', name: 'Sonnet' },
  limit: { state: 'ready', name: 'Sonnet' },
  refused: { state: 'ready', name: 'Sonnet' },
  busy: { state: 'busy', name: 'Sonnet' },
  failing: { state: 'failing', name: 'Claude' },
};

/** The next day card's first meeting: a reason, and nothing left to settle. */
const AHEAD_FIRST: BriefOut = { ...V2_CLIENT, digest: { ...V2_CLIENT.digest!, why: 'to pick the spring dates and who runs the lab, and to read the draft agenda from the last thread', openItems: [] } };

export function registerMeetBriefMocks(): void {
  mocks.set('wall2_meet_brief_health', () => ({ ask: ASK_HEALTH[askMode()] ?? { state: 'off', name: 'Claude' } }));
  mocks.set('wall2_meet_brief_ask', async (args) => {
    if (typeof args?.key !== 'string' || args.key === '') throw 'gone';
    if (typeof args.q !== 'string' || args.q.trim() === '') throw 'failed';
    switch (askMode()) {
      case 'ok':
        return ASK_ANSWER;
      case 'slow':
        // Never answers inside a screenshot: the panel stays on "Asking".
        await new Promise((resolve) => setTimeout(resolve, 600_000));
        return ASK_ANSWER;
      case 'busy':
        throw 'busy';
      case 'limit':
        throw 'limit';
      case 'refused':
        throw 'refused';
      case 'failing':
        throw 'model-off';
      default:
        throw 'ask-off';
    }
  });
  let token: BriefTokenStatus = { set: !tokenOff(), unreadable: false };
  mocks.set('wall2_meet_brief_token_status', () => ({ ...token }));
  mocks.set('wall2_meet_brief_token_set', (args) => {
    const value = typeof args?.value === 'string' ? args.value.trim() : '';
    if (!/^[\x21-\x7e]{1,256}$/.test(value)) throw 'invalid';
    token = { set: true, unreadable: false };
  });
  mocks.set('wall2_meet_brief_token_clear', () => {
    token = { set: false, unreadable: false };
  });
  mocks.set('wall2_meet_brief', (args) => {
    if (typeof args?.key !== 'string' || args.key === '') throw 'gone';
    if (!token.set) throw 'not-set-up';
    switch (briefMode()) {
      case 'ready':
        return args.key.startsWith('d') ? BRIEF_DAY_PICK : BRIEF_CLIENT;
      case 'v2':
        return V2_CLIENT;
      case 'v2partner':
        return V2_PARTNER;
      case 'v2series':
        return V2_SERIES;
      case 'v2internal':
        return V2_INTERNAL;
      case 'ahead':
        // The next day card: the first two meetings have a ready brief, the third two open items, the rest nothing on file.
        if (args.key.endsWith('-0')) return AHEAD_FIRST;
        if (args.key.endsWith('-1')) return { ...AHEAD_FIRST, digest: { ...AHEAD_FIRST.digest!, why: 'to walk the new team through the first week' } };
        return args.key.endsWith('-2') ? { ...V2_CLIENT, digest: { ...V2_CLIENT.digest!, openItems: V2_CLIENT.digest!.openItems.slice(0, 2) } } : BRIEF_EMPTY;
      case 'v2building':
        return V2_BUILDING;
      case 'v2personal':
        // The meeting on screen has nothing on file; the next one is the partner call.
        return args.key.endsWith('-0') ? BRIEF_EMPTY : V2_PARTNER;
      case 'team':
        return BRIEF_TEAM;
      case 'new':
        return BRIEF_NEW_CONTACT;
      case 'mixed':
        return BRIEF_MIXED;
      case 'mailfail':
        return BRIEF_MAIL_FAILED;
      case 'blocked':
        return args.key.endsWith('-0') ? BRIEF_EMPTY : BRIEF_CLIENT;
      case 'many':
        return BRIEF_MANY;
      case 'manygroups':
        return BRIEF_MANY_GROUPS;
      case 'grouped':
        return BRIEF_GROUPED;
      case 'empty':
        return BRIEF_EMPTY;
      case 'building':
        return BRIEF_BUILDING;
      case 'forbidden':
        throw 'forbidden';
      case 'failed':
        throw 'failed';
      default:
        throw 'not-configured';
    }
  });
  mocks.set('wall2_meet_brief_open', () => undefined);
  // `?thread=none` answers like an older helper (404), so the reader keeps the preview.
  mocks.set('wall2_meet_brief_thread', (args) => {
    if (typeof args?.thread !== 'string' || !/^t[0-9a-f]{16}$/.test(args.thread)) throw 'gone';
    if (new URLSearchParams(globalThis.location?.search ?? '').get('thread') === 'none') throw 'none';
    return V2_THREAD;
  });
  mocks.set('wall2_meet_person_action', (args) => {
    if (typeof args?.key !== 'string' || !/^p\d+-\d+$/.test(args.key)) throw 'gone';
    if (!['copy', 'email', 'teams', 'contact'].includes(String(args.action))) throw 'failed';
    if (args.action === 'contact' && args.key !== CONTACT_KEY) throw 'unavailable';
  });
  mocks.set('wall2_meet_person_address', (args) => {
    if (onAirLive()) throw 'on-air';
    if (typeof args?.key !== 'string' || !/^p\d+-\d+$/.test(args.key)) throw 'gone';
    return { address: 'priya.calder@contoso.example' };
  });
  mocks.set('wall2_meet_set_on_air', () => undefined);
  mocks.set('wall2_meet_person_contact', (args) => {
    if (typeof args?.key !== 'string' || !/^p\d+-\d+$/.test(args.key)) throw 'gone';
    return { available: args.key === CONTACT_KEY };
  });
}
