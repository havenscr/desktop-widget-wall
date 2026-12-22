import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetAsk, useAskStore } from '../ask/store';
import { mocks } from '../bridge/tauri';
import { BRIEF_CLIENT } from '../bridge/devMocks/meetBrief';
import { useFocusStore } from '../focus/store';
import { useConnectionsStore } from '../settings/connections';
import { useSignalStore } from '../signals/store';
import { usePlaceStore } from '../state/places';
import { resetTools } from '../tools/store';
import { emptyState, type QueueItem } from './followupsModel';
import { useFollowups } from './followupsStore';
import { Meet } from './Meet';
import { resetMeetStore } from './meetStore';
import { FAST_RETRY_MS, REFRESH_MS } from './model';
import { sharpenKey, useNoteDrafts, useSharpenStore } from './sharpen';
import { BUILDING_GIVE_UP_MS, BUILDING_RETRY_MS, READY_REREAD_MS } from './useBrief';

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

let next: { accounts: unknown[]; meetings: unknown[]; whole?: boolean };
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
  connect([]);
  useSharpenStore.setState({ all: {} });
  useNoteDrafts.setState({ all: {} });
  asked = 0;
  next = { accounts: [ok('work'), ok('second')], meetings: [], whole: true };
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

const all = { ...useConnectionsStore.getState().connections };
const connect = (off: (keyof typeof all)[]) => useConnectionsStore.setState({ connections: { ...all, ...Object.fromEntries(off.map((k) => [k, false])) } });
const right = (c: HTMLElement) => c.querySelector('.meet-later') as HTMLElement;

it('nothing for 7 days is one line, with the right card open on Ask', async () => {
  ahead = () => ({ complete: true, events: [] });
  const c = await page();
  expect(within(hero(c)).getByText('Nothing in the next 7 days')).toBeTruthy();
  expect(c.querySelector('.meet-island')).toBeNull();
  expect(right(c).getAttribute('aria-label')).toBe('Ask');
  // The stored tab is not changed, and a press on this visit wins.
  expect(useAskStore.getState().meetView).toBe('today');
  fireEvent.click(within(right(c)).getByRole('button', { name: /^Today/ }));
  expect(right(c).getAttribute('aria-label')).not.toBe('Ask');
});

it('nothing for 7 days opens Follow-ups when some wait, and has no right card only when Ask is not set up and none wait', async () => {
  ahead = () => ({ complete: true, events: [] });
  connect(['brief']);
  const c = await page();
  expect(right(c)).toBeNull();
  expect(c.querySelector('.meet-no-right')).toBeTruthy();
  act(() => useFollowups.setState({ state: { queue: [item('a1', 'Fix the header spacing')], handled: {} } }));
  expect(within(right(c)).getByText('Fix the header spacing')).toBeTruthy();
  expect(c.querySelector('.meet-no-right')).toBeNull();
});

it('a clear day left on Ask opens on Follow-ups when some wait, and Ask chosen on this visit wins', async () => {
  useAskStore.setState({ meetView: 'ask' });
  useFollowups.setState({ state: { queue: [item('a1', 'Fix the header spacing')], handled: {} } });
  const c = await page();
  expect(right(c).getAttribute('aria-label')).toBe('Follow-ups');
  fireEvent.click(within(right(c)).getByRole('button', { name: 'Ask' }));
  expect(right(c).getAttribute('aria-label')).toBe('Ask');
  await flush(REFRESH_MS);
  expect(right(c).getAttribute('aria-label')).toBe('Ask');
});

const askField = () => screen.getByLabelText('Ask anything') as HTMLInputElement;
const typeAsk = (words: string) => fireEvent.change(askField(), { target: { value: words } });
const waiting = () => useFollowups.setState({ state: { queue: [item('a1', 'Fix the header spacing')], handled: {} } });

