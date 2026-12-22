import { knob, longOr } from './long';
import { reviewNow } from '../../ui/reviewClock';
import type { Meeting, MeetingDetails, Person, Reply } from '../../meet/model';
import { useFollowups } from '../../meet/followupsStore';
import { mocks } from '../tauri';

/** An invented series tag (as Rust's `series_tag` makes it): the next read and the day feed give a recurring meeting the same one. */
const WEEKLY_SERIES = 's0f1e2d3c4b5a6978';

const STALE_ACCOUNTS = [
  { id: 'work', label: 'Work', state: 'unavailable', reason: 'graph-503-UnknownError' },
  { id: 'second', label: 'Second', state: 'unavailable', reason: 'graph-503-UnknownError' },
];

let personSeq = 0;
/** An invented person; the key is opaque, as Rust gives it. A person with no address has none. */
const p = (name: string, reply: Reply, key: string | null = `p1-${personSeq++}`): Person => ({ name, reply, key });

/** Invented people and invite words for the Meet layout's mock meetings. Nothing here is real. */
export const MOCK_DETAILS: Record<'known' | 'new' | 'heavy', MeetingDetails> = {
  known: {
    calledBy: 'Casey Rowe',
    people: [p('Casey Rowe', 'organizer'), p('Dana Whitfield', 'yes'), p('Eli Navarro', 'yes'), p('Robin Okafor', 'yes', null), p('Tariq Lindgren', 'maybe'), p('Noor Haddad', 'none')],
    peopleMore: 0,
    invite: 'Walk through the three sizing options, then agree who owns each next step. Please read the one-page summary before we start.',
  },
  new: {
    calledBy: 'Jordan Vale',
    people: [p('Jordan Vale', 'organizer'), p('Sasha Brandt', 'yes'), p('Rene Okoye', 'none')],
    peopleMore: 0,
    invite:
      'Thanks for making time. We track late deliveries in spreadsheets today and want one view of them. Could you walk us through how you would start, and what you would need from us? A list of our depots and last month\u2019s report are attached.',
  },
  heavy: {
    calledBy: 'Parker Lund',
    people: [
      p('Parker Lund', 'organizer'),
      p('Mira Castellanos', 'yes'),
      p('Owen Dubois', 'yes'),
      p('Ines Falk', 'yes'),
      p('Kofi Mensah', 'yes'),
      p('Lena Ostrov', 'maybe'),
      p('Hugo Beltran', 'yes'),
      p('Yara Nasser', 'yes'),
      p('Felix Aaberg', 'maybe'),
      p('Sana Qureshi', 'none'),
      p('Tomas Reyes', 'no'),
      p('Ada Lindqvist', 'yes'),
    ],
    peopleMore: 2,
    invite: 'Onboarding delays first, then billing questions, then the renewal timeline and who owns each. Bring the access plan even if it is a draft.',
  },
};

/** The 25 Outlook preset colour names, in token order (the same names the wall's tone table uses). */
const TONE_COLOURS = ['Red', 'Orange', 'Brown', 'Yellow', 'Green', 'Teal', 'Olive', 'Blue', 'Purple', 'Cranberry', 'Steel', 'DarkSteel', 'Gray', 'DarkGray', 'Black', 'DarkRed', 'DarkOrange', 'DarkBrown', 'DarkYellow', 'DarkGreen', 'DarkTeal', 'DarkOlive', 'DarkBlue', 'DarkPurple', 'DarkCranberry'];

/** A day with five invented categories and one event with none (`?meet=cats`). */
function catsDay(day: (hour: number, mins: number) => string) {
  const e = (key: string, title: string, a: [number, number], b: [number, number], category?: { name: string; tone: string }, canJoin = false) => ({
    key, accountId: 'work', title, start: day(...a), end: day(...b), canJoin, canOpen: true, isLive: false, ...(category ? { category } : {}),
  });
  return [
    e('d1-c0', 'Standup', [9, 0], [9, 30], { name: 'Sample team', tone: 'preset7' }, true),
    e('d1-c1', 'Design review', [10, 0], [11, 15], { name: 'Sample projects', tone: 'preset0' }, true),
    e('d1-c2', 'Lunch with Sam', [12, 0], [13, 0], { name: 'Sample personal', tone: 'preset4' }),
    e('d1-c3', 'Customer call', [13, 30], [14, 30], { name: 'Sample clients', tone: 'preset1' }, true),
    e('d1-c4', 'Planning', [15, 0], [16, 0], { name: 'Sample admin', tone: 'preset8' }),
    e('d1-c5', 'Inbox time', [16, 30], [17, 15]),
  ];
}

