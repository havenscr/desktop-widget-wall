import { knob, longOr } from './long';
import { reviewNow } from '../../ui/reviewClock';
import { mocks } from '../tauri';
import { LATER_KEY } from '../../tasks/showLater';
import { dayFrom, dayKey, dueFields } from '../../tasks/board/dueTask';
import { nextWeekMonday } from '../../tasks/board/snooze';

type Est = '15' | '30' | '45' | '60plus' | null;
interface MockTask {
  id: string;
  title: string;
  /** Days from today. */
  due: number;
  allDay: boolean;
  hour: number;
  /** Minute of the hour for a timed task (0 when absent). */
  minute?: number;
  estimate: Est;
  tags: string[];
  /** Index into BUCKETS. */
  bucket: number;
}

/** Fictional lists, shaped like the task app's `/api/buckets`. */
const BUCKETS = [
  { id: '01HZZZZZZZZZZZZZZZZZZZZ001', name: 'Tasks (To-Do)' },
  { id: '01HZZZZZZZZZZZZZZZZZZZZ002', name: 'Tax / Business' },
  { id: '01HZZZZZZZZZZZZZZZZZZZZ003', name: 'House, garden' },
  // The longest name the app keeps (60 characters), with an unbroken stretch.
  { id: '01HZZZZZZZZZZZZZZZZZZZZ004', name: 'Quarterly/Planning/Reviews/Everything-Unbroken/Archive-Long-' },
];

const pad = (n: number) => String(n).padStart(2, '0');
const day = (n: number) => {
  // Days count from the review's date in a review still (`?hz=&at=`).
  const d = new Date(reviewNow ? reviewNow() : Date.now());
  d.setDate(d.getDate() + n);
  return d;
};

interface MockTag {
  label: string;
  icon: string | null;
  color: string | null;
}

/**
 * Invented tags, shaped as Rust sends them (`label`, `icon`, `color`): a two letter tag, one typed
 * with capitals, one with no colour and no icon, one whose icon name is not in the Tabler set,
 * and a few plain ones. Keys are the lower-cased names a task carries.
 */
const TAG_META: Record<string, MockTag> = {
  home: { label: 'Home', icon: 'home', color: 'teal' },
  errands: { label: 'Errands', icon: 'shopping-cart', color: 'orange' },
  errand: { label: 'Errand', icon: 'shopping-cart', color: 'orange' },
  garden: { label: 'Garden', icon: 'plant-2', color: 'green' },
  'phone call': { label: 'Phone Call', icon: 'phone', color: 'blue' },
  repairs: { label: 'Repairs', icon: 'tool', color: 'pink' },
  hr: { label: 'HR', icon: 'users', color: 'teal' },
  'q4 planning': { label: 'Q4 Planning', icon: 'chart-bar', color: 'magenta' },
  misc: { label: 'Misc', icon: null, color: null },
  ideas: { label: 'Ideas', icon: 'not-a-real-icon', color: 'lime' },
  finance: { label: 'Finance', icon: 'coin', color: 'slate' },
  work: { label: 'Work', icon: 'briefcase', color: 'blue' },
  'business development': { label: 'Business Development', icon: 'briefcase', color: 'teal' },
  'an unusually long tag name here': { label: 'An Unusually Long Tag Name Here', icon: 'ruler', color: 'khaki' },
};

/** A tag as the page gets it: its display data plus the stored key (what the task carries), untouched. */
function mockTag(stored: string): MockTag & { key: string } {
  return { ...(TAG_META[stored.toLowerCase()] ?? { label: stored, icon: null, color: null }), key: stored };
}

/** A task's tags as the page gets them: up to three, never the tag the read filtered by. */
function shownTags(t: MockTask, filtered: string | null): MockTag[] {
  return t.tags
    .filter((x) => x.toLowerCase() !== filtered)
    .slice(0, 3)
    .map(mockTag);
}

function toItem(t: MockTask, filtered: string | null = null) {
  const d = day(t.due);
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return {
    id: t.id,
    title: t.title,
    due_at: t.allDay ? date : new Date(d.getFullYear(), d.getMonth(), d.getDate(), t.hour, t.minute ?? 0).toISOString(),
    due_is_all_day: t.allDay,
    quadrant: null,
    est: t.estimate,
    tags: shownTags(t, filtered),
  };
}

interface BoardTask extends MockTask {
  quadrant: 'q1' | 'q2' | 'q3' | 'q4' | null;
  /** The due a due change set, shown in place of the days count. */
  dueSet?: { due_at: string | null; due_is_all_day: boolean };
}

