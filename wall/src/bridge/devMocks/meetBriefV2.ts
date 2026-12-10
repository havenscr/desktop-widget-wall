import type { BriefItem, BriefOut, ThreadOut } from '../meetBrief';

/**
 * Meet v2 brief answers for the dev wall and the gallery: a client call with a digest, a partner call, a recurring client
 * series, an internal series, and a brief still building. Every name, company, subject and line here is invented.
 */

const sources = (s: Partial<BriefOut['sources']> = {}): BriefOut['sources'] => ({ crm: 'ok', mail: 'ok', chats: 'ok', notes: 'ok', files: 'ok', ...s });

const mail = (id: string, n: number, title: string, when: string, who: string, preview: string, thread: string, messages: number): BriefItem => ({
  id,
  source: 'mail',
  kind: 'thread',
  title,
  when,
  who,
  preview,
  actions: [],
  recording: false,
  unverifiedSender: false,
  openKey: `b9-${n}`,
  thread,
  messages,
});

const base = (over: Partial<BriefOut>): BriefOut => ({
  state: 'ready',
  builtAt: '2026-12-09T15:00:00Z',
  start: '2026-12-09T18:30:00Z',
  stale: false,
  match: { kind: 'client', label: 'Lakeshore Ceramics' },
  sources: sources(),
  company: { name: 'Lakeshore Ceramics', lifecycle: 'Customer', owner: null, lastActivity: '2026-12-07T17:00:00Z' },
  people: [{ name: 'Jordan Ashby', title: 'Finance Director', lastContact: '2026-12-07T17:00:00Z' }],
  deals: [],
  items: [],
  ...over,
});

export const T1 = 't1a2b3c4d5e6f7081';
export const T2 = 't2b3c4d5e6f708192';
export const T3 = 't3c4d5e6f708192a3';
export const T4 = 't4d5e6f708192a3b4';

/** Step 1: a client call with the digest (why, settle today, where it stands, threads). */
export const V2_CLIENT: BriefOut = base({
  header: { name: 'Jordan Ashby', role: 'Finance Director', company: 'Lakeshore Ceramics' },
  deals: [{ name: 'Kiln dashboard', stage: 'Proposal sent', closeDate: '2026-12-20' }],
  digest: {
    why: 'to agree the kiln schedule dashboard scope and who owns the glaze cost numbers before the January order',
    whySource: 'calendly',
    openItems: [
      { title: 'Glaze cost source', detail: 'Do the glaze costs come from the supplier sheet or the stock system?', owner: 'them', status: 'ask', statusLabel: 'Ask them' },
      { title: 'Kiln log export', detail: 'A weekly export with the firing temperatures, one row per load', owner: 'both', status: 'review', statusLabel: 'Review sample' },
      { title: 'Shift view', detail: 'Keep the shift view for the night crew, or fold it into the daily page', owner: 'them', status: 'confirm', statusLabel: 'Confirm scope' },
      { title: 'Studio screens', detail: 'Two wall screens in the glazing room need a large-text layout', owner: 'them', status: 'confirm', statusLabel: 'Confirm screens' },
    ],
    stands: [
      { step: 'Site visit', state: 'done', when: '2026-11-03' },
      { step: 'Quote accepted', state: 'done', when: '2026-11-16' },
      { step: 'Sample kiln logs received', state: 'done', when: '2026-12-01' },
      { step: 'Stock system access from their IT', state: 'wait', when: null },
      { step: 'First dashboard draft', state: 'next', when: null },
    ],
    files: [],
  },
  series: { recurring: false, previousStart: null },
  overlap: [],
  items: [
    mail('v1', 0, 'Kiln schedule dashboard', '2026-12-04T17:10:00Z', 'Jordan Ashby', 'Sample logs attached; the stock system login is still with IT.', T1, 12),
    mail('v2', 1, 'Glazing room screens', '2026-12-02T16:00:00Z', 'Jordan Ashby', 'Photos of the two screens and where they hang.', T2, 3),
  ],
});

/** Step 5: a partner call: their questions to answer, a thing you owe, threads and who is coming. */
export const V2_PARTNER: BriefOut = base({
  match: { kind: 'client', label: 'Brightwater Tools' },
  company: { name: 'Brightwater Tools', lifecycle: 'Partner', owner: null, lastActivity: '2026-11-26T09:00:00Z' },
  people: [{ name: 'Ines Marlow', title: 'Product Lead', lastContact: '2026-11-26T09:00:00Z' }],
  header: { name: 'Ines Marlow', role: 'Product Lead', company: 'Brightwater Tools' },
  digest: {
    why: 'to plan the joint workshop for spring and split the sessions between both teams',
    whySource: 'mail',
    openItems: [
      { title: 'Which cities for the spring dates?', detail: null, owner: 'them', status: 'ask', statusLabel: 'Answer' },
      { title: 'Half day or full day?', detail: null, owner: 'them', status: 'ask', statusLabel: 'Answer' },
      { title: 'Who runs the hands-on lab?', detail: null, owner: 'them', status: 'ask', statusLabel: 'Decide' },
      { title: 'Pricing for early sign-ups', detail: null, owner: 'them', status: 'ask', statusLabel: 'Answer' },
      { title: 'The draft agenda', detail: 'promised in the last thread', owner: 'you', status: 'owed', statusLabel: null },
    ],
    stands: [],
    files: [],
  },
  series: { recurring: false, previousStart: null },
  overlap: [
    { title: 'Harbor weekly session', start: '2026-12-10T16:30:00Z', end: '2026-12-10T17:30:00Z' },
    { title: 'Supplier town hall', start: '2026-12-10T16:00:00Z', end: '2026-12-10T17:00:00Z' },
  ],
  items: [
    mail('p1', 0, 'Spring workshop plan', '2026-12-03T09:00:00Z', 'Ines Marlow', 'Thursday works; my questions are below.', T3, 7),
    mail('p2', 1, 'Venue shortlist', '2026-12-08T16:36:00Z', 'Ines Marlow', 'Three venues, with their room sizes.', T4, 2),
  ],
});

