import { afterEach, expect, it } from 'vitest';
import { mocks } from '../bridge/tauri';
import { boardReadDone, isLocked, resetLocksForTests, settleLock, tryLock } from './addFlow';
import { FOLLOWUPS_KEY, RECENT_KEY, byMeeting, cleanFollowups, emptyState, ingest, loadFollowups, markHandled, noteRecentTask, pending, prune, recentTitles, saveFollowups, tickedFirst } from './followupsModel';
import { selectPending, useFollowups } from './followupsStore';

const DAY = 86_400_000;
const T0 = new Date(2026, 11, 9, 10, 0).getTime();
const M1 = { key: 'm1', title: 'Quarterly review', start: '2026-12-09T09:00:00-08:00', end: '2026-12-09T09:45:00-08:00' };
const M2 = { key: 'm2', title: 'Design sync', start: '2026-12-09T08:00:00-08:00', end: '2026-12-09T08:30:00-08:00' };
const RAW = {
  krisp: 'ready',
  summary: ['Agreed the new timeline', 'Budget stays as it is'],
  suggestions: [
    { id: 'k:m1:0', title: 'Send the revised quote', dueWords: 'Friday', due: '2026-12-11', mine: true, source: 'krisp', quote: 'I will send it Friday' },
    { id: 'k:m1:1', title: 'Share the slides', dueWords: null, due: null, mine: true, source: 'krisp', quote: null },
    { id: 'k:m1:2', title: 'Book the follow-up call', due: 'next week', mine: false, source: 'brief' },
  ],
};

afterEach(() => {
  localStorage.clear();
  mocks.clear();
  resetLocksForTests();
});

it('the brief followups are checked field by field', () => {
  const f = cleanFollowups(RAW)!;
  expect(f.krisp).toBe('ready');
  expect(f.summary).toEqual(['Agreed the new timeline', 'Budget stays as it is']);
  expect(f.suggestions.map((s) => s.id)).toEqual(['k:m1:0', 'k:m1:1', 'k:m1:2']);
  // A date that is not YYYY-MM-DD is dropped, the rest kept.
  expect(f.suggestions[2]).toMatchObject({ due: null, mine: false, source: 'brief' });
  // Bad ids, empty titles and duplicates are left out; at most 12 suggestions and 5 summary lines.
  const many = cleanFollowups({
    krisp: 'unknown',
    summary: Array.from({ length: 9 }, (_, i) => `line ${i}`),
    suggestions: [{ id: 'bad id!', title: 'x' }, { id: 'a', title: '   ' }, { id: 'b', title: 'ok' }, { id: 'b', title: 'again' }, ...Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, title: `t${i}` }))],
  })!;
  expect(many.krisp).toBe('waiting');
  expect(many.summary).toHaveLength(5);
  expect(many.suggestions).toHaveLength(12);
  expect(many.suggestions[0]).toMatchObject({ id: 'b', title: 'ok' });
  expect(cleanFollowups(null)).toBeNull();
});

it('the queue keeps first sight, never brings a handled id back, and is keyed by suggestion id', () => {
  const f = cleanFollowups(RAW)!;
  let s = ingest(emptyState(), M1, f, T0);
  expect(s.queue.map((q) => q.id)).toEqual(['k:m1:0', 'k:m1:1', 'k:m1:2']);
  expect(ingest(s, M1, f, T0 + 1000)).toBe(s);
  s = markHandled(s, ['k:m1:1'], 'added', T0);
  s = markHandled(s, ['k:m1:2'], 'dropped', T0);
  expect(s.queue.map((q) => q.id)).toEqual(['k:m1:0']);
  expect(ingest(s, M1, f, T0 + 2000).queue.map((q) => q.id)).toEqual(['k:m1:0']);
  expect(s.handled['k:m1:2']).toEqual({ how: 'dropped', at: T0 });
});