/** About 27 open tasks across the four quadrants for the Tasks tab: overdue, due today, later, none; tags from none to five. */
function boardTasks(): BoardTask[] {
  const t = (id: string, title: string, quadrant: BoardTask['quadrant'], due: number, estimate: Est, tags: string[], bucket = 0, timed = false): BoardTask => ({
    id,
    title,
    quadrant,
    due,
    allDay: !timed,
    hour: timed ? 15 : 0,
    estimate,
    tags,
    bucket,
  });
  const base: BoardTask[] = [
    t('b1', 'Send the signed engagement letter', 'q1', -2, '15', ['finance'], 1),
    t('b2', 'Prepare the quarterly numbers for the board pack and the lenders', 'q1', 0, '60plus', ['an unusually long tag name here', 'finance'], 1),
    t('b3', 'Confirm the venue for the spring workshop', 'q1', 0, '15', ['hr'], 0, true),
    t('b4', 'Reply to the audit questions', 'q1', 3, null, [], 1),
    t('b5', 'Fix the garage door', 'q2', -1, '60plus', ['home', 'repairs', 'phone call', 'errands'], 2),
    t('b6', 'Call the accountant', 'q2', 0, '15', ['phone call', 'finance'], 1, true),
    t('b7', 'Book the travel for the offsite', 'q2', 0, '60plus', ['errands', 'repairs', 'garden', 'work', 'ideas'], 0),
    t('b8', 'Approve the new vendor terms', 'q2', 2, '15', [], 1),
    t('b9', 'Order printer paper', 'q2', 5, '15', ['home', 'errands'], 2),
    t('b10', 'Review the dashboard draft before the client call', 'q3', 0, '30', ['work', 'phone call', 'q4 planning'], 0),
    t('b11', 'Write the workshop outline for the spring conference', 'q3', 1, '60plus', ['work'], 0),
    t('b12', 'Update the onboarding checklist', 'q3', 0, '60plus', ['ideas', 'misc'], 0),
    t('b13', 'Draft the renewal note', 'q3', -3, '30', ['q4 planning'], 3),
    t('b14', 'File the quarterly return', 'q3', 12, '30', ['finance'], 1),
    t('b15', 'Renew the domain names', 'q3', 14, '15', ['work'], 1),
    t('b16', 'Plan the team retrospective', 'q3', 6, '45', ['hr', 'work'], 0),
    t('b17', 'Read the new analytics release notes', 'q3', 9, '30', ['ideas'], 0),
    t('b18', 'Sketch next quarter goals', 'q3', 20, '60plus', ['q4 planning', 'work'], 0),
    t('b19', 'Check the backup report', 'q4', 0, '15', ['misc'], 0),
    t('b20', 'Tidy the shared folders', 'q4', 0, '30', ['work'], 0),
    t('b21', 'Water the plants', 'q4', 2, '15', ['home', 'garden'], 2),
    t('b22', 'Sort the recycling', 'q4', 6, '15', ['home'], 2),
    t('b23', 'Clear the shared drive', 'q4', 20, null, [], 0),
    t('b24', 'Book a dentist visit', 'q4', 9, null, ['home', 'phone call', 'errands'], 2),
    t('b25', 'Photograph the garden beds', 'q4', -5, '15', ['garden'], 2),
    t('b26', 'Unrated: look at the lighting idea', null, 0, null, ['ideas'], 0),
    t('b27', 'Unrated: ask about the second monitor', null, 4, '15', [], 0),
    // Worst cases for the marks: every mark on a long title with a due chip, estimate and tag; and a task with none.
    t('bx1', 'Prepare the full quarterly numbers pack for the board, the lenders and the auditors, with every schedule reconciled to the ledger', 'q3', -1, '60plus', ['an unusually long tag name here'], 1),
    t('bx2', 'Short title with every mark', 'q3', 0, '30', ['work'], 2),
    t('bx3', 'A task with no marks at all', 'q3', 2, null, [], 0),
  ];
  const mode = knob('board');
  // `?board=twin`: bx2b is an exact copy of bx2 (marks under its title, chips), so a ticked bx2 can be measured against an untouched twin.
  if (mode === 'twin') return [...base, ...base.filter((x) => x.id === 'bx2').map((x) => ({ ...x, id: 'bx2b' }))];
  if (mode === 'long') {
    return base.map((x, i) => (i % 2 === 0 ? { ...x, title: `${x.title}, then check it with everyone involved and write down what was decided in the shared notes` } : x));
  }
  if (mode === 'tall') {
    // One row far taller than a lane (an overdue Q3 task with a huge title), to prove it shows from its top and pages on.
    const huge = Array.from({ length: 40 }, (_, i) => `step ${i + 1} of the long checklist`).join(', ');
    return base.map((x) => (x.id === 'b13' ? { ...x, title: `Draft the renewal note: ${huge}` } : x));
  }
  if (mode === 'rows') {
    // The four row shapes the marks must fit: a short title, a two line title with Overdue and 60+ m, a four line title, and no due and no estimate.
    return [
      t('r1', 'Send the signed letter', 'q3', 2, null, ['work'], 0),
      t('r2', 'Prepare the full quarterly numbers pack for the board, the lenders and the auditors this week', 'q3', -1, '60plus', ['finance'], 1),
      t('r3', 'Prepare the full quarterly numbers pack for the board, the lenders and the auditors, with every schedule reconciled to the ledger, then check it with everyone involved and write down what was decided in the shared notes', 'q3', 0, '30', ['work'], 2),
      t('r4', 'Tidy the shared folders', 'q3', 5, null, [], 0),
      // Line two breaks early: the long word does not fit what is left of it and drops to line three, so line two ends well short of the box edge.
      t('r5', 'Prepare the full schedule for the quarterly board review, then send it to intercompanyreconciliationstatementsummary and every person on the finance distribution list', 'q3', 3, null, [], 0),
    ];
  }
  if (mode === 'widest') {
    // The widest right column: Overdue, 60+ m, a long tag, and every mark, beside a short title and a long one.
    return [
      t('w1', 'Reply to the audit questions', 'q3', -2, '60plus', ['an unusually long tag name here'], 1),
      t('w2', 'Prepare the full quarterly numbers pack for the board, the lenders and the auditors this week', 'q3', -1, '60plus', ['an unusually long tag name here'], 2),
    ];
  }
  if (mode === 'empty') return base.filter((x) => x.quadrant === 'q1' || x.quadrant === 'q4').slice(0, 5);
  if (mode === 'none') return [];
  if (mode === 'big') {
    // 128 overdue and 128 due today, to prove the count cards hold three digit numbers.
    return Array.from({ length: 256 }, (_, i) => t(`bb${i + 1}`, `Bulk task number ${i + 1}`, i % 2 === 0 ? 'q3' : 'q4', i < 128 ? -1 : 0, null, []));
  }
  // `?board=onemore`: one lane holds just one row more than fits, so pointed at it grows by that row alone.
  if (mode === 'onemore') return Array.from({ length: 6 }, (_, i) => t(`o${i + 1}`, `Plain task number ${i + 1}`, 'q3', 2, '15', []));
  if (mode === 'many') {
    return [...base, ...Array.from({ length: 14 }, (_, i) => t(`bm${i + 1}`, `Extra important task number ${i + 1}`, 'q3', i % 3 === 0 ? 0 : i, i % 2 === 0 ? '15' : null, i % 4 === 0 ? ['work'] : []))];
  }
  return base;
}

