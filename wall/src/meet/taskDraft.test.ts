import { expect, it } from 'vitest';
import { DEFAULT_ESTIMATE, DEFAULT_QUADRANT, QUADRANTS, draftFacts, draftProblem, dueLabel, duePicks, proposalDraft, timeLabel, type TaskDraft } from './taskDraft';

// Wednesday 9 December 2026, 10:57 local.
const NOW = new Date(2026, 11, 9, 10, 57);
const KNOWN = {
  lists: ['AE Work', 'Home chores'],
  tags: [
    { label: 'Northwind', key: 'northwind', color: 'green' },
    { label: 'Follow up', key: 'follow-up', color: 'blue' },
  ],
};

it('quick picks are Today, Tomorrow, the next Friday and the next Monday', () => {
  expect(duePicks(NOW)).toEqual([
    { id: '2026-12-09', label: 'Today' },
    { id: '2026-12-10', label: 'Tomorrow' },
    { id: '2026-12-11', label: 'Fri 11' },
    { id: '2026-12-14', label: 'Mon 14' },
  ]);
  // On a Friday the next Friday is a week on, never today.
  expect(duePicks(new Date(2026, 11, 11, 9))[2]).toEqual({ id: '2026-12-18', label: 'Fri 18' });
  // On a Monday the next Monday is a week on; across a month end the dates roll over.
  expect(duePicks(new Date(2026, 10, 30, 9))[3]).toEqual({ id: '2026-12-07', label: 'Mon 7' });
});

it('the quadrants are in AE Tasks order: Q1, Q3 on top, Q2, Q4 under them', () => {
  expect(QUADRANTS.map((q) => `${q.code} ${q.label}`)).toEqual(['Q1 Urgent + Important', 'Q3 Important', 'Q2 Urgent', 'Q4 Neither']);
});

it('a proposal with only a title takes the defaults', () => {
  expect(proposalDraft({ title: '  Send the revised quote ' }, KNOWN, NOW)).toEqual({
    title: 'Send the revised quote',
    due: null,
    time: null,
    allDay: false,
    quadrant: DEFAULT_QUADRANT,
    estimate: DEFAULT_ESTIMATE,
    list: 'AE Work',
    tags: [],
  });
  // The default list is used only when the lists read has it.
  expect(proposalDraft({ title: 'x' }, { lists: ['Other'], tags: [] }, NOW)?.list).toBeNull();
});

it('a full proposal keeps every value from the closed sets, in the known spelling', () => {
  const d = proposalDraft({ title: 'Book the venue', due: '2026-12-11', time: '13:00', list: 'home CHORES', quadrant: 'q1', estimate: '60plus', tags: ['NORTHWIND', 'Follow up'] }, KNOWN, NOW);
  expect(d).toEqual({ title: 'Book the venue', due: '2026-12-11', time: '13:00', allDay: false, quadrant: 'q1', estimate: '60plus', list: 'Home chores', tags: ['northwind', 'follow-up'] });
  expect(proposalDraft({ title: 'x', due: '2026-12-11' }, KNOWN, NOW)?.allDay).toBe(true);
});

it('a proposal with any value outside the closed sets does not show', () => {
  const bad: Record<string, unknown>[] = [
    { title: '' },
    { title: 'a‮b' },
    { title: 'x'.repeat(121) },
    { title: 42 },
    { title: 'x', quadrant: 'q5' },
    { title: 'x', quadrant: 'urgent' },
    { title: 'x', estimate: '20' },
    { title: 'x', estimate: 60 },
    { title: 'x', list: 'Secret list' },
    { title: 'x', tags: ['unknown-tag'] },
    { title: 'x', tags: 'northwind' },
    { title: 'x', tags: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { title: 'x', due: '2026-12-08' },
    { title: 'x', due: '2026-02-30' },
    { title: 'x', due: 'Friday' },
    { title: 'x', time: '09:00' },
    { title: 'x', due: '2026-12-10', time: '9am' },
  ];
  for (const p of bad) expect(proposalDraft(p as never, KNOWN, NOW), JSON.stringify(p)).toBeNull();
  expect(proposalDraft(null, KNOWN, NOW)).toBeNull();
});

it('the editor names the first problem of a draft', () => {
  const ok: TaskDraft = { title: 'Fine', due: '2026-12-10', time: '09:00', allDay: false, quadrant: 'q2', estimate: '15', list: 'AE Work', tags: ['northwind'] };
  expect(draftProblem(ok, KNOWN, NOW)).toBeNull();
  expect(draftProblem({ ...ok, title: '  ' }, KNOWN, NOW)).toBe('Type a title first');
  expect(draftProblem({ ...ok, due: '2026-12-01' }, KNOWN, NOW)).toBe('That date has passed');
  expect(draftProblem({ ...ok, due: null }, KNOWN, NOW)).toBe('A time needs a date');
  expect(draftProblem({ ...ok, list: 'Nope' }, KNOWN, NOW)).toBe('Pick a list');
  expect(draftProblem({ ...ok, tags: ['nope'] }, KNOWN, NOW)).toBe('Pick tags from the list');
  expect(draftProblem({ ...ok, list: null, estimate: null }, KNOWN, NOW)).toBeNull();
});

it('labels for dates, times and the facts line', () => {
  expect(dueLabel('2026-12-09', NOW)).toBe('Today');
  expect(dueLabel('2026-12-10', NOW)).toBe('Tomorrow');
  expect(dueLabel('2026-12-11', NOW)).toBe('Fri Dec 11');
  expect(dueLabel('2026-12-04', NOW)).toBe('Overdue · Dec 4');
  expect(dueLabel(null, NOW)).toBe('No date');
  expect(timeLabel('09:00')).toBe('9:00 AM');
  expect(timeLabel('13:00')).toBe('1:00 PM');
  expect(timeLabel('00:30')).toBe('12:30 AM');
  expect(timeLabel(null)).toBe('No time');
  expect(draftFacts({ list: 'AE Work', quadrant: 'q1', estimate: '30' })).toBe('AE Work · Q1 · 30m');
  expect(draftFacts({ list: null, quadrant: 'q4', estimate: null })).toBe('Q4');
});