/** Plain and coloured side by side (`?meet=catsplain`): past, joinable and a livestream with a category. */
function catsPlainDay(day: (hour: number, mins: number) => string) {
  const e = (key: string, title: string, a: [number, number], b: [number, number], category?: { name: string; tone: string }, canJoin = false, isLive = false) => ({
    key, accountId: 'work', title, start: day(...a), end: day(...b), canJoin, canOpen: true, isLive, ...(category ? { category } : {}),
  });
  return [
    e('d1-p0', 'Morning sync', [8, 0], [8, 45]),
    e('d1-p1', 'Standup', [9, 0], [9, 45], { name: 'Sample team', tone: 'preset7' }),
    e('d1-p2', 'Vendor call', [10, 30], [11, 30], undefined, true),
    e('d1-p3', 'Design review', [12, 0], [13, 0], { name: 'Sample projects', tone: 'preset0' }, true),
    e('d1-p4', 'Livestream: weekly build', [14, 0], [15, 0], { name: 'Sample shows', tone: 'preset4' }, false, true),
    e('d1-p5', 'Inbox time', [16, 0], [16, 45]),
  ];
}

/** Short events back to back, one under way, and a short livestream with a category (`?meet=catsshort`). */
function catsShortDay(day: (hour: number, mins: number) => string) {
  const e = (key: string, title: string, a: [number, number], b: [number, number], category?: { name: string; tone: string }, canJoin = false, isLive = false) => ({
    key, accountId: 'work', title, start: day(...a), end: day(...b), canJoin, canOpen: true, isLive, ...(category ? { category } : {}),
  });
  return [
    e('d1-s0', 'Design review', [10, 0], [11, 15], { name: 'Sample projects', tone: 'preset0' }, true),
    e('d1-s1', 'Quick check', [14, 0], [14, 15], { name: 'Sample team', tone: 'preset7' }, true),
    e('d1-s2', 'Vendor call', [14, 15], [15, 0], undefined, true),
    e('d1-s3', 'Livestream: short', [15, 0], [15, 20], { name: 'Sample shows', tone: 'preset4' }, false, true),
    e('d1-s4', 'Wrap up', [15, 20], [16, 0], { name: 'Sample admin', tone: 'preset8' }),
  ];
}

/** Short livestreams with long titles, alone on the track, with and without a category (`?meet=livesides`). */
function liveSidesDay(day: (hour: number, mins: number) => string) {
  const e = (key: string, title: string, a: [number, number], b: [number, number], category?: { name: string; tone: string }) => ({
    key, accountId: 'work', title, start: day(...a), end: day(...b), canJoin: false, canOpen: true, isLive: true, ...(category ? { category } : {}),
  });
  return [
    e('d1-l0', 'Livestream: weekly build', [9, 0], [9, 20]),
    e('d1-l1', 'Livestream: Q and A', [12, 0], [12, 20], { name: 'Sample shows', tone: 'preset4' }),
    e('d1-l2', 'Livestream: wrap up', [15, 0], [15, 20]),
    // A narrow chip that is no livestream: its long title sits beside it in full.
    { key: 'd1-l3', accountId: 'work', title: 'Quick sync about the quarterly planning numbers', start: day(18, 0), end: day(18, 15), canJoin: false, canOpen: false, isLive: false },
  ];
}