/** What the board read adds to a row, by task id; a task not listed has none of it (and so no marks). */
interface MockExtra {
  sub?: [done: number, total: number];
  notes?: boolean;
  links?: number;
  files?: number;
  comments?: number;
  /** Days ago the task was added and last changed. */
  made: number;
  upd: number;
}
const EXTRAS: Record<string, MockExtra> = {
  b1: { sub: [1, 3], made: 20, upd: 3 },
  b2: { sub: [1, 4], notes: true, links: 3, files: 1, comments: 4, made: 30, upd: 2 },
  b3: { notes: true, made: 9, upd: 9 },
  b5: { links: 1, files: 2, made: 40, upd: 15 },
  b6: { sub: [0, 2], made: 5, upd: 0 },
  b10: { notes: true, links: 2, made: 12, upd: 1 },
  b11: { sub: [4, 4], made: 7, upd: 1 },
  b13: { files: 1, comments: 1, made: 21, upd: 21 },
  b19: { notes: true, made: 2, upd: 2 },
  b24: { sub: [1, 2], links: 1, made: 60, upd: 30 },
  r1: { sub: [1, 3], notes: true, made: 3, upd: 1 },
  r4: { sub: [0, 2], notes: true, links: 1, files: 1, made: 3, upd: 1 },
};
const EVERY_MARK: MockExtra = { sub: [2, 5], notes: true, links: 3, files: 1, comments: 2, made: 30, upd: 2 };

const SUB_WORDS = [
  'Gather the figures from the last three months',
  'Check each line against the signed copy and mark every difference for the owner to review before the end of the week',
  'Email the draft to the team',
  'Book the room',
  'Write up what was decided and file it with the other notes from the meeting, then tell everyone involved where it is',
  'Confirm the date',
];
/** The ticks the page has written, by `task/sub`; a subtask not listed shows as the mock first made it. */
const subTicked = new Map<string, boolean>();
/** A task's subtasks, in order. `?subs=N` gives every task N of them with long titles (about every third one done); otherwise the counts of EXTRAS. */
function mockSubtasks(id: string, count: [done: number, total: number] | undefined) {
  const knobN = Number(knob('subs'));
  const total = Number.isInteger(knobN) && knobN > 0 && knobN <= 40 ? knobN : (count?.[1] ?? 0);
  return Array.from({ length: total }, (_, i) => {
    const sid = `${id}s${i + 1}`;
    const first = knobN > 0 ? i % 3 === 2 : i < (count?.[0] ?? 0);
    return { id: sid, title: knobN > 0 ? `${SUB_WORDS[i % SUB_WORDS.length]}${knobN > 6 ? '' : ` (part ${i + 1})`}` : `Subtask ${i + 1} of ${total}`, done: subTicked.get(`${id}/${sid}`) ?? first, sort_order: i };
  });
}

/** One checklist item on the mock board (the notes' checklist, as `wall2_task_checklist` sends it, without the hashes). */
interface MockCheck {
  text: string;
  done: boolean;
  group: string | null;
  depth: number;
}
const cl = (group: string | null, items: [string, boolean, number?][]): MockCheck[] => items.map(([text, done, depth]) => ({ text, done, group, depth: depth ?? 0 }));
const FORTY_GROUPS = ['Before the call', 'During the call', 'After the call', 'Follow up'];
const FORTY_WORDS = ['Share the draft deck', 'Note the new deadline', 'Follow up on the contract', 'Update the risk list', 'Send the meeting notes', 'Book the next session', 'Close the old tickets', 'Review open questions', 'Check the action log', 'Ask about the budget line'];
/**
 * The mock board's notes checklists: b2 a short list in two groups (cl-b), b12 forty items in four groups (l-b), b19 an ungrouped
 * long list in the right lane, b20 a short one there, b3 a short ungrouped list, b16 six items low in its lane. b10's notes are CRLF, so, as in AE Tasks,
 * they hold no checklist: it has notes and no pill.
 */