it.each([
  ['a failed read', async () => {
    const good = next;
    next = { ...next, accounts: [ok('work'), down], whole: false };
    await flush(REFRESH_MS);
    return async () => {
      next = good;
      await flush(REFRESH_MS);
    };
  }],
  ['On Air', async () => {
    act(() => useSignalStore.setState({ recording: true }));
    return async () => act(() => useSignalStore.setState({ recording: false }));
  }],
  ['a call', async () => {
    act(() => useSignalStore.setState({ call: { kind: 'teams', since: NOW, camera: false } }));
    return async () => act(() => useSignalStore.setState({ call: null }));
  }],
])('Ask pressed on this visit keeps its place and its words over %s', async (_, leave) => {
  waiting();
  const c = await page();
  expect(right(c).getAttribute('aria-label')).toBe('Follow-ups');
  fireEvent.click(within(right(c)).getByRole('button', { name: 'Ask' }));
  typeAsk('When did the second del');
  const back = await leave();
  expect(c.querySelector('.meet-clear')).toBeNull();
  await back();
  expect(c.querySelector('.meet-clear')).toBeTruthy();
  expect(right(c).getAttribute('aria-label')).toBe('Ask');
  expect(askField().value).toBe('When did the second del');
});

it('words typed in an Ask card that opened by itself keep it open, and leaving Meet drops them', async () => {
  ahead = () => ({ complete: true, events: [] });
  const r = render(<Meet />);
  await flush(10);
  typeAsk('When did');
  act(waiting);
  expect(right(r.container).getAttribute('aria-label')).toBe('Ask');
  expect(askField().value).toBe('When did');
  r.unmount();
  expect(useAskStore.getState().typed).toBe('');
  // A new visit starts over.
  const c = await page();
  expect(right(c).getAttribute('aria-label')).toBe('Follow-ups');
});

it('with nothing for 7 days Ask is at rest until a question is asked, and only there', async () => {
  mocks.set('wall2_ask', () => new Promise(() => {}));
  ahead = () => ({ complete: true, events: [] });
  const c = await page();
  expect(c.querySelector('.meet-body')?.hasAttribute('data-bare')).toBe(true);
  typeAsk('When did the second delivery move');
  expect(right(c).hasAttribute('data-talk')).toBe(false);
  fireEvent.keyDown(askField(), { key: 'Enter' });
  expect(right(c).hasAttribute('data-talk')).toBe(true);
  fireEvent.click(screen.getByText('Clear', { selector: '.ask-clear' }));
  expect(right(c).hasAttribute('data-talk')).toBe(false);
  ahead = () => ({ complete: true, events: tomorrow });
  await flush(REFRESH_MS);
  expect(c.querySelector('.meet-nd')).toBeTruthy();
  expect(c.querySelector('.meet-body')?.hasAttribute('data-bare')).toBe(false);
});

it('a list cut short is not read as a free day', async () => {
  next = { ...next, whole: false };
  const c = await page();
  expect(asked).toBe(0);
  plain(c);
});

it.each([
  ['a failed read', () => ({ accounts: [ok('work'), down], meetings: [], whole: false })],
  ['an incomplete read', () => ({ accounts: [ok('work'), ok('second')], meetings: [], whole: false })],
])('%s ends the held answer, and only the next full read at the normal pace brings one back', async (_, bad) => {
  const c = await page();
  const good = next;
  expect(c.querySelector('.meet-nd')).toBeTruthy();
  next = bad();
  await flush(REFRESH_MS);
  plain(c);
  // The next answer is slow: what was held before the bad read does not come back meanwhile.
  next = good;
  let answer: (v: unknown) => void = () => undefined;
  ahead = () => new Promise((r) => (answer = r));
  await flush(REFRESH_MS);
  expect(asked).toBe(2);
  plain(c);
  await act(async () => answer({ complete: true, events: tomorrow }));
  expect(c.querySelector('.meet-nd')).toBeTruthy();
});

