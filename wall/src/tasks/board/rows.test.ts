import { expect, it } from 'vitest';
import { agesText, detailFacts, marksWords, rowMarks, type TaskItem } from '../model';

const NOW = new Date(2026, 10, 11, 10, 0);
const base: TaskItem = { id: 'a', title: 'A', due_at: null, due_is_all_day: true, quadrant: 'q4' };

it('says the marks in words, only the ones present', () => {
  expect(marksWords(base)).toBeNull();
  expect(marksWords({ ...base, subtasks_total: 5, subtasks_done: 2, has_notes: true, links: 3, files: 1 })).toBe('2 of 5 subtasks, notes, 3 links, 1 file');
  expect(marksWords({ ...base, links: 1, files: 2 })).toBe('1 link, 2 files');
});

it('distrusts bad counts', () => {
  expect(rowMarks({ ...base, subtasks_total: 2, subtasks_done: 9 })).toMatchObject({ subTotal: 2, subDone: 2 });
  expect(rowMarks({ ...base, links: -3, files: Number.NaN })).toMatchObject({ links: 0, files: 0 });
});

it('lists the open row facts', () => {
  expect(detailFacts({ ...base, subtasks_total: 5, subtasks_done: 2, has_notes: true, links: 3, files: 1, comment_count: 2 })).toEqual(['2 of 5 subtasks done', 'Has notes', '3 links', '1 file', '2 comments']);
  expect(detailFacts(base)).toEqual([]);
});

it('writes added and updated by local calendar days', () => {
  const at = (d: number, h = 12) => new Date(2026, 10, 11 - d, h).toISOString();
  expect(agesText({ created_at: new Date(2026, 10, 3, 9).toISOString(), updated_at: at(2) }, NOW)).toBe('Added Nov 3, updated 2 days ago');
  // 23:50 yesterday is one calendar day ago, not zero.
  expect(agesText({ created_at: at(5), updated_at: new Date(2026, 10, 10, 23, 50).toISOString() }, NOW)).toBe('Added Nov 6, updated yesterday');
  expect(agesText({ created_at: at(0, 8), updated_at: at(0, 9) }, NOW)).toBe('Added Nov 11');
  expect(agesText({ created_at: at(40), updated_at: at(20) }, NOW)).toBe('Added Oct 2, updated on Oct 22');
  // A date outside this year carries its year.
  expect(agesText({ created_at: new Date(2025, 10, 3, 9).toISOString(), updated_at: new Date(2025, 11, 20, 9).toISOString() }, NOW)).toBe('Added Nov 3, 2025, updated on Dec 20, 2025');
  expect(agesText({ created_at: 'junk', updated_at: undefined }, NOW)).toBeNull();
});