function mockChecklists(): Map<string, MockCheck[]> {
  return new Map<string, MockCheck[]>([
    ['b2', [...cl('Gather', [['Pull the bank statements', true], ['Reconcile the ledger', true]]), ...cl('Send', [['Draft the cash flow page', false], ['Send the pack to the lenders', false], ['Book the review call', false]])]],
    ['b12', FORTY_GROUPS.flatMap((g, gi) => cl(g, FORTY_WORDS.map((w, i): [string, boolean] => [w, gi < 1 ? i < 8 : gi === 1 ? i < 8 : gi === 2 ? i >= 7 : false])))],
    ['b19', cl(null, Array.from({ length: 24 }, (_, i): [string, boolean, number] => [`${['Check', 'Verify', 'Copy', 'Restore', 'Compare', 'Log'][i % 6]} the ${['nightly', 'weekly', 'offsite', 'laptop', 'NAS', 'cloud'][(i * 5) % 6]} backup, set ${i + 1}`, i % 4 === 0, i % 5 === 4 ? 1 : 0]))],
    ['b3', cl(null, [['Call the venue', true], ['Ask about the projector and the long extension lead for the back of the room', false], ['Send the deposit', false]])],
    ['b16', cl(null, [['Pick a date', false], ['Book the room', false], ['Send the invite', false], ['Collect the topics', true], ['Print the board', false], ['Order the lunch', false]])],
    ['b20', cl(null, [['Archive last year', true], ['Rename the client folders', false], ['Share the template folder', false]])],
  ]);
}
const checklists = mockChecklists();
const CRLF_NOTES = new Set(['b10']);

const extraOf = (id: string): MockExtra | undefined => (id === 'bx1' || id === 'bx2' || id === 'bx2b' || id === 'r2' || id === 'r3' || id === 'w1' || id === 'w2' ? EVERY_MARK : EXTRAS[id]);

function boardExtra(t: BoardTask) {
  const e = extraOf(t.id);
  const stamp = (ago: number) => day(-ago).toISOString();
  const subs = mockSubtasks(t.id, e?.sub);
  return {
    list: BUCKETS[t.bucket]?.name,
    created_at: stamp(e?.made ?? 10),
    updated_at: stamp(e?.upd ?? 10),
    ...(subs.length > 0 ? { subtasks_done: subs.filter((x) => x.done).length, subtasks_total: subs.length, subtasks: subs } : {}),
    has_notes: e?.notes === true || checklists.has(t.id) || CRLF_NOTES.has(t.id),
    ...(checklists.has(t.id) ? { checklist: { done: checklists.get(t.id)!.filter((c) => c.done).length, total: checklists.get(t.id)!.length } } : {}),
    ...(e?.links ? { links: e.links } : {}),
    ...(e?.files ? { files: e.files } : {}),
    ...(e?.comments ? { comment_count: e.comments } : {}),
    // `?devops=<id>` marks that row mirrored on the DevOps board: its menu has no Turn into note or Delete.
    ...(knob('devops') === t.id ? { devops: true } : {}),
  };
}

const estMinutes = (e: Est) => (e === '60plus' ? 60 : e ? Number(e) : 0);