it('a sign-in or sign-out ends the held answer and one on its way', async () => {
  const c = await page();
  expect(c.querySelector('.meet-nd')).toBeTruthy();
  const answers: ((v: unknown) => void)[] = [];
  ahead = () => new Promise((r) => answers.push(r));
  await flush(REFRESH_MS);
  expect(answers).toHaveLength(1);
  next = { accounts: [ok('work'), { ...down, state: 'signed-out' }], meetings: [], whole: false };
  act(() => void window.dispatchEvent(new CustomEvent('wall2-meet-changed')));
  plain(c);
  await act(async () => answers[0]({ complete: true, events: tomorrow }));
  await flush(10);
  plain(c);
});

it('a read that ends behind a hidden page starts nothing, and the read made on return does', async () => {
  let release: (v: unknown) => void = () => undefined;
  mocks.set('wall2_meet_next', (a) => (a?.only === 'second' ? new Promise((r) => (release = r)) : next));
  const c = await page();
  expect(asked).toBe(0);
  act(() => usePlaceStore.setState({ active: 'work' }));
  await act(async () => release(next));
  await flush(10);
  expect(asked).toBe(0);
  mocks.set('wall2_meet_next', () => next);
  act(() => usePlaceStore.setState({ active: 'meet' }));
  await flush(10);
  expect(asked).toBe(1);
  expect(c.querySelector('.meet-nd')).toBeTruthy();
});

it('a next meeting later today is not called a free day', async () => {
  ahead = () => ({ complete: true, events: [event(0, 'Night call', on(11, 23, 30), on(11, 23, 50))] });
  const c = await page();
  expect(within(hero(c)).getByText('Nothing until 11:30 PM')).toBeTruthy();
  expect(hero(c).textContent).not.toContain('rest of today');
});

const noteBtn = (c: HTMLElement) => [...c.querySelectorAll('.meet-nd-foot button')].pop() as HTMLButtonElement;
const typeNote = (words: string) => fireEvent.change(screen.getByLabelText('Your note', { selector: 'textarea' }), { target: { value: words } });

it('a note stays with the meeting it was opened for when a refresh changes the first meeting', async () => {
  useSharpenStore.getState().set(sharpenKey(tomorrow[1]), { note: 'Keep me' });
  const c = await page();
  fireEvent.click(noteBtn(c));
  typeNote('Bring the plan');
  ahead = () => ({ complete: true, events: tomorrow.slice(1) });
  await flush(REFRESH_MS);
  expect(screen.getByText('First up: Client onboarding')).toBeTruthy();
  expect(screen.getByText('A note for Planning check-in (only you see it)')).toBeTruthy();
  fireEvent.click(screen.getByText('Save'));
  const notes = useSharpenStore.getState().all;
  expect(notes[sharpenKey(tomorrow[0])].note).toBe('Bring the plan');
  expect(notes[sharpenKey(tomorrow[1])].note).toBe('Keep me');
});

it('typed words are not lost to a press outside or a card that goes away, only to Cancel', async () => {
  const c = await page();
  fireEvent.click(noteBtn(c));
  typeNote('Half a thou');
  fireEvent.pointerDown(document.body);
  fireEvent.click(noteBtn(c));
  const box = () => screen.queryByLabelText('Your note', { selector: 'textarea' }) as HTMLTextAreaElement | null;
  expect(box()?.value).toBe('Half a thou');
  const good = next;
  next = { ...next, whole: false };
  await flush(REFRESH_MS);
  expect(box()).toBeNull();
  next = good;
  await flush(REFRESH_MS);
  expect(box()?.value).toBe('Half a thou');
  fireEvent.click(screen.getByText('Cancel'));
  expect(box()).toBeNull();
  fireEvent.click(noteBtn(c));
  expect(box()?.value).toBe('');
});

it.each([
  ['Save', () => fireEvent.click(screen.getByText('Save'))],
  ['Cancel', () => fireEvent.click(screen.getByText('Cancel'))],
  ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
])('%s closes the note and gives the focus back to its button', async (_, close) => {
  const c = await page();
  fireEvent.click(noteBtn(c));
  typeNote('Bring the plan');
  close();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(noteBtn(c));
});

