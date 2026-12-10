import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { V2_BUILDING, V2_CLIENT, V2_THREAD } from '../bridge/devMocks/meetBriefV2';
import { mocks } from '../bridge/tauri';
import { resetAsk } from '../ask/store';
import { boardReadDone, resetLocksForTests } from './addFlow';
import { CATCH_HINT } from './CatchUp';
import { CATCH_SHOWN_KEY } from './FollowUps';
import { emptyState, FOLLOWUPS_KEY, occurrenceKey } from './followupsModel';
import { useFollowups } from './followupsStore';
import { Island } from './Island';
import { occurrenceId, type Meeting } from './model';
import { useTaskEdit } from './taskEditStore';
import { WRAP_HINT } from './WrapUp';

let brief: unknown;
let live = false;
vi.mock('../onair/useOnAirLiveReport', () => ({ useOnAirLive: () => live }));
vi.mock('./useBrief', () => ({ useBrief: (key: string | null) => (key ? brief : { out: null, err: null, gaveUp: false, loading: false, retry: () => {} }) }));

const MIN = 60_000;
// Catch up's timing reads the wall clock: after 23:45 a meeting an hour out starts tomorrow, leaving under 15 free minutes
// today, so Catch up rightly stays hidden. The Catch up tests pin Date to a weekday morning (only Date is faked; timers
// stay real); the rest of the file keeps the real clock, which the add lock's strictly-later board read needs.
const pinMorning = () => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 11, 10, 0) });
const ready = (out: unknown) => ({ out, err: null, gaveUp: false, loading: false, retry: () => {} });
// One fixed now per file, so a meeting drawn twice has the same start and end (its occurrence key), as in the app.
const T0 = Date.now();
const at = (ms: number) => new Date(T0 + ms).toISOString();
const mtg = (key: string, start: number, end: number): Meeting => ({ key, accountId: `acct-${key}`, title: 'Kiln dashboard review', start: at(start), end: at(end), canJoin: false, details: null });

/** One follow-up from an earlier call waiting in the queue. */
function queueOne() {
  act(() =>
    useFollowups
      .getState()
      .see(
        { key: 'earlier', title: 'Planning call', start: at(-180 * MIN), end: at(-150 * MIN) },
        { krisp: 'ready', summary: [], suggestions: [{ id: 'q1', title: 'Send the planning notes', dueWords: null, due: null, mine: true, source: 'krisp', quote: null }] },
      ),
  );
}

beforeEach(() => {
  cleanup();
  live = false;
  localStorage.removeItem(FOLLOWUPS_KEY);
  // The 5 PM showing is its own moment: mark it shown so these tests see the free-stretch one alone, at any hour.
  const d = new Date();
  localStorage.setItem(CATCH_SHOWN_KEY, JSON.stringify([`five:${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`]));
  mocks.set('wall2_tasks_board', () => []);
  mocks.set('wall2_tasks_lists', () => ['AE Work']);
  mocks.set('wall2_task_tag_list', () => []);
  resetAsk();
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  resetLocksForTests();
  useFollowups.setState({ state: emptyState(), openTasks: [], openTitles: [] });
  useTaskEdit.setState({ editing: null, askDrafts: {}, owedDraft: null, askResults: {} });
});

it('Catch up shows on the card with no meeting picked, and while a brief is still building', async () => {
  pinMorning();
  queueOne();
  render(<Island details={null} />);
  await act(async () => {});
  expect(screen.getByText(CATCH_HINT)).toBeTruthy();
  cleanup();
  brief = ready(V2_BUILDING);
  render(<Island details={null} briefKey="k" meeting={mtg('k', 60 * MIN, 90 * MIN)} />);
  await act(async () => {});
  expect(screen.getByText(CATCH_HINT)).toBeTruthy();
});

it('Catch up waits while the thread reader is open and shows once it closes', async () => {
  pinMorning();
  brief = ready({ ...V2_CLIENT, followups: null });
  mocks.set('wall2_meet_brief_thread', () => V2_THREAD);
  const { container } = render(<Island details={null} briefKey="k" meeting={mtg('k', 60 * MIN, 90 * MIN)} />);
  await act(async () => {});
  fireEvent.click(screen.getByText('Kiln schedule dashboard'));
  await act(async () => {});
  queueOne();
  await act(async () => {});
  expect(container.querySelector('.mb-reader-wrap')).toBeTruthy();
  expect(screen.queryByText(CATCH_HINT)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Brief/ }));
  await act(async () => {});
  expect(screen.getByText(CATCH_HINT)).toBeTruthy();
});

it('the wrap-up may still show over an open reader', async () => {
  const followups = {
    krisp: 'ready',
    summary: ['Rollout moves to phase two'],
    suggestions: [{ id: 'k1', title: 'Send the rollout estimate', dueWords: null, due: null, mine: true, source: 'krisp', quote: null }],
  };
  brief = ready({ ...V2_CLIENT, followups: null });
  mocks.set('wall2_meet_brief_thread', () => V2_THREAD);
  const { rerender, container } = render(<Island details={null} briefKey="k" meeting={mtg('k', 60 * MIN, 90 * MIN)} />);
  await act(async () => {});
  fireEvent.click(screen.getByText('Kiln schedule dashboard'));
  await act(async () => {});
  expect(container.querySelector('.mb-reader-wrap')).toBeTruthy();
  // The call ends with the reader still open, and its follow-ups arrive.
  brief = ready({ ...V2_CLIENT, followups });
  rerender(<Island details={null} briefKey="k" meeting={mtg('k', -40 * MIN, -2 * MIN)} />);
  await act(async () => {});
  expect(screen.getByText(WRAP_HINT)).toBeTruthy();
});