/** Step 6: a recurring client series: since last session, still open, threads and a file. */
export const V2_SERIES: BriefOut = base({
  match: { kind: 'client', label: 'Harbor Freightworks' },
  company: { name: 'Harbor Freightworks', lifecycle: 'Customer', owner: null, lastActivity: '2026-12-07T17:00:00Z' },
  people: [{ name: 'Lee Okafor', title: 'Program Manager', lastContact: '2026-12-07T17:00:00Z' }],
  header: { name: 'Lee Okafor', role: 'Program Manager', company: 'Harbor Freightworks' },
  digest: {
    why: null,
    whySource: null,
    openItems: [
      { title: 'Route planner for the new depot', detail: null, owner: 'them', status: 'ask', statusLabel: 'Their call' },
      { title: 'Fuel card data: daily or weekly', detail: null, owner: 'both', status: 'confirm', statusLabel: 'Decide' },
      { title: 'Driver app sign-in for the pilot', detail: null, owner: 'them', status: 'ask', statusLabel: 'Their IT' },
    ],
    stands: [],
    files: [{ name: 'Depot pilot checklist.xlsx', when: '2026-12-01T18:00:00Z' }],
  },
  series: { recurring: true, previousStart: '2026-12-03T16:30:00Z' },
  overlap: [{ title: 'Model checker add-on', start: '2026-12-10T16:30:00Z', end: '2026-12-10T17:00:00Z' }],
  items: [
    mail('s1', 0, 'Depot pilot week one', '2026-12-07T17:00:00Z', 'Lee Okafor', 'Eight drivers on the pilot; two late loads, both traced to the old routes.', T1, 3),
    mail('s2', 1, 'Fuel card numbers', '2026-12-05T15:00:00Z', 'Lee Okafor', 'The card provider can send a daily file from January.', T2, 2),
    mail('s3', 2, 'Pilot checklist', '2026-12-01T15:00:00Z', 'Lee Okafor', 'The checklist has every depot step in order.', T3, 5),
  ],
});

/** Step 7: an internal series: since last week, no notes, threads with the one colleague. */
export const V2_INTERNAL: BriefOut = base({
  match: { kind: 'internal', label: null },
  company: null,
  people: [],
  header: null,
  digest: { why: null, whySource: null, openItems: [], stands: [], files: [] },
  series: { recurring: true, previousStart: '2026-12-02T17:00:00Z' },
  overlap: [],
  items: [
    mail('n1', 0, 'Newsletter for January', '2026-12-08T18:00:00Z', 'Sam Porter', 'Three topics picked; the draft is due Friday.', T1, 1),
    mail('n2', 1, 'Lead list cleanup', '2026-12-04T18:00:00Z', 'Sam Porter', 'Forty old leads marked to archive; the rest get a short note.', T2, 4),
  ],
});

/** Step 9: the brief is still being built: the header and the counts only. */
export const V2_BUILDING: BriefOut = base({
  state: 'building',
  header: { name: 'Jordan Ashby', role: null, company: 'Lakeshore Ceramics' },
  progress: { phase: 'mail', threads: 2, messages: 17 },
  items: [],
});

const MSG = (from: string, when: string, me: boolean, text: string) => ({ from, when, me, text });

/** The whole thread behind every v2 mail row (invented). */
export const V2_THREAD: ThreadOut = {
  subject: 'Kiln schedule dashboard',
  messages: [
    MSG('Jordan Ashby', '2026-11-03T16:00:00Z', false, 'Thanks for coming out to the studio. Could you send a quote for the kiln schedule dashboard?'),
    MSG('You', '2026-11-04T18:00:00Z', true, 'Quote attached. Part one is the firing schedule; part two adds glaze costs.\n\nHappy to change the split.'),
    MSG('Jordan Ashby', '2026-12-01T21:51:00Z', false, 'Sample kiln logs attached. A few notes:\n\n1. Each load has its own row.\n2. Temperatures are logged every ten minutes.\n3. The night crew uses the shift view a lot.\n\nIT is still setting up your stock system login.'),
    MSG('You', '2026-12-04T17:10:00Z', true, 'Got the logs, thanks. Looking forward to the call on the 9th.'),
  ],
};