it('pending leaves out what an open or recently done task already covers', () => {
  const s = ingest(emptyState(), M1, cleanFollowups(RAW), T0);
  expect(pending(s, ['SEND the revised quote!'], []).map((q) => q.id)).toEqual(['k:m1:1', 'k:m1:2']);
  expect(pending(s, [], ['share the slides']).map((q) => q.id)).toEqual(['k:m1:0', 'k:m1:2']);
});

it('old entries are pruned: a week for the queue, 30 days for the handled marks', () => {
  let s = ingest(emptyState(), M1, cleanFollowups(RAW), T0);
  s = markHandled(s, ['k:m1:0'], 'added', T0);
  expect(prune(s, T0 + 8 * DAY).queue).toEqual([]);
  expect(prune(s, T0 + 8 * DAY).handled).toHaveProperty('k:m1:0');
  expect(prune(s, T0 + 31 * DAY).handled).toEqual({});
});

it('groups by meeting, oldest first, and ticks yours with a date', () => {
  let s = ingest(emptyState(), M1, cleanFollowups(RAW), T0);
  s = ingest(s, M2, cleanFollowups({ suggestions: [{ id: 'b:m2:0', title: 'Fix the header' }] }), T0);
  expect(byMeeting(s.queue).map((g) => [g.key, g.items.length])).toEqual([
    ['m2', 1],
    ['m1', 3],
  ]);
  expect(s.queue.filter(tickedFirst).map((q) => q.id)).toEqual(['k:m1:0']);
});

it('saved state loads back checked, and junk loads as empty', () => {
  const s = ingest(emptyState(), M1, cleanFollowups(RAW), T0);
  saveFollowups(s);
  expect(loadFollowups(localStorage, T0)).toEqual(s);
  localStorage.setItem(FOLLOWUPS_KEY, '{"queue":[{"id":"x y","title":"t"}],"handled":{"ok":{"how":"eaten","at":1}}}');
  expect(loadFollowups(localStorage, T0)).toEqual(emptyState());
  localStorage.setItem(FOLLOWUPS_KEY, 'not json');
  expect(loadFollowups(localStorage, T0)).toEqual(emptyState());
});

it('recent titles last 14 days', () => {
  noteRecentTask('Send the Revised quote', localStorage, T0);
  expect(recentTitles(localStorage, T0 + DAY)).toEqual(['send the revised quote']);
  expect(recentTitles(localStorage, T0 + 15 * DAY)).toEqual([]);
  localStorage.setItem(RECENT_KEY, '{"x":1}');
  expect(recentTitles(localStorage, T0)).toEqual([]);
});

it('the store reads the board for the dedupe and frees the Add locks taken before the read', async () => {
  useFollowups.setState({ state: emptyState(), openTitles: [], openTasks: [] });
  useFollowups.getState().see(M1, cleanFollowups(RAW));
  expect(JSON.parse(localStorage.getItem(FOLLOWUPS_KEY)!).queue).toHaveLength(3);
  expect(tryLock('k:m1:0')).toBe(true);
  settleLock('k:m1:0');
  await new Promise((r) => setTimeout(r, 2));
  mocks.set('wall2_tasks_board', () => [{ id: 't1', title: 'Share the slides', due: null }]);
  await useFollowups.getState().readBoard();
  expect(isLocked('k:m1:0')).toBe(false);
  expect(selectPending(useFollowups.getState()).map((q) => q.id)).toEqual(['k:m1:0', 'k:m1:2']);
  useFollowups.getState().handle(['k:m1:0'], 'added');
  expect(selectPending(useFollowups.getState()).map((q) => q.id)).toEqual(['k:m1:2']);
  // A failed read keeps the last good one and the locks.
  tryLock('k:m1:2');
  settleLock('k:m1:2');
  mocks.set('wall2_tasks_board', () => {
    throw new Error('down');
  });
  await useFollowups.getState().readBoard();
  expect(isLocked('k:m1:2')).toBe(true);
  expect(useFollowups.getState().openTitles).toEqual(['Share the slides']);
  boardReadDone(Date.now() + 10);
});