/** Two pairs of overlapping 15 minute chips (Home draws two lanes), each with a long title wanting to be written beside its chip (`?meet=stacked`). */
function stackedDay(day: (hour: number, mins: number) => string) {
  const e = (key: string, title: string, a: [number, number], b: [number, number]) => ({
    key, accountId: 'work', title, start: day(...a), end: day(...b), canJoin: false, canOpen: false, isLive: false,
  });
  return [
    e('d1-s0', 'Standup with the platform team', [12, 0], [12, 15]),
    e('d1-s1', 'Quick sync about the planning numbers', [12, 5], [12, 20]),
    e('d1-s2', 'Retro for the release', [16, 0], [16, 15]),
    e('d1-s3', 'Hand over to the night team', [16, 10], [16, 25]),
  ];
}

/** One hour and 90 minute tiles with a long title and a Join button, alone and two or three to a lane (`?meet=agenda`). */
function agendaDay(day: (hour: number, mins: number) => string) {
  const t = 'Quarterly planning and roadmap review with the whole platform team';
  const e = (key: string, title: string, a: [number, number], b: [number, number]) => ({
    key, accountId: 'work', title, start: day(...a), end: day(...b), canJoin: true, canOpen: true, isLive: false,
  });
  return [
    e('d1-a0', t, [11, 0], [12, 0]),
    e('d1-a1', t, [13, 0], [14, 0]),
    e('d1-a2', t + ' two', [13, 0], [14, 0]),
    e('d1-a3', t, [15, 0], [16, 0]),
    e('d1-a4', t + ' two', [15, 0], [16, 0]),
    e('d1-a5', t + ' three', [15, 0], [16, 0]),
    e('d1-a6', t, [17, 0], [18, 30]),
    e('d1-a7', t, [19, 0], [20, 30]),
    e('d1-a8', t + ' two', [19, 0], [20, 30]),
  ];
}

/** Tiles of 15, 30, 60 and 180 minutes, each with Join, a 15 then a 30 minute event back to back, and plain events in the calendar's own colour (`?meet=fit`). */
function fitDay(day: (hour: number, mins: number) => string) {
  const e = (key: string, title: string, a: [number, number], b: [number, number], category?: { name: string; tone: string; calendar?: true }) => ({
    key, accountId: 'work', title, start: day(...a), end: day(...b), canJoin: true, canOpen: true, isLive: false, ...(category ? { category } : {}),
  });
  return [
    e('d1-f6', 'Stand up', [20, 30], [20, 45]),
    e('d1-f7', 'Short chat', [20, 45], [21, 15]),
    e('d1-f0', 'Quick sync', [11, 0], [11, 15], { name: 'Sample team', tone: 'preset7' }),
    e('d1-f1', 'Planning chat', [12, 0], [12, 30], { name: 'Sample projects', tone: 'preset0' }),
    e('d1-f2', 'Design review with the platform group', [13, 0], [14, 0]),
    e('d1-f3', 'Workshop day', [14, 30], [17, 30], { name: 'Sample clients', tone: 'preset1' }),
    e('d1-f4', 'Calendar colour sync', [18, 0], [18, 30], { name: '', tone: 'preset5', calendar: true }),
    e('d1-f5', 'Calendar colour review', [19, 0], [20, 0], { name: '', tone: 'preset5', calendar: true }),
  ];
}