it('an owed item Add belongs to its meeting; Later on one wrap-up stays put after visiting another', async () => {
  const followups = {
    krisp: 'ready',
    summary: ['Rollout moves to phase two'],
    suggestions: [{ id: 'k1', title: 'Send the rollout estimate', dueWords: null, due: null, mine: true, source: 'krisp', quote: null }],
  };
  brief = ready({ ...V2_CLIENT, followups });
  useTaskEdit.setState({
    owedDraft: {
      id: 'a-0',
      meetingKey: occurrenceKey(mtg('a', -40 * MIN, -2 * MIN)),
      title: 'Send the signed change order',
      draft: { title: 'Send the signed change order', due: null, time: null, allDay: true, quadrant: 'q2', estimate: null, list: null, tags: [] },
    },
  });
  const ended = (k: string) => mtg(k, -40 * MIN, -2 * MIN);
  const { rerender } = render(<Island details={null} briefKey="a" meeting={ended('a')} />);
  await act(async () => {});
  expect(screen.getByRole('region', { name: 'Add the task' })).toBeTruthy();
  // Meeting B: A's Add is put away, never shown on B's card.
  rerender(<Island details={null} briefKey="b" meeting={ended('b')} />);
  await act(async () => {});
  expect(screen.queryByRole('region', { name: 'Add the task' })).toBeNull();
  expect(useTaskEdit.getState().owedDraft).toBeNull();
  expect(screen.getByText(WRAP_HINT)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Later' }));
  rerender(<Island details={null} briefKey="a" meeting={ended('a')} />);
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Later' }));
  // Back to B, then A: both wrap-ups stay put away.
  rerender(<Island details={null} briefKey="b" meeting={ended('b')} />);
  await act(async () => {});
  expect(screen.queryByText(WRAP_HINT)).toBeNull();
  rerender(<Island details={null} briefKey="a" meeting={ended('a')} />);
  await act(async () => {});
  expect(screen.queryByText(WRAP_HINT)).toBeNull();
});

const OWED = {
  id: 'k-0',
  meetingKey: occurrenceKey(mtg('k', 60 * MIN, 90 * MIN)),
  title: 'Send the signed change order',
  draft: { title: 'Send the signed change order', due: null, time: null, allDay: true, quadrant: 'q2' as const, estimate: null, list: null, tags: [] },
};

it('after a clean owed add, a remount and a later board read never offer Add for that item again', async () => {
  const adds: string[] = [];
  mocks.set('wall2_task_add', () => (adds.push('add'), 'new-3'));
  brief = ready({ ...V2_CLIENT, followups: null });
  useTaskEdit.setState({ owedDraft: OWED });
  const first = render(<Island details={null} briefKey="k" meeting={mtg('k', 60 * MIN, 90 * MIN)} />);
  await act(async () => {});
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add to task app' }));
  });
  expect(adds).toEqual(['add']);
  first.unmount();
  // A tab switch remounts Island; a board read that starts after the lock settled frees the lock.
  await new Promise((r) => setTimeout(r, 2));
  boardReadDone(Date.now());
  render(<Island details={null} briefKey="k" meeting={mtg('k', 60 * MIN, 90 * MIN)} />);
  await act(async () => {});
  expect(screen.queryByRole('button', { name: 'Add to task app' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Set the rest' })).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('Added to the task app');
  expect(adds).toEqual(['add']);
});

it('an owed Add stays on the card when On Air goes live; the wrap-up does not show while live', async () => {
  brief = ready({ ...V2_CLIENT, followups: null });
  useTaskEdit.setState({ owedDraft: OWED });
  const { rerender } = render(<Island details={null} briefKey="k" meeting={mtg('k', 60 * MIN, 90 * MIN)} />);
  await act(async () => {});
  expect(screen.getByRole('region', { name: 'Add the task' })).toBeTruthy();
  live = true;
  rerender(<Island details={null} briefKey="k" meeting={mtg('k', 60 * MIN, 90 * MIN)} />);
  await act(async () => {});
  expect(screen.getByRole('region', { name: 'Add the task' })).toBeTruthy();
  // The editor stays too.
  act(() => useTaskEdit.setState({ owedDraft: null, editing: { origin: { kind: 'owed', id: 'k-0', meetingKey: OWED.meetingKey }, draft: OWED.draft, source: null } }));
  expect(screen.getByRole('region', { name: 'Edit task' })).toBeTruthy();
  // With nothing owed open, an ended call's wrap-up waits for On Air to end.
  act(() => useTaskEdit.setState({ editing: null }));
  const followups = {
    krisp: 'ready',
    summary: ['Rollout moves to phase two'],
    suggestions: [{ id: 'k1', title: 'Send the rollout estimate', dueWords: null, due: null, mine: true, source: 'krisp', quote: null }],
  };
  brief = ready({ ...V2_CLIENT, followups });
  rerender(<Island details={null} briefKey="k" meeting={mtg('k', -40 * MIN, -2 * MIN)} />);
  await act(async () => {});
  expect(screen.queryByText(WRAP_HINT)).toBeNull();
  live = false;
  rerender(<Island details={null} briefKey="k" meeting={mtg('k', -40 * MIN, -2 * MIN)} />);
  await act(async () => {});
  expect(screen.getByText(WRAP_HINT)).toBeTruthy();
});

it('the wrap-up keeps its suggestions after a read renews the meeting key', async () => {
  const followups = {
    krisp: 'ready',
    summary: ['Rollout moves to phase two'],
    suggestions: [{ id: 'k1', title: 'Send the rollout estimate', dueWords: null, due: null, mine: true, source: 'krisp', quote: null }],
  };
  brief = ready({ ...V2_CLIENT, followups });
  const ended = (key: string): Meeting => ({ ...mtg('x', -40 * MIN, -2 * MIN), key });
  const { rerender } = render(<Island details={null} briefKey="act-1" meeting={ended('act-1')} />);
  await act(async () => {});
  expect(screen.getByText('Send the rollout estimate')).toBeTruthy();
  // The next read hands the same occurrence a new action key, and the brief is read under it.
  rerender(<Island details={null} briefKey="act-2" meeting={ended('act-2')} />);
  await act(async () => {});
  expect(screen.getByText(WRAP_HINT)).toBeTruthy();
  expect(screen.getByText('Send the rollout estimate')).toBeTruthy();
  expect(screen.queryByText(/No tasks suggested/)).toBeNull();
  expect(screen.getByText('ended 2m ago')).toBeTruthy();
  // Later holds across a renewed key too.
  fireEvent.click(screen.getByRole('button', { name: 'Later' }));
  rerender(<Island details={null} briefKey="act-3" meeting={ended('act-3')} />);
  await act(async () => {});
  expect(screen.queryByText(WRAP_HINT)).toBeNull();
});

it('the owed confirm and done card shows the due words beside the lane and estimate', async () => {
  const d = new Date();
  const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  const ymd = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  mocks.set('wall2_task_add', () => 'new-4');
  mocks.set('wall2_task_estimate', () => undefined);
  brief = ready({ ...V2_CLIENT, followups: null });
  useTaskEdit.setState({ owedDraft: { ...OWED, draft: { ...OWED.draft, due: ymd, time: '13:00', allDay: false, quadrant: 'q3', estimate: '30' } } });
  const { container } = render(<Island details={null} briefKey="k" meeting={mtg('k', 60 * MIN, 90 * MIN)} />);
  await act(async () => {});
  const facts = () => container.querySelector('.mtk-owed-confirm .mtk-dim')?.textContent ?? '';
  expect(facts()).toMatch(/^Tomorrow, .+ · Q3 · 30m$/);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add to task app' }));
  });
  expect(screen.getByRole('status').textContent).toBe('Added to the task app');
  expect(facts()).toMatch(/^Tomorrow, /);
});

