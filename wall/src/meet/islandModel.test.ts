import { describe, expect, it } from 'vitest';
import { BRIEF_CLIENT, BRIEF_EMPTY } from '../bridge/devMocks/meetBrief';
import { actionLine, invitedLine, inviteSize, layoutOf, pickUpNext, replyTally, sectionsOf, splitBullets, upNextWhen } from './islandModel';
import type { Meeting, MeetingDetails } from './model';

const NOW = Date.parse('2026-11-12T12:00:00Z');
const d = (over: Partial<MeetingDetails> = {}): MeetingDetails => ({ calledBy: null, people: [], peopleMore: 0, invite: null, ...over });
const mtg = (title: string, start: string, details: MeetingDetails | null): Meeting => ({ key: title, accountId: 'a', title, start, end: new Date(Date.parse(start) + 3_600_000).toISOString(), canJoin: false, details });

it('splits a note into its own lines, else its sentences, at most four', () => {
  expect(splitBullets('One. Two! Three? Four. Five.')).toEqual(['One.', 'Two!', 'Three?', 'Four.']);
  expect(splitBullets('- first line\n- second, still one.')).toEqual(['first line', 'second, still one.']);
  expect(splitBullets(null)).toEqual([]);
});

it('an action is done with a done mark or a sent note at its end', () => {
  expect(actionLine('You: send revised pricing (sent Nov 11)')).toEqual({ text: 'You: send revised pricing (sent Nov 11)', done: true });
  expect(actionLine('[x] Share the summary')).toEqual({ text: 'Share the summary', done: true });
  expect(actionLine('Jo, load test results').done).toBe(false);
});

it('sections from a client brief: Krisp note as Last time, the mail thread, the CRM note left out', () => {
  const s = sectionsOf(BRIEF_CLIENT, d({ people: [{ name: 'Priya Calder', reply: 'yes' }] }), NOW, false);
  expect(s.last).toMatchObject({ id: 'i2', when: 'Sep 18 · Krisp', bullets: ['Reporting is stable; they want a dashboard refresh in Q1.'] });
  expect(s.threads.map((t) => t.title)).toEqual(['Re: renewal terms for next year']);
  expect(s.threads[0].sub).toBe('Priya Calder · Email');
  expect(s.known).toBe(true);
  expect(layoutOf(s)).toBe('two');
});

it('the CRM note is the fallback for Last time; on air nothing from the brief is kept', () => {
  const noKrisp = { ...BRIEF_CLIENT, items: BRIEF_CLIENT.items.filter((i) => i.source !== 'note') };
  expect(sectionsOf(noKrisp, null, NOW, false).last?.when).toBe('Oct 21 · CRM');
  const air = sectionsOf(BRIEF_CLIENT, d({ invite: 'Agenda' }), NOW, true);
  expect(air.last).toBeNull();
  expect(air.threads).toEqual([]);
  expect(air.agenda).toBe('Agenda');
});

it('a failed source puts its amber line in its section; not set up stays quiet', () => {
  const s = sectionsOf({ ...BRIEF_CLIENT, sources: { ...BRIEF_CLIENT.sources, mail: 'failed', chats: 'not-set-up' } }, null, NOW, false);
  expect(s.failed).toEqual({ threads: 'Mail could not be read, so threads may be missing' });
});

it('layouts: one column with only one side, people alone fill the card, else none', () => {
  expect(layoutOf(sectionsOf(BRIEF_EMPTY, d({ invite: 'Hi' }), NOW, false))).toBe('one');
  const ppl = sectionsOf(BRIEF_EMPTY, d({ people: [{ name: 'Alex Moreno', reply: 'yes' }] }), NOW, false);
  expect(layoutOf(ppl)).toBe('people');
  expect(ppl.known).toBe(false);
  expect(layoutOf(sectionsOf(null, null, NOW, false))).toBe('none');
});

it('reply tally and invited line', () => {
  const people = [
    { name: 'A', reply: 'yes' as const },
    { name: 'B', reply: 'no' as const },
    { name: 'C', reply: 'none' as const },
  ];
  expect(replyTally(people)).toBe('1 yes, 1 no, 1 no reply');
  expect(invitedLine(d({ people, peopleMore: 2 }))).toBe('5 invited, 1 yes');
  expect(invitedLine(d())).toBe('Just you');
});

it('Up next is the first later meeting today or tomorrow with anything on file', () => {
  const bare = mtg('Blocked', '2026-11-12T14:00:00Z', null);
  const forum = mtg('Forum', '2026-11-12T15:00:00Z', d({ people: [{ name: 'A', reply: 'yes' }] }));
  const far = mtg('Later', '2026-11-15T15:00:00Z', d({ invite: 'x' }));
  expect(pickUpNext([bare, forum, far], NOW)?.title).toBe('Forum');
  expect(pickUpNext([bare, far], NOW)).toBeUndefined();
});

it('Up next says the time and how long, or Tomorrow', () => {
  const start = NOW + 90 * 60_000;
  expect(upNextWhen(start, NOW)).toMatch(/, in 90 min$/);
  expect(upNextWhen(NOW + 26 * 3_600_000, NOW)).toMatch(/^Tomorrow, /);
});

it('a short agenda is set larger', () => {
  expect(inviteSize('x'.repeat(150))).toBe('l');
  expect(inviteSize('x'.repeat(151))).toBe('m');
  expect(inviteSize('x'.repeat(301))).toBe('s');
});

describe('Up next only names a meeting that has not started', () => {
  const mk = (title: string, startMin: number): Meeting => ({ key: title, accountId: 'a', title, start: new Date(NOW + startMin * 60_000).toISOString(), end: new Date(NOW + (startMin + 60) * 60_000).toISOString(), canJoin: false, details: { calledBy: null, people: [{ name: 'Alex Moreno', reply: 'yes' }], peopleMore: 0, invite: null } });
  it('skips a meeting that started and picks the next one that has not', () => {
    expect(pickUpNext([mk('Started', -10), mk('Later', 30)], NOW)?.title).toBe('Later');
    expect(pickUpNext([mk('Started', -10), mk('Now', 0)], NOW)).toBeUndefined();
  });
  it('never prints "in 1 min" for a start at or before now', () => {
    expect(upNextWhen(NOW - 30_000, NOW)).not.toMatch(/in \d+ min/);
    expect(upNextWhen(NOW, NOW)).not.toMatch(/in \d+ min/);
    expect(upNextWhen(NOW + 30_000, NOW)).toMatch(/, in 1 min$/);
  });
});