/** The task card, plus the summary the Work and Home screens read. */
export function registerTaskMocks(): void {
  let tasks: MockTask[] = [
    { id: 't1', title: longOr('Send the project proposal', 'Send the project proposal with the revised budget and the new timeline'), due: 0, allDay: false, hour: 15, estimate: '45', tags: ['work'], bucket: 0 },
    { id: 't2', title: 'Review the dashboard draft', due: 1, allDay: true, hour: 0, estimate: '30', tags: ['work'], bucket: 0 },
    { id: 't3', title: 'Order printer paper', due: 4, allDay: true, hour: 0, estimate: '15', tags: ['home', 'errands'], bucket: 2 },
    { id: 't4', title: 'Book a dentist visit', due: 9, allDay: true, hour: 0, estimate: null, tags: ['home', 'phone call', 'errands'], bucket: 2 },
    { id: 't5', title: 'Fix the garage door', due: 1, allDay: true, hour: 0, estimate: '60plus', tags: ['home', 'repairs', 'phone call', 'errands'], bucket: 2 },
    { id: 't6', title: 'Water the plants', due: 2, allDay: true, hour: 0, estimate: '15', tags: ['home', 'garden'], bucket: 2 },
    { id: 't7', title: 'Sort the recycling', due: 6, allDay: true, hour: 0, estimate: '15', tags: ['home'], bucket: 2 },
    { id: 't8', title: 'File the quarterly return', due: 12, allDay: true, hour: 0, estimate: '30', tags: ['finance'], bucket: 1 },
    { id: 't9', title: 'Renew the domain names', due: 14, allDay: true, hour: 0, estimate: '15', tags: ['work'], bucket: 1 },
    { id: 't10', title: 'Write the workshop outline for the spring conference', due: 16, allDay: true, hour: 0, estimate: '60plus', tags: ['work'], bucket: 0 },
    { id: 't11', title: 'Clear the shared drive', due: 20, allDay: true, hour: 0, estimate: null, tags: [], bucket: 0 },
  ];
  // Due today (Work's list). `?due=none|one|two|three|twelve` sets how many are due today or overdue; without it
  // six are due, one of them overdue. Tags run from none to three, with long titles and a long tag.
  const dueToday: MockTask[] = [
    { id: 'd1', title: 'Send the signed engagement letter', due: -2, allDay: true, hour: 0, estimate: '15', tags: ['finance'], bucket: 1 },
    { id: 'd2', title: 'Review the dashboard draft before the client call', due: 0, allDay: true, hour: 0, estimate: '30', tags: ['work', 'phone call', 'q4 planning'], bucket: 0 },
    { id: 'd3', title: 'Confirm the venue for the spring workshop', due: 0, allDay: false, hour: 17, estimate: '15', tags: ['hr'], bucket: 0 },
    { id: 'd4', title: 'Reply to the audit questions', due: 0, allDay: true, hour: 0, estimate: null, tags: [], bucket: 1 },
    { id: 'd5', title: 'Update the onboarding checklist', due: 0, allDay: true, hour: 0, estimate: '60plus', tags: ['ideas', 'misc'], bucket: 0 },
    { id: 'd6', title: 'Book the travel for the offsite', due: -1, allDay: true, hour: 0, estimate: '60plus', tags: ['errands', 'repairs', 'garden'], bucket: 0 },
    { id: 'd7', title: 'Prepare the quarterly numbers for the board pack and the lenders', due: 0, allDay: true, hour: 0, estimate: '60plus', tags: ['an unusually long tag name here', 'finance'], bucket: 1 },
    { id: 'd8', title: 'Check the backup report', due: 0, allDay: true, hour: 0, estimate: '15', tags: ['misc'], bucket: 0 },
    { id: 'd9', title: 'Call the accountant', due: 0, allDay: false, hour: 11, estimate: '15', tags: ['phone call', 'finance'], bucket: 1 },
    { id: 'd10', title: 'Tidy the shared folders', due: 0, allDay: true, hour: 0, estimate: '30', tags: ['work'], bucket: 0 },
    { id: 'd11', title: 'Approve the new vendor terms', due: 0, allDay: true, hour: 0, estimate: '15', tags: [], bucket: 1 },
    { id: 'd12', title: 'Draft the renewal note', due: 0, allDay: true, hour: 0, estimate: '30', tags: ['q4 planning'], bucket: 0 },
  ];
  const dueMode = knob('due');
  const inDue = (t: MockTask) => t.due <= 0;
  if (dueMode === 'none') tasks = tasks.filter((t) => !inDue(t));
  else if (dueMode === 'one') tasks = [...tasks.filter((t) => !inDue(t) || t.id === 't1')];
  else if (dueMode === 'two') tasks = [...tasks.filter((t) => !inDue(t) || t.id === 't1'), dueToday[0]!];
  else if (dueMode === 'three') tasks = [...tasks.filter((t) => !inDue(t) || t.id === 't1'), ...dueToday.slice(1, 3)];
  else if (dueMode === 'twelve') tasks = [...tasks, ...dueToday.slice(0, 11)];
  else tasks = [...tasks, ...dueToday.slice(0, 5)];
  // `?later=1` turns the Later today switch on, `?later=0` off; without the param the stored choice is left alone.
  const later = knob('later');
  if (later === '0' || later === '1') {
    try {
      localStorage.setItem(LATER_KEY, later);
    } catch {
      /* storage can be blocked */
    }
  }
  // `?chores=many`: thirteen home chores, all due today (Home reads only today and overdue); `?chores=timed` adds one due this afternoon at 4:30 PM beside the estimate pills (Home shows five rows that scroll, and "8 more").
  const chores = knob('chores');
  if (chores === 'many' || chores === 'timed') {
    // Home reads only what is due today or overdue, so these chores are all due today.
    tasks = tasks.map((t) => (t.tags.includes('home') ? { ...t, due: 0 } : t));
    const extra = ['Change the furnace filter', 'Call the chimney sweep', 'Renew the car tabs', 'Clean the gutters', 'Oil the squeaky hinge', 'Test the smoke alarms', 'Wash the front windows', 'Restock the pantry'];
    tasks = [...tasks, ...extra.map((title, i): MockTask => ({ id: `th${i + 1}`, title, due: 0, allDay: true, hour: 0, estimate: i % 3 === 0 ? '15' : i % 3 === 1 ? '30' : null, tags: ['home'], bucket: 2 }))];
  }
  if (chores === 'timed') {
    tasks = [{ id: 'tt1', title: 'Pick up the dry cleaning', due: 0, allDay: false, hour: 16, minute: 30, estimate: '15', tags: ['home', 'errands'], bucket: 2 }, ...tasks];
  }
  let board = boardTasks();
  mocks.set('wall2_tasks_board', () => {
    if (knob('fresh') === '1' && knob('tasks') === 'off') throw new Error('not-configured');
    return board.map((b) => ({ ...toItem(b), ...b.dueSet, quadrant: b.quadrant, ...boardExtra(b), tags: b.tags.map(mockTag) }));
  });
  // `?lists=one` lists only the first list, so a task already in it has nowhere to move (the row menu hides Move to list).
  // `?lists=many` lists 24, the most the Rust read keeps (MAX_LISTS), so the Move to list flyout is taller than the room and scrolls.
  const many = () => BUCKETS.map((b) => b.name).concat(Array.from({ length: 24 - BUCKETS.length }, (_, i) => `Project ${String(i + 1).padStart(2, '0')}`));
  mocks.set('wall2_tasks_lists', () => (knob('lists') === 'one' ? BUCKETS.slice(0, 1).map((b) => b.name) : knob('lists') === 'many' ? many() : BUCKETS.map((b) => b.name)));
  mocks.set('wall2_tasks_next', () => tasks.slice(0, 3).map((t) => toItem(t)));
  mocks.set('wall2_open_task', () => undefined);
  // Quick add: the new task joins the mock board (a due of 99 days stands for "none").
  let added = 0;
  mocks.set('wall2_task_add', (args) => {
    const lane = args?.lane;
    const title = typeof args?.title === 'string' ? args.title : '';
    if (title.trim() === '' || (lane !== 'q1' && lane !== 'q2' && lane !== 'q3' && lane !== 'q4')) throw new Error('Invalid task');
    // `?addfail=1` makes every add fail, to show the plain reason.
    if (knob('addfail') === '1') throw new Error('The service answered 500');
    // `?addfail=2` is a timeout: the long reason that wraps to two lines in the control row.
    if (knob('addfail') === '2') throw new Error('Could not reach the service');
    added += 1;
    const id = `add${added}`;
    board = [...board, { id, title, quadrant: lane, due: args?.due === 'today' ? 0 : args?.due === 'tomorrow' ? 1 : 99, allDay: true, hour: 0, estimate: null, tags: [], bucket: 0 }];
    return id;
  });
  // List: the task moves to a named list on the mock board (Meet's add chain writes it after the add). `?listfail=1` makes every change fail
  // (a plain reason); `?listfail=2` is a timeout; `?listfail=wait` never answers.
  mocks.set('wall2_task_list', async (args) => {
    const at = BUCKETS.findIndex((b) => typeof args?.list === 'string' && b.name.toLowerCase() === args.list.trim().toLowerCase());
    if (typeof args?.id !== 'string' || at < 0) throw new Error('Unknown list');
    if (knob('listfail') === 'wait') await new Promise(() => {});
    if (knob('listfail') === '1') throw new Error('The service answered 500');
    if (knob('listfail') === '2') throw new Error('Could not reach the service');
    board = board.map((t) => (t.id === args.id ? { ...t, bucket: at } : t));
  });
  // Move: the task joins the lane on the mock board (`clear` leaves it unrated). `?movefail=1` makes every move fail (a plain reason); `?movefail=2` is a timeout.
  mocks.set('wall2_task_move', async (args) => {
    const lane = args?.lane;
    if (typeof args?.id !== 'string' || (lane !== 'q1' && lane !== 'q2' && lane !== 'q3' && lane !== 'q4' && lane !== 'clear')) throw new Error('Invalid task');
    // `?movefail=wait` never answers, so the "Moving" state holds still for a still picture.
    if (knob('movefail') === 'wait') await new Promise(() => {});
    if (knob('movefail') === '1') throw new Error('The service answered 500');
    if (knob('movefail') === '2') throw new Error('Could not reach the service');
    sweepFail();
    board = board.map((t) => (t.id === args.id ? { ...t, quadrant: lane === 'clear' ? null : lane } : t));
  });
  // Due: the task's date changes on the mock board. `?duefail=1` makes every change fail (a plain reason); `?duefail=2` is a timeout; `?duefail=wait` never answers.
  // `?repeat=1` makes every mock task repeat, so a due clear (row menu or editor) asks "Clear due and stop repeating?" first.
  const repeating = new Set<string>();
  const repeats = (id: string) => knob('repeat') === '1' && !repeating.has(id);
  /** A due clear: asks first on a repeat unless `stopRepeat` came, as Rust does; a clear that stops a repeat says so. */
  // The repeat question names the version it asked about, as Rust does; Stop repeating must send it back.
  const MOCK_STAMP = '2026-01-01T00:00:00.000Z';
  const clearAnswer = (id: string, stopRepeatAt: unknown) => {
    if (repeats(id) && stopRepeatAt !== MOCK_STAMP) return { needsConfirm: true, repeatCleared: false, updatedAt: MOCK_STAMP };
    const cleared = repeats(id);
    if (cleared) repeating.add(id);
    return { needsConfirm: false, repeatCleared: cleared };
  };
  mocks.set('wall2_task_due', async (args) => {
    const choice = args?.due;
    if (typeof args?.id !== 'string' || typeof choice !== 'string') throw new Error('Invalid task');
    const fields = dueFields(choice, new Date(reviewNow ? reviewNow() : Date.now()));
    if (fields === null) throw new Error('Invalid due');
    if (knob('duefail') === 'wait') await new Promise(() => {});
    if (knob('duefail') === '1') throw new Error('The service answered 500');
    if (knob('duefail') === '2') throw new Error('Could not reach the service');
    sweepFail();
    const answer = choice === 'clear' ? clearAnswer(args.id, args.stopRepeatAt) : { needsConfirm: false, repeatCleared: false };
    if (answer.needsConfirm) return answer;
    board = board.map((t) => (t.id === args.id ? { ...t, dueSet: fields } : t));
    return answer;
  });
  // Snooze: the slot's day lands on the mock board (the two later today hours set only an alarm, which the board does not show).
  // `?snoozefail=1` makes every snooze fail (a plain reason); `?snoozefail=2` is a timeout; `?snoozefail=wait` never answers.
  mocks.set('wall2_task_snooze', async (args) => {
    const slot = args?.slot;
    if (typeof args?.id !== 'string' || typeof slot !== 'string') throw new Error('Invalid task');
    sweepFail();
    if (knob('snoozefail') === 'wait') await new Promise(() => {});
    if (knob('snoozefail') === '1') throw new Error('The service answered 500');
    if (knob('snoozefail') === '2') throw new Error('Could not reach the service');
    const now = new Date(Date.now());
    const allDay = (d: Date) => ({ due_at: `${dayKey(d)}T00:00:00Z`, due_is_all_day: true });
    let fields: { due_at: string | null; due_is_all_day: boolean } | undefined;
    if (slot === 'clear') {
      const answer = clearAnswer(args.id, args.stopRepeatAt);
      if (answer.needsConfirm) return answer;
      board = board.map((t) => (t.id === args.id ? { ...t, dueSet: { due_at: null, due_is_all_day: false } } : t));
      return answer;
    }
    if (slot === 'tomorrow_am' || slot === 'tomorrow_pm') fields = allDay(dayFrom(now, 1));
    else if (slot === 'weekend') fields = allDay(dayFrom(now, 6 - now.getDay()));
    else if (slot === 'next_mon') fields = allDay(nextWeekMonday(now));
    else if (slot === 'next_tue') fields = allDay(dayFrom(nextWeekMonday(now), 1));
    else if (slot.startsWith('date:')) {
      const m = /^date:(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(slot);
      if (!m) throw new Error('Invalid snooze');
      fields =
        m[4] === undefined
          ? { due_at: `${m[1]}-${m[2]}-${m[3]}T00:00:00Z`, due_is_all_day: true }
          : { due_at: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).toISOString(), due_is_all_day: false };
    } else if (slot !== 'later:13' && slot !== 'later:18') throw new Error('Invalid snooze');
    if (fields) board = board.map((t) => (t.id === args.id ? { ...t, dueSet: fields } : t));
    return { needsConfirm: false, repeatCleared: false };
  });
  // Turn into note and Delete: the task leaves the mock board. `?notefail=1` / `?delfail=1` fail with a plain reason, `=2` is a
  // timeout, `=wait` never answers. A row `?devops=<id>` marked is refused, as Rust does.
  const leaves = (name: 'notefail' | 'delfail', refusal: string) => async (args?: Record<string, unknown>) => {
    if (typeof args?.id !== 'string' || !board.some((t) => t.id === args.id)) throw new Error('Unknown task');
    if (knob('devops') === args.id) throw new Error(refusal);
    if (knob(name) === 'wait') await new Promise(() => {});
    if (knob(name) === '1') throw new Error('The service answered 500');
    if (knob(name) === '2') throw new Error('Could not reach the service');
    board = board.filter((t) => t.id !== args.id);
    return { already: false };
  };
  mocks.set('wall2_task_kind', leaves('notefail', 'On the DevOps board: change it in AE Tasks'));
  mocks.set('wall2_task_delete', leaves('delfail', 'On the DevOps board: delete it in AE Tasks'));
  // Title and time (the board's editor). `?editfail=1` makes both fail with a plain reason.
  mocks.set('wall2_task_title', async (args) => {
    const title = typeof args?.title === 'string' ? args.title.trim() : '';
    if (typeof args?.id !== 'string' || title === '' || title.length > 200) throw new Error('Invalid task');
    if (knob('editfail') === '1') throw new Error('The service answered 500');
    board = board.map((t) => (t.id === args.id ? { ...t, title } : t));
  });
  mocks.set('wall2_task_time', async (args) => {
    const day = typeof args?.due === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(args.due) : null;
    const time = args?.time;
    if (typeof args?.id !== 'string' || !day || (time !== null && (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))) throw new Error('Invalid time');
    if (knob('editfail') === '1') throw new Error('The service answered 500');
    const [y, m, d] = [Number(day[1]), Number(day[2]), Number(day[3])];
    const fields =
      time === null
        ? { due_at: `${args.due}T00:00:00Z`, due_is_all_day: true }
        : { due_at: new Date(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3))).toISOString(), due_is_all_day: false };
    board = board.map((t) => (t.id === args.id ? { ...t, dueSet: fields } : t));
  });
  // Estimate: the task's estimate changes on the mock board. `?estfail=1` makes every change fail (a plain reason); `?estfail=2` is a timeout; `?estfail=wait` never answers.
  mocks.set('wall2_task_estimate', async (args) => {
    const choice = args?.estimate;
    if (typeof args?.id !== 'string' || typeof choice !== 'string') throw new Error('Invalid task');
    if (!['15', '30', '45', '60plus', 'clear'].includes(choice)) throw new Error('Invalid estimate');
    if (knob('estfail') === 'wait') await new Promise(() => {});
    if (knob('estfail') === '1') throw new Error('The service answered 500');
    if (knob('estfail') === '2') throw new Error('Could not reach the service');
    const estimate = choice === 'clear' ? null : (choice as Est);
    board = board.map((t) => (t.id === args.id ? { ...t, estimate } : t));
  });
  // Tags: the list the menu shows (`?tagsmany=1` adds enough to scroll, with the longest name the app keeps), and the write. The mock store rewrites
  // the alias "biz dev" to "business development" on save, as the real one does. `?tagfail=1` makes every change fail (a plain reason); `?tagfail=2` is a
  // timeout; `?tagfail=wait` never answers.
  const tagList = () => {
    // `?tagalias=1` lists "Biz Dev", the spelling the mock store rewrites to "Business Development" on save.
    const base = [
      ...Object.entries(TAG_META)
        .filter(([, m]) => m.label !== 'Business Development' || knob('tagalias') !== '1')
        .map(([key, m]) => ({ ...m, key })),
      ...(knob('tagalias') === '1' ? [{ label: 'Biz Dev', icon: null, color: null, key: 'biz dev' }] : []),
    ];
    if (knob('tagsmany') !== '1') return base;
    const extra = ['Reading', 'Travel', 'Health', 'Taxes', 'Vendors', 'Hiring', 'Legal', 'Archive', 'Someday'].map((label) => ({ label, icon: null, color: null, key: label.toLowerCase() }));
    return [...base, ...extra, { label: 'Quarterly Planning And Open Items Review', icon: 'ruler', color: 'khaki', key: 'quarterly planning and open items review' }];
  };
  mocks.set('wall2_task_tag_list', () => tagList());
  mocks.set('wall2_task_tags', async (args) => {
    const keys = args?.tags;
    if (typeof args?.id !== 'string' || !Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) throw new Error('Invalid task');
    if (keys.length > 8 && keys.length > (board.find((t) => t.id === args.id)?.tags.length ?? 0)) throw new Error('A task holds 8 tags at most. Remove one before adding another');
    if (knob('tagfail') === 'wait') await new Promise(() => {});
    if (knob('tagfail') === '1') throw new Error('The service answered 500');
    if (knob('tagfail') === '2') throw new Error('Could not reach the service');
    const stored: string[] = [];
    for (const k of keys as string[]) {
      const key = k.trim().toLowerCase() === 'biz dev' ? 'business development' : k;
      if (!stored.some((x) => x.toLowerCase() === key.toLowerCase())) stored.push(key);
    }
    board = board.map((t) => (t.id === args.id ? { ...t, tags: stored } : t));
    return stored.map(mockTag);
  });
  // Subtask tick: the subtask's done changes on the mock board. `?subfail=1` makes every tick fail (a plain reason); `?subfail=2` is a timeout; `?subfail=wait` never answers.
  mocks.set('wall2_subtask_done', async (args) => {
    if (typeof args?.taskId !== 'string' || typeof args?.subId !== 'string' || typeof args?.done !== 'boolean') throw new Error('Invalid task');
    if (!mockSubtasks(args.taskId, extraOf(args.taskId)?.sub).some((x) => x.id === args.subId)) throw new Error('Unknown subtask');
    if (knob('subfail') === 'wait') await new Promise(() => {});
    if (knob('subfail') === '1') throw new Error('The service answered 500');
    if (knob('subfail') === '2') throw new Error('Could not reach the service');
    subTicked.set(`${args.taskId}/${args.subId}`, args.done);
    return args.done;
  });
  // The checklist pop-out: the read and the tick of one line. `?checkfail=1` makes every tick fail (a plain reason), `?checkfail=2` is a
  // timeout, `?checkfail=stale` answers as if the notes changed after the read.
  let checkVer = 0;
  const hex = (n: number) => n.toString(16).padStart(16, '0');
  const checkView = (id: string) => {
    const list = checklists.get(id) ?? [];
    // A fold for each run of one group (each `## Group` heading in real notes).
    let fold = 0;
    const items = list.map((c, index) => {
      if (c.group !== null && (index === 0 || list[index - 1]!.group !== c.group)) fold++;
      return { index, ...c, fold, line_hash: hex(index + 1) };
    });
    return { items, block_hash: hex(0xb10c0000 + checkVer), done: list.filter((c) => c.done).length, total: list.length };
  };
  const checkTask = (id: unknown) => {
    if (typeof id !== 'string' || !board.some((b) => b.id === id)) throw new Error('Unknown task');
    return id;
  };
  mocks.set('wall2_task_checklist', async (args) => {
    const id = checkTask(args?.id);
    await new Promise((r) => setTimeout(r, 120));
    return checkView(id);
  });
  mocks.set('wall2_task_check_line', async (args) => {
    const id = checkTask(args?.id);
    await new Promise((r) => setTimeout(r, 250));
    const list = checklists.get(id);
    const at = typeof args?.index === 'number' ? args.index : -1;
    if (knob('checkfail') === '1') throw new Error('The service answered 500');
    if (knob('checkfail') === '2') throw new Error('Could not reach the service');
    if (knob('checkfail') === 'stale' || !list?.[at] || args?.blockHash !== hex(0xb10c0000 + checkVer) || args?.lineHash !== hex(at + 1)) throw new Error('The checklist changed; open it again');
    list[at] = { ...list[at]!, done: args?.done === true };
    return checkView(id);
  });
  // `?sweepfail=1` makes the Friday sweep's four writes (Next week, Move, Close, Snooze) fail with a plain reason, so the card can show it.
  const sweepFail = () => {
    if (knob('sweepfail') === '1') throw new Error('The service answered 500');
  };
  mocks.set('wall2_task_done', (args) => {
    sweepFail();
    tasks = tasks.filter((t) => t.id !== args?.id);
    board = board.filter((t) => t.id !== args?.id);
  });
  mocks.set('wall2_tasks_summary', (args) => {
    const tag = typeof args?.tag === 'string' ? args.tag.trim().toLowerCase() : null;
    const notTag = typeof args?.notTag === 'string' ? args.notTag.trim().toLowerCase() : null;
    const list = typeof args?.list === 'string' ? args.list.trim().toLowerCase() : null;
    const due = args?.due === 'today';
    const bucket = list === null ? null : BUCKETS.findIndex((b) => b.name.toLowerCase() === list);
    const has = (t: MockTask, want: string) => t.tags.some((x) => x.toLowerCase() === want);
    let open = tasks
      .filter((t) => tag === null || has(t, tag))
      .filter((t) => notTag === null || !has(t, notTag))
      .filter((t) => bucket === null || t.bucket === bucket);
    const tomorrow = open.filter((t) => t.due === 1);
    // The due filter keeps today and overdue, overdue first (the real read does the same).
    if (due) open = [...open.filter((t) => t.due < 0 && inDue(t)), ...open.filter((t) => t.due === 0)];
    // Home's chores ask for more rows (`limit`, 1 to 20; 60 with the due filter); everyone else gets three.
    const cap = due ? 60 : 20;
    const limit = typeof args?.limit === 'number' ? Math.min(cap, Math.max(1, Math.floor(args.limit))) : 3;
    return {
      next: open.slice(0, limit).map((t) => toItem(t, tag)),
      remaining: Math.max(0, open.length - limit),
      dueTomorrow: { count: tomorrow.length, estMinutes: tomorrow.reduce((sum, t) => sum + estMinutes(t.estimate), 0) },
      ...(due ? { dueToday: open.length } : {}),
    };
  });
}