it('two meetings at the same account, start and end with different titles keep separate wrap-ups and Later', async () => {
  const fu = (id: string, title: string) => ({ krisp: 'ready', summary: [], suggestions: [{ id, title, dueWords: null, due: null, mine: true, source: 'krisp', quote: null }] });
  const base = mtg('x', -40 * MIN, -2 * MIN);
  const a: Meeting = { ...base, key: 'act-a', title: 'Kiln dashboard review' };
  const b: Meeting = { ...base, key: 'act-b', title: 'Glaze supplier call' };
  const show = (m: Meeting) => <Island key={occurrenceId(m)} details={null} briefKey={m.key} meeting={m} />;
  brief = ready({ ...V2_CLIENT, followups: fu('a1', 'Send the kiln estimate') });
  const { rerender } = render(show(a));
  await act(async () => {});
  expect(screen.getByText('Send the kiln estimate')).toBeTruthy();
  brief = ready({ ...V2_CLIENT, followups: fu('b1', 'Ask for the glaze price list') });
  rerender(show(b));
  await act(async () => {});
  expect(screen.getByText('Ask for the glaze price list')).toBeTruthy();
  expect(screen.queryByText('Send the kiln estimate')).toBeNull();
  // Later on the second closes only its own wrap-up.
  fireEvent.click(screen.getByRole('button', { name: 'Later' }));
  await act(async () => {});
  expect(screen.queryByText(WRAP_HINT)).toBeNull();
  brief = ready({ ...V2_CLIENT, followups: fu('a1', 'Send the kiln estimate') });
  rerender(show(a));
  await act(async () => {});
  expect(screen.getByText(WRAP_HINT)).toBeTruthy();
  expect(screen.getByText('Send the kiln estimate')).toBeTruthy();
  expect(screen.queryByText('Ask for the glaze price list')).toBeNull();
});
