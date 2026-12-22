import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetAsk, useAskStore } from '../ask/store';
import { mocks } from '../bridge/tauri';
import { useFocusStore } from '../focus/store';
import { useSignalStore } from '../signals/store';
import { usePlaceStore } from '../state/places';
import { resetTools } from '../tools/store';
import { emptyState, type QueueItem } from './followupsModel';
import { useFollowups } from './followupsStore';
import { Meet } from './Meet';
import { resetMeetStore } from './meetStore';
import { FAST_RETRY_MS, REFRESH_MS } from './model';

// A local time, so tomorrow is right in any time zone.
const NOW = new Date(2026, 10, 11, 8, 24).getTime();
const on = (day: number, h: number, min = 0) => new Date(2026, 10, day, h, min).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const ok = (id: string) => ({ id, label: id === 'work' ? 'Work' : 'Second', state: 'ok' });
const down = { id: 'second', label: 'Second', state: 'unavailable' };
const event = (n: number, title: string, from: number, to: number) => ({ key: `a1-${n}`, accountId: 'work', title, start: iso(from), end: iso(to), canJoin: true, canOpen: true, isLive: false, people: n + 2 });
const tomorrow = [event(0, 'Planning check-in', on(12, 9, 30), on(12, 10)), event(1, 'Client onboarding', on(12, 11), on(12, 12)), event(2, 'Quarterly roadmap', on(12, 14), on(12, 15, 15))];
const item = (id: string, title: string): QueueItem => ({ id, title, dueWords: null, due: null, mine: true, source: 'krisp', quote: null, meetingKey: 'm1', meetingTitle: 'Design sync', meetingStart: iso(NOW - 7_200_000), meetingEnd: iso(NOW - 3_600_000), seenAt: NOW });

let next: { accounts: unknown[]; meetings: unknown[] };
let ahead: () => unknown;
let asked = 0;
const page = async () => {
  const r = render(<Meet />);
  await flush(10);
  return r.container;
};
const hero = (c: HTMLElement) => c.querySelector('.meet-hero') as HTMLElement;
const plain = (c: HTMLElement) => {
  expect(c.querySelector('.meet-clear, .meet-nd')).toBeNull();
  expect(c.textContent).not.toMatch(/Nothing until|next 7 days/);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  resetTools();
  resetAsk();
  resetMeetStore();
  asked = 0;
  next = { accounts: [ok('work'), ok('second')], meetings: [] };
  ahead = () => ({ complete: true, events: tomorrow, seq: 1 });
  usePlaceStore.setState({ active: 'meet' });
  useSignalStore.setState({ known: true, call: null, recording: false, browserAv: false, leave: null });
  useAskStore.setState({ meetView: 'today' });
  mocks.set('wall2_meet_next', () => next);
  mocks.set('wall2_meet_ahead', () => {
    asked += 1;
    return ahead();
  });
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  useFollowups.setState({ state: emptyState(), openTasks: [], openTitles: [] });
  usePlaceStore.setState({ active: 'work' });
});

it('a clear day says when the next meeting is and lists that day', async () => {
  const c = await page();
  expect(within(hero(c)).getByText('Clear')).toBeTruthy();
  expect(within(hero(c)).getByText('Nothing until tomorrow')).toBeTruthy();
  expect(within(hero(c)).getByText('Planning check-in at 9:30 AM.')).toBeTruthy();
  const card = screen.getByLabelText('Next day');
  expect(within(card).getByText('Thursday, November 12')).toBeTruthy();
  expect(within(card).getByText('3 meetings, 2 h 45 m')).toBeTruthy();
  expect([...card.querySelectorAll('.meet-nd-n')].map((e) => e.textContent)).toEqual(['Planning check-in', 'Client onboarding', 'Quarterly roadmap']);
  // No brief was read, so no state is shown and there is no brief to open.
  expect(card.querySelector('.meet-nd-chip')).toBeNull();
  expect(within(card).queryByText('Open the brief')).toBeNull();
});

it('nothing for 7 days is one line, with no empty cards', async () => {
  ahead = () => ({ complete: true, events: [] });
  const c = await page();
  expect(within(hero(c)).getByText('Nothing in the next 7 days')).toBeTruthy();
  expect(c.querySelector('.meet-island, .meet-later')).toBeNull();
});

it.each([
  ['a failed read', () => Promise.reject(new Error('failed'))],
  ['a partly failed read', () => ({ complete: false, events: [] })],
])('%s leaves the plain empty page', async (_, answer) => {
  ahead = answer;
  const c = await page();
  expect(asked).toBe(1);
  expect(screen.getByText('Nothing scheduled in the next 24 hours')).toBeTruthy();
  plain(c);
});