it('Escape in another field, or one already taken, leaves the note and its words alone', async () => {
  const c = await page();
  fireEvent.click(noteBtn(c));
  typeNote('Bring the plan');
  const box = () => screen.queryByLabelText('Your note', { selector: 'textarea' }) as HTMLTextAreaElement | null;
  fireEvent.click(within(right(c)).getByRole('button', { name: 'Ask' }));
  askField().focus();
  // Empty, the field takes no Escape itself.
  fireEvent.keyDown(askField(), { key: 'Escape' });
  expect(box()?.value).toBe('Bring the plan');
  // Taken by something else first, wherever the focus is.
  const take = (e: Event) => e.preventDefault();
  document.addEventListener('keydown', take, true);
  fireEvent.keyDown(document.body, { key: 'Escape' });
  document.removeEventListener('keydown', take, true);
  expect(box()?.value).toBe('Bring the plan');
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(box()).toBeNull();
  fireEvent.click(noteBtn(c));
  typeNote('Bring the plan');
  fireEvent.keyDown(box()!, { key: 'Escape' });
  expect(box()).toBeNull();
  expect(useNoteDrafts.getState().all).toEqual({});
});

it('rows read previews, a brief given up on is not on its way, and a failed refresh says so beside the words', async () => {
  const seen: unknown[] = [];
  let answer: () => unknown = () => BRIEF_CLIENT;
  mocks.set('wall2_meet_brief', (a) => {
    seen.push(a);
    return answer();
  });
  const c = await page();
  expect(seen).toHaveLength(3);
  expect(seen.every((a) => (a as { preview?: boolean }).preview === true)).toBe(true);
  expect(c.querySelector('.meet-nd-brief')).toBeTruthy();
  answer = () => Promise.reject('failed');
  await flush(READY_REREAD_MS);
  expect(c.querySelector('.meet-nd-brief')).toBeTruthy();
  expect(within(c.querySelector('.meet-nd-first') as HTMLElement).getByText('Could not refresh')).toBeTruthy();
});

it('a row whose brief never came up stops saying it is on its way', async () => {
  mocks.set('wall2_meet_brief', () => ({ ...BRIEF_CLIENT, state: 'building', items: [] }));
  const c = await page();
  expect(within(c.querySelector('.meet-nd-rows') as HTMLElement).getAllByText('Brief on its way')).toHaveLength(3);
  await flush(BUILDING_GIVE_UP_MS + BUILDING_RETRY_MS);
  expect(c.querySelector('.meet-nd')).toBeTruthy();
  expect(c.querySelector('.meet-nd-chip')).toBeNull();
});

it('Open invite works for a picked meeting that is in the day feed too', async () => {
  const opened = vi.fn();
  mocks.set('wall2_meet_day', () => ({ accounts: next.accounts, events: tomorrow.map(({ people: _, ...e }, n) => ({ ...e, key: `d1-${n}` })), seq: 1 }));
  mocks.set('wall2_open_event', opened);
  const c = await page();
  fireEvent.click(screen.getByLabelText('Show Client onboarding'));
  const key = [...hero(c).querySelectorAll('button')].find((b) => b.textContent?.includes('Open invite')) as HTMLButtonElement;
  expect(key).toBeTruthy();
  expect(key.getAttribute('aria-disabled')).not.toBe('true');
  fireEvent.click(key);
  await flush(10);
  expect(opened).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(opened.mock.calls[0])).toContain('a1-1');
});

it('a paused focus says so, and the key goes on with it', async () => {
  const c = await page();
  fireEvent.click(within(hero(c)).getByRole('button', { name: 'Focus 50 min' }));
  act(() => useFocusStore.getState().pause());
  const key = within(hero(c)).getByRole('button', { name: /^Focus paused, 50 min left/ });
  expect(key.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(key);
  expect(useFocusStore.getState().state.status).toBe('running');
  act(() => useFocusStore.getState().stop());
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
  next = { accounts: [ok('work'), ok('second')], meetings: [], whole: true };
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