/** Meet: two accounts and a few meetings around now. Sign-in just flips the state. */
export function registerMeetMocks(): void {
  let second = false;
  mocks.set('wall2_meet_open_status', () => 'desktop');
  // Minutes from now (the review's moment in a review still, `?hz=&at=`).
  const iso = (ms: number) => new Date(Math.round(ms / 60_000) * 60_000).toISOString().replace('.000Z', 'Z');
  const at = (mins: number) => {
    const now = reviewNow ? reviewNow() : Date.now();
    return new Date(Math.round((now + mins * 60_000) / 60_000) * 60_000).toISOString().replace('.000Z', 'Z');
  };
  // `?meet=down`: neither account can be read. `?meet=mixed`: Work reads, Second does not answer.
  // `?meet=mixednone`: the same with nothing in Work. `?meet=none`: both read, nothing scheduled. `?meet=busy`: five meetings at once at 1 PM.
  // `?meet=cats`: a day with five invented Outlook categories and one uncategorised event. `?meet=tones`: 25 events, one per preset colour, 40 minutes apart from 6:20 AM.
  // `?meet=catsplain`: plain and coloured events side by side, past and joinable, and a livestream with a category.
  // `?meet=fit`: 15, 30, 60 and 180 minute events with Join, a 15 then a 30 minute event back to back, and two in the calendar's own colour.
  // `?meet=catsshort`: short events back to back (a 15 minute one before a 45 minute one), a short livestream with a category, and one under way.
  // `?meet=livesides`: three 20 minute livestreams with long titles (one with a category) and a 15 minute "Quick sync" (a narrow chip), each wanting its whole title beside the chip.
  // `?meet=stacked`: two pairs of overlapping 15 minute chips (Home draws two lanes), each wanting its whole title beside the chip.
  // `?meet=nocolours`: the account is connected without the permission to read Outlook colours.
  const mode = () => knob('meet') ?? '';
  // `?meet=before|known|new|bare` (the Meet layout): `before` has the next meeting 20 minutes away, `known` and `new` a meeting
  // under way (40 minutes left) with details, `bare` a live meeting with no details, `stale` the `known` meeting read once and then no account answers (the hero is dimmed with "as of"), `over` a meeting that ended 12 minutes ago (use `call=teams&callsince=-70`: the call outlasts it), `clash` the `known` meeting with the next one starting 10 minutes before it ends, `?mtitle=long` gives the hero meeting a 206 character title. `heavy` is in gallery.ts, with details from here.
  const layout = () => ['before', 'known', 'new', 'bare', 'stale', 'over', 'clash', 'blocked', 'evening', 'group'].includes(mode());
  const accounts = () =>
    ['ahead', 'ahead1', 'ahead9', 'aheadnone', 'aheadfail'].includes(mode())
      ? [
          { id: 'work', label: 'Work', state: 'ok' },
          { id: 'second', label: 'Second', state: 'ok' },
        ]
      : layout()
      ? [
          { id: 'work', label: knob('calledby') === 'long' ? 'Work calendar (shared)' : 'Work', state: 'ok' },
          // `?trouble=1` on a layout state: the second calendar is signed out, so the amber line sits under "Called by". `?trouble=checking`: it is being checked, so "may be out of date" sits there instead.
          { id: 'second', label: 'Second', state: knob('trouble') === '1' ? 'signed-out' : knob('trouble') === 'checking' ? 'checking' : 'ok' },
        ]
      : mode() === 'signin-fault'
      ? [
          { id: 'work', label: 'Work', state: 'ok' },
          { id: 'second', label: 'Second', state: 'signed-out' },
        ]
      : mode() === 'nocolours'
      ? [
          { id: 'work', label: 'Work', state: 'ok', colours: false },
          { id: 'second', label: 'Second', state: 'ok', colours: true },
        ]
      : mode() === 'down'
      ? [
          { id: 'work', label: 'Work', state: 'unavailable', reason: 'graph-503-UnknownError' },
          { id: 'second', label: 'Second', state: 'signed-out' },
        ]
      : mode() === 'mixed' || mode() === 'mixednone'
        ? [
            { id: 'work', label: 'Work', state: 'ok' },
            { id: 'second', label: 'Second', state: 'unavailable', reason: 'graph-network' },
          ]
        : [
            { id: 'work', label: 'Work', state: 'ok' },
            { id: 'second', label: 'Second', state: second ? 'ok' : 'signed-out' },
          ];
  // The meetings of a layout state: the hero, then lunch 50 minutes after it ends, then two more. With `call=teams`, `call=zoom`, `call=browser`, `camera=1` and `rec=1`
  // (signals.ts) the call states show. `?leave=100` (before) or `?leave=60` (known, new) puts "Leave by" on lunch: the dev leave
  // signal's real start is 30 minutes after its own time.
  const layoutMeetings = (): Meeting[] => {
    const m = mode();
    const hero =
      m === 'before'
        ? { key: '1-0', accountId: 'work', title: 'Design review with the platform team', start: at(20), end: at(80), canJoin: true, details: MOCK_DETAILS.known }
        : m === 'new'
          ? { key: '1-0', accountId: 'work', title: 'Intro call with a new client', start: at(-20), end: at(40), canJoin: true, details: MOCK_DETAILS.new }
          : m === 'bare'
            ? { key: '1-0', accountId: 'work', title: 'Catch-up call', start: at(-10), end: at(20), canJoin: true, details: null }
            : m === 'blocked'
              ? { key: '1-0', accountId: 'work', title: 'Blocked', start: at(-10), end: at(80), canJoin: false, details: null }
              : m === 'evening'
                ? { key: '1-0', accountId: 'work', title: 'Evening class', start: at(-10), end: at(80), canJoin: false, details: null }
                : m === 'group'
                  ? { key: '1-0', accountId: 'work', title: 'Customer escalation review', start: at(-20), end: at(40), canJoin: true, details: { ...MOCK_DETAILS.heavy, invite: null } }
            : m === 'over'
              ? { key: '1-0', accountId: 'work', title: 'Design review with the platform team', start: at(-72), end: at(-12), canJoin: true, details: MOCK_DETAILS.known }
              : { key: '1-0', accountId: 'work', title: 'Design review with the platform team', start: at(-20), end: at(40), canJoin: true, details: MOCK_DETAILS.known };
    // `?calledby=long`: a long organiser name, so the "Called by" line wraps to two lines (the hero's left column worst case).
    if (knob('calledby') === 'long' && hero.details) hero.details = { ...hero.details, calledBy: 'Alexandria Montgomery-Featherstonehaugh of the Regional Operations Office' };
    // `?mtitle=long`: a 206 character title, for the hero's three lines and its ellipsis.
    if (knob('mtitle') === 'long') hero.title = 'Annual planning offsite for the regional leads: budget, hiring, the product roadmap, customer commitments, risks we carry into next year, the support model and who owns each decision after we leave the room';
    // `?meet=blocked`: nothing on file, so the card shows Up next (lunch, with details). `?meet=evening`: nothing on file and nothing after it.
    if (m === 'evening') return [hero];
    const lunch = Date.parse(hero.end) + (m === 'clash' ? -10 : 50) * 60_000;
    return [
      hero,
      { key: '1-1', accountId: 'work', title: 'Lunch with Sam', start: iso(lunch), end: iso(lunch + 60 * 60_000), canJoin: false, ...(m === 'blocked' ? { details: MOCK_DETAILS.new } : {}) },
      { key: '1-2', accountId: 'work', title: 'Livestream: weekly build', start: iso(lunch + 180 * 60_000), end: iso(lunch + 240 * 60_000), canJoin: false },
      { key: '1-3', accountId: 'work', title: 'Weekly planning', start: iso(lunch + 300 * 60_000), end: iso(lunch + 330 * 60_000), canJoin: true, series: WEEKLY_SERIES },
    ];
  };
  // The native side renews every action key on each read; so do the mocks, so the screen cannot lean on one.
  let reads = 0;
  const rotate = <T extends { key: string }>(list: T[]): T[] => {
    reads += 1;
    return list.map((x, n) => ({ ...x, key: `${reads}-${n}` }));
  };
  // `?meetnow=1` (the new On Air frame): the one meeting a call belongs to, 10:00 to 11:00 at the review's date when the review clock reads 10:24, in place of the list below. `?meetlong=1` gives it a 120 character title.
  const nowMeeting = () => ({
    key: '1-0',
    accountId: 'work',
    title: knob('meetlong') === '1' ? 'Community talk: November. The monthly session for everyone who builds reports, with demos, the guest of the month and a long question time'.slice(0, 120) : 'Community talk: November',
    start: at(-24),
    end: at(36),
    canJoin: true,
    details: { calledBy: 'Event host', people: Array.from({ length: 20 }, (_, i) => p(`Guest ${i + 1}`, 'yes')), peopleMore: 22, invite: null },
  });
  const answer = (args: Record<string, unknown> | undefined) => mode() === 'stale' && args?.only ? { accounts: STALE_ACCOUNTS, meetings: [] } : {
    accounts: accounts(),
    whole: true,
    meetings: knob('meetnow') === '1' ? [nowMeeting()] : layout() ? layoutMeetings() : mode() === 'down' || mode() === 'none' || mode() === 'mixednone' || mode().startsWith('ahead') ? [] : [
      { key: '1-0', accountId: 'work', title: longOr('Design review with the platform team', 'Quarterly planning and roadmap review with the whole platform team'), start: at(-10), end: at(20), canJoin: true, details: MOCK_DETAILS.known },
      { key: '1-1', accountId: 'work', title: 'Weekly planning', start: at(48), end: at(78), canJoin: true, series: WEEKLY_SERIES },
      { key: '1-2', accountId: 'work', title: 'Lunch with Sam', start: at(150), end: at(210), canJoin: false },
      ...(second ? [{ key: '1-3', accountId: 'second', title: 'Board prep', start: at(320), end: at(380), canJoin: true }] : []),
    ],
  };
  mocks.set('wall2_meet_next', (args) => {
    const a = answer(args as Record<string, unknown> | undefined);
    // `?late=not-teams|not-work|not-accepted|not-allowed` shows each dim state of the Running late key (default `ok`).
    const late = (m: { canJoin: boolean }) => (m.canJoin ? knob('late') ?? 'ok' : 'not-teams');
    // `?dnd=off|wall|elsewhere|notallowed|notwork` shows each state of the Do Not Disturb key (default `off`).
    const dnd = dndNow();
    return { ...a, meetings: rotate(a.meetings).map((m) => ({ ...m, teams: { late: late(m), dnd: dnd.state, ...(dnd.until ? { dndUntil: dnd.until } : {}) } })) };
  });
  // Do Not Disturb: the press flips the mock between off and on (until this meeting's end), unless it starts set elsewhere.
  let dndOn = knob('dnd') === 'wall';
  const dndNow = (): { state: string; until?: string } => {
    const k = knob('dnd');
    if (k === 'notallowed') return { state: 'not-allowed' };
    if (k === 'notwork') return { state: 'not-work' };
    if (k === 'elsewhere') return { state: 'on-elsewhere' };
    return dndOn ? { state: 'on-wall', until: at(20) } : { state: 'off' };
  };
  mocks.set('wall2_meet_dnd_read', () => dndNow());
  mocks.set('wall2_meet_dnd', async (args) => {
    const how = knob('dndpost');
    if (how === 'slow') await new Promise((r) => setTimeout(r, 1500));
    if (how === 'failed') return { state: 'failed' };
    dndOn = (args as { on?: boolean } | undefined)?.on === true;
    return dndNow();
  });
  // Running late: `?latepost=cant|busy|failed|slow` answers that word (default `sent`).
  mocks.set('wall2_meet_late', async () => {
    const how = knob('latepost');
    if (how === 'slow') await new Promise((r) => setTimeout(r, 1500));
    if (how === 'cant' || how === 'busy' || how === 'failed') return Promise.reject(new Error(how === 'cant' ? 'cant-post' : how));
    return 'sent';
  });
  mocks.set('wall2_meet_late_open_chat', () => undefined);
  // Teams actions consent for the Work account: `?teams=on|refused` (default not allowed yet; `?teams=none` hides the row).
  let teamsOn = knob('teams') === 'on';
  mocks.set('wall2_meet_teams_status', () => (knob('teams') === 'none' ? [] : [{ id: 'work', label: 'Work', state: teamsOn ? 'allowed' : knob('teams') === 'refused' ? 'refused' : 'not-allowed' }]));
  mocks.set('wall2_meet_teams_allow', async () => {
    await new Promise((r) => setTimeout(r, 1200));
    teamsOn = true;
  });
  mocks.set('wall2_meet_teams_remove', () => {
    teamsOn = false;
  });
  mocks.set('wall2_meet_new_meeting', () => undefined);
  // The next day that has meetings, for a wall with nothing in the next 24 hours: `?meet=ahead` three tomorrow, `ahead1` one,
  // `ahead9` nine, `aheadnone` nothing for 7 days, `aheadfail` a read that fails (Meet stays on its plain empty page).
  const aheadEvents = (prefix: string) => {
    const midnight = new Date(reviewNow ? reviewNow() : Date.now());
    midnight.setHours(24, 0, 0, 0);
    const e = (n: number, title: string, from: number, mins: number, people?: number) => {
      const start = midnight.getTime() + from * 60_000;
      return { key: `${prefix}-${n}`, accountId: n % 2 ? 'second' : 'work', title, start: iso(start), end: iso(start + mins * 60_000), canJoin: true, canOpen: true, isLive: false, ...(people ? { people } : {}) };
    };
    const three = [e(0, longOr('Planning check-in', 'Quarterly planning and roadmap review with the whole platform team'), 570, 30, 4), e(1, 'Client onboarding', 660, 60, 6), e(2, 'Quarterly roadmap', 840, 75, 11)];
    const more = ['Design review', 'Support handover', 'Budget review', 'Hiring sync', 'Vendor call', 'Weekly wrap up'].map((t, i) => e(3 + i, t, 930 + i * 30, 30, 2 + i));
    return mode() === 'ahead' ? three : mode() === 'ahead1' ? three.slice(0, 1) : mode() === 'ahead9' ? [...three, ...more] : [];
  };
  mocks.set('wall2_meet_ahead', () => {
    reads += 1;
    switch (mode()) {
      case 'ahead':
      case 'ahead1':
      case 'ahead9':
        return { complete: true, events: aheadEvents(`a${reads}`), seq: reads };
      case 'aheadnone':
        return { complete: true, events: [], seq: reads };
      default:
        return Promise.reject(new Error('failed'));
    }
  });
  // `?followups=5`: that many invented follow-ups wait in Meet's right card.
  const waiting = Math.min(5, Number(knob('followups') ?? 0));
  if (waiting > 0) {
    const now = reviewNow ? reviewNow() : Date.now();
    const titles = ['Send the draft agenda', 'Share the venue shortlist', 'Reply on early pricing', 'Book the lab room', 'Confirm guest list'];
    const queue = titles.slice(0, waiting).map((title, i) => ({
      id: `mock-${i}`, title, dueWords: null, due: null, mine: true, source: 'brief' as const, quote: null, meetingKey: `mock-m${i % 3}`, meetingTitle: ['Design review', 'Workshop call', 'Planning check-in'][i % 3], meetingStart: iso(now - 26 * 3_600_000), meetingEnd: iso(now - 25 * 3_600_000), seenAt: now,
    }));
    useFollowups.setState({ state: { queue, handled: {} } });
  }
  // The day feed: local midnight to the end of tomorrow, past events included. Tomorrow's meetings are in it as well as in the next day read.
  mocks.set('wall2_meet_day', () => {
    // A review still (`?hz=&at=`) gets its day on the review's date.
    const midnight = new Date(reviewNow ? reviewNow() : Date.now());
    midnight.setHours(0, 0, 0, 0);
    const day = (hour: number, mins: number) => new Date(midnight.getTime() + (hour * 60 + mins) * 60_000).toISOString().replace('.000Z', 'Z');
    return {
      accounts: accounts(),
      events: mode() === 'down' || mode() === 'none' || mode() === 'mixednone' ? [] : mode().startsWith('ahead') ? aheadEvents('d1').map(({ people: _, ...e }) => e) : mode() === 'cats' ? catsDay(day) : mode() === 'catsplain' ? catsPlainDay(day) : mode() === 'catsshort' ? catsShortDay(day) : mode() === 'livesides' ? liveSidesDay(day) : mode() === 'stacked' ? stackedDay(day) : mode() === 'agenda' ? agendaDay(day) : mode() === 'fit' ? fitDay(day) : mode() === 'tones' ? TONE_COLOURS.map((name, i) => {
        const from = 6 * 60 + 20 + i * 40;
        return { key: `d1-t${i}`, accountId: 'work', title: `${i} ${name}`, start: day(Math.floor(from / 60), from % 60), end: day(Math.floor((from + 36) / 60), (from + 36) % 60), canJoin: false, canOpen: true, isLive: false, category: { name: `Sample ${name}`, tone: `preset${i}` } };
      }) : layout() ? layoutMeetings().map((e, i) => ({ key: `d1-L${i}`, accountId: e.accountId, title: e.title, start: e.start, end: e.end, canJoin: e.canJoin, canOpen: i < 2 || undefined, isLive: false })).concat(mode() === 'before' ? [{ key: 'd1-x0', accountId: 'work', title: 'Vendor check-in', start: day(22, 30), end: day(23, 0), canJoin: true, canOpen: true, isLive: false }] : []) : [
        { key: 'd1-0', accountId: 'work', title: 'Standup', start: day(9, 0), end: day(9, 15), canJoin: true, canOpen: true, isLive: false },
        { key: 'd1-1', accountId: 'work', title: 'Design review with the platform team', start: day(10, 30), end: day(11, 30), canJoin: true, canOpen: true, isLive: false },
        ...(mode() === 'overlap'
          ? []
          : [
              { key: 'd1-2', accountId: 'work', title: 'Lunch with Sam', start: day(12, 0), end: day(13, 0), canJoin: false, isLive: false },
              { key: 'd1-3', accountId: 'work', title: 'Livestream: weekly build', start: day(15, 0), end: day(16, 0), canJoin: false, isLive: true },
            ]),
        { key: 'd1-4', accountId: 'work', title: 'Weekly planning', start: day(17, 0), end: day(17, 30), canJoin: true, canOpen: true, isLive: false, series: WEEKLY_SERIES },
        ...(second ? [{ key: 'd1-5', accountId: 'second', title: 'Board prep', start: day(19, 0), end: day(20, 0), canJoin: true, isLive: false }] : []),
        // `?meet=busy`: five meetings at the same hour, for the "+N" chip.
        ...(mode() === 'busy'
          ? ['Vendor call', 'Budget review', 'Hiring sync', 'Roadmap chat', 'Office hours'].map((title, i) => ({
              key: `d1-b${i}`,
              accountId: i % 2 ? 'second' : 'work',
              title,
              start: day(13, i * 5),
              end: day(14, 0),
              canJoin: false,
              canOpen: true,
              isLive: false,
            }))
          : []),
        // `?meet=overlap`: three overlapping meetings around 1:30 and an all-day event.
        ...(mode() === 'overlap'
          ? [
              { key: 'd1-o0', accountId: 'work', title: 'Budget sync', start: day(12, 45), end: day(13, 45), canJoin: true, canOpen: true, isLive: false },
              { key: 'd1-o1', accountId: 'work', title: 'Design critique', start: day(13, 0), end: day(14, 0), canJoin: true, canOpen: true, isLive: false },
              { key: 'd1-o2', accountId: 'work', title: 'Vendor demo', start: day(13, 30), end: day(15, 30), canJoin: false, canOpen: true, isLive: false },
              { key: 'd1-o3', accountId: 'work', title: 'Team offsite week', start: day(0, 0), end: day(24, 0), canJoin: false, canOpen: true, isLive: false },
            ]
          : []),
        { key: 'd1-6', accountId: 'work', title: 'Planning check-in', start: day(24 + 9, 30), end: day(24 + 10, 0), canJoin: true, canOpen: true, isLive: false },
        { key: 'd1-7', accountId: 'work', title: 'Quarterly review', start: day(24 + 14, 0), end: day(24 + 15, 0), canJoin: true, canOpen: true, isLive: false },
      ],
    };
  });
  mocks.set('wall2_meet_sign_in', async () => {
    if (mode() === 'signin-fault') throw new Error('token-network-dns');
    await new Promise((r) => setTimeout(r, 1500));
    second = true;
  });
  mocks.set('wall2_meet_cancel_sign_in', () => undefined);
  mocks.set('wall2_meet_sign_out', () => {
    second = false;
  });
  mocks.set('wall2_meet_join', () => undefined);
  // `?invite=nochat` answers `unavailable` (no Teams chat id in the link) to Open chat and Open in Teams, `?invite=fail` answers `failed` to all three.
  mocks.set('wall2_meet_invite_action', (args) => {
    const how = knob('invite');
    if (how === 'fail' || (how === 'nochat' && args?.action !== 'copy')) return Promise.reject(new Error(how === 'fail' ? 'failed' : 'unavailable'));
    return undefined;
  });
  mocks.set('wall2_meet_hold_invite', () => undefined);
  // `?front=missing`: Open in Teams / Open in Zoom in a call finds no window.
  mocks.set('wall2_call_front', () => (knob('front') === 'missing' ? Promise.reject(new Error('failed')) : undefined));
}