it('is not read while an account does not answer, nor by the fast retry that finds it again', async () => {
  next = { accounts: [ok('work'), down], meetings: [] };
  const c = await page();
  expect(asked).toBe(0);
  plain(c);
  next = { accounts: [ok('work'), ok('second')], meetings: [] };
  await flush(FAST_RETRY_MS[0] + 10);
  expect(asked).toBe(0);
  plain(c);
  await flush(REFRESH_MS);
  expect(asked).toBe(1);
  expect(within(hero(c)).getByText('Nothing until tomorrow')).toBeTruthy();
});

it('is not read while a meeting is in the 24 hours', async () => {
  next = { ...next, meetings: [{ key: '1-0', accountId: 'work', title: 'Design review', start: iso(NOW + 600_000), end: iso(NOW + 1_200_000), canJoin: true }] };
  const c = await page();
  expect(asked).toBe(0);
  plain(c);
});

it('goes straight to the normal page when a meeting enters the 24 hours, and stays put on a quiet read', async () => {
  const c = await page();
  const seen: string[] = [];
  const watch = new MutationObserver(() => seen.push(hero(c)?.textContent ?? ''));
  watch.observe(c, { childList: true, subtree: true, characterData: true });
  await flush(REFRESH_MS);
  expect(asked).toBe(2);
  next = { ...next, meetings: [{ key: '2-0', accountId: 'work', title: 'Planning check-in', start: iso(on(12, 9, 30)), end: iso(on(12, 10)), canJoin: true }] };
  await flush(REFRESH_MS);
  watch.disconnect();
  expect(asked).toBe(2);
  expect(c.querySelector('.meet-clear, .meet-nd')).toBeNull();
  expect(hero(c).textContent).toContain('Planning check-in');
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.some((t) => t.includes('Nothing scheduled'))).toBe(false);
});

it('a row opens its meeting, and Back to now returns', async () => {
  const c = await page();
  fireEvent.click(screen.getByLabelText('Show Client onboarding'));
  expect(hero(c).textContent).toContain('Client onboarding');
  expect(hero(c).textContent).toContain('Tomorrow at 11 AM');
  expect(c.querySelector('.meet-nd')).toBeNull();
  fireEvent.click(screen.getByText('Back to now'));
  expect(c.querySelector('.meet-nd')).toBeTruthy();
});

it('a call and On Air keep the next day off the page', async () => {
  const c = await page();
  act(() => useSignalStore.setState({ call: { kind: 'teams', since: NOW, camera: false } }));
  plain(c);
  act(() => useSignalStore.setState({ call: null, recording: true }));
  expect(c.textContent).not.toMatch(/Planning check-in|Client onboarding/);
  plain(c);
  act(() => useSignalStore.setState({ recording: false }));
  expect(c.querySelector('.meet-nd')).toBeTruthy();
});

it('the right card opens on Follow-ups when some wait, a pressed tab wins, and the stored tab stays', async () => {
  useFollowups.setState({ state: { queue: [item('a1', 'Fix the header spacing')], handled: {} } });
  const c = await page();
  const right = () => c.querySelector('.meet-later') as HTMLElement;
  expect(within(right()).getByText('Fix the header spacing')).toBeTruthy();
  expect(useAskStore.getState().meetView).toBe('today');
  // Catch up would list the same items in the middle card.
  expect(c.querySelector('.meet-nd')).toBeTruthy();
  fireEvent.click(within(right()).getByRole('button', { name: /^Today/ }));
  expect(within(right()).queryByText('Fix the header spacing')).toBeNull();
});

it('with no follow-ups the right card stays on Today', async () => {
  const c = await page();
  expect(c.querySelector('.meet-later')?.textContent).toContain('Nothing else today');
});

it('the keys start a 50 minute focus and open a new meeting, and Do Not Disturb is dim while Windows does not say', async () => {
  const made = vi.fn();
  mocks.set('wall2_meet_new_meeting', made);
  const c = await page();
  fireEvent.click(within(hero(c)).getByRole('button', { name: 'New meeting' }));
  expect(made).toHaveBeenCalledTimes(1);
  expect(c.querySelector('[data-role="windows-dnd"]')).toBeNull();
  fireEvent.click(within(hero(c)).getByRole('button', { name: 'Focus 50 min' }));
  expect(useFocusStore.getState().state.status).toBe('running');
  expect(within(hero(c)).getByRole('button', { name: /Focus, 50 min left/ })).toBeTruthy();
  act(() => useFocusStore.getState().stop());
});
