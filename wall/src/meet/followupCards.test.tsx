import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { resetLocksForTests } from './addFlow';
import { CATCH_HINT, CatchUp } from './CatchUp';
import { CATCH_SHOWN_KEY, FollowUps, FollowUpsBadge, followUpsTabLabel, useCatchUp } from './FollowUps';
import { emptyState, type QueueItem } from './followupsModel';
import { useFollowups } from './followupsStore';
import { suggestionDraft } from './SuggestionList';
import { KRISP_BADGE, WRAP_HINT, WrapUp } from './WrapUp';

const NOW = new Date(2026, 11, 9, 10, 57);
const KNOWN = { lists: ['AE Work'], tags: [] };
const q = (id: string, title: string, over: Partial<QueueItem> = {}): QueueItem => ({
  id,
  title,
  dueWords: null,
  due: null,
  mine: true,
  source: 'krisp',
  quote: null,
  meetingKey: 'm1',
  meetingTitle: 'Quarterly review',
  meetingStart: '2026-12-09T09:00:00',
  meetingEnd: '2026-12-09T09:45:00',
  seenAt: NOW.getTime(),
  ...over,
});
const ITEMS = [q('k:m1:0', 'Send the revised quote', { due: '2026-12-11' }), q('k:m1:1', 'Share the slides'), q('k:m1:2', 'Book the follow-up call', { mine: false, source: 'brief', due: '2026-12-10' })];

function record() {
  const calls: [string, unknown][] = [];
  let n = 0;
  for (const c of ['wall2_task_add', 'wall2_task_estimate', 'wall2_task_tags', 'wall2_task_list']) {
    mocks.set(c, (a) => {
      calls.push([c, a]);
      return c === 'wall2_task_add' ? `new-${(n += 1)}` : c === 'wall2_task_tags' ? [] : undefined;
    });
  }
  return calls;
}

afterEach(() => {
  mocks.clear();
  resetLocksForTests();
  localStorage.clear();
  useFollowups.setState({ state: emptyState(), openTitles: [], openTasks: [] });
});

it('a suggestion becomes a draft with the defaults and its date', () => {
  expect(suggestionDraft({ title: 'Send the revised quote', due: '2026-12-11' }, KNOWN, NOW)).toMatchObject({ due: '2026-12-11', allDay: true, quadrant: 'q3', estimate: '30', list: 'AE Work' });
  // A date that has passed is dropped, not refused.
  expect(suggestionDraft({ title: 'Late one', due: '2026-12-01' }, KNOWN, NOW)?.due).toBeNull();
});

it('the wrap-up shows the notes and ticks yours with a date; Add writes only the ticked ones', async () => {
  const calls = record();
  const onLater = vi.fn();
  render(<WrapUp title="Quarterly review" ended="ended 2m ago" followups={{ krisp: 'ready', summary: ['Agreed the new timeline'], suggestions: ITEMS }} items={ITEMS} known={KNOWN} readyAt="10:58" now={NOW} onLater={onLater} />);
  expect(screen.getByText(KRISP_BADGE.ready)).toBeTruthy();
  expect(screen.getByText('Agreed the new timeline')).toBeTruthy();
  expect(screen.getByText(WRAP_HINT)).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'Add Send the revised quote' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('checkbox', { name: 'Add Share the slides' }).getAttribute('aria-checked')).toBe('false');
  expect(screen.getByRole('checkbox', { name: 'Add Book the follow-up call' }).getAttribute('aria-checked')).toBe('false');
  // Nothing is written by showing the card.
  expect(calls).toEqual([]);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Add Share the slides' }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Add 2 to task app/ }));
  });
  expect(calls.filter(([c]) => c === 'wall2_task_add').map(([, a]) => (a as { title: string }).title)).toEqual(['Send the revised quote', 'Share the slides']);
  expect(Object.keys(useFollowups.getState().state.handled).sort()).toEqual(['k:m1:0', 'k:m1:1']);
  fireEvent.click(screen.getByRole('button', { name: 'Later' }));
  expect(onLater).toHaveBeenCalled();
});

it('the wrap-up while Krisp is still writing', () => {
  render(<WrapUp title="Quarterly review" ended="ended just now" followups={{ krisp: 'waiting', summary: [], suggestions: [] }} items={[]} known={KNOWN} checkedAt="10:56 and 10:57" now={NOW} onLater={() => undefined} />);
  expect(screen.getAllByText(KRISP_BADGE.waiting).length).toBeGreaterThan(0);
  expect(screen.getByText(/10:56 and 10:57/)).toBeTruthy();
});

it('the pencil opens editor A in the card, and its Save changes what Add sends', async () => {
  const calls = record();
  render(<WrapUp title="Quarterly review" ended="ended 2m ago" followups={{ krisp: 'ready', summary: [], suggestions: ITEMS }} items={ITEMS} known={KNOWN} now={NOW} onLater={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: 'Change Send the revised quote' }));
  expect(screen.getByRole('region', { name: 'Edit task' })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: /Q1/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(calls).toEqual([]);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Add 1 to task app/ }));
  });
  expect(calls[0]).toEqual(['wall2_task_add', { title: 'Send the revised quote', lane: 'q1', due: 'date:2026-12-11', time: null }]);
});

it('Catch up groups by call; Keep for later closes it and writes nothing', () => {
  const calls = record();
  const onKeep = vi.fn();
  const items = [...ITEMS, q('b:m2:0', 'Fix the header', { meetingKey: 'm2', meetingTitle: 'Design sync', meetingStart: '2026-12-09T08:00:00' })];
  render(<CatchUp items={items} known={KNOWN} lines={{ m1: 'Agreed the new timeline' }} now={NOW} onKeep={onKeep} />);
  expect(screen.getByText(CATCH_HINT)).toBeTruthy();
  expect(screen.getByText(/2 calls since 8 AM · 4 suggestions · 1 ticked as most important/)).toBeTruthy();
  expect(screen.getByText('Design sync')).toBeTruthy();
  expect(screen.getByText('Agreed the new timeline')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Keep for later' }));
  expect(onKeep).toHaveBeenCalled();
  expect(calls).toEqual([]);
});

it('the Follow-ups tab drops ticked ones and the rail shows the count', () => {
  useFollowups.setState({ state: { queue: ITEMS, handled: {} } });
  render(<FollowUps items={ITEMS} known={KNOWN} now={NOW} />);
  fireEvent.click(screen.getByRole('button', { name: 'Drop ticked' }));
  expect(useFollowups.getState().state.handled['k:m1:0']?.how).toBe('dropped');
  expect(followUpsTabLabel(0)).toBe('Follow-ups');
  expect(followUpsTabLabel(4)).toBe('Follow-ups · 4');
  const { container } = render(<FollowUpsBadge count={0} />);
  expect(container.textContent).toBe('');
  render(<FollowUpsBadge count={3} />);
  expect(screen.getByLabelText('3 follow-ups waiting').textContent).toBe('3');
});

const BUSY = [{ start: new Date(2026, 11, 9, 11).getTime(), end: new Date(2026, 11, 9, 12).getTime() }];

function CatchProbe({ now, pending }: { now: Date; pending: number }) {
  const [nowFn] = useState(() => () => now);
  const c = useCatchUp(BUSY, pending, nowFn);
  return (
    <button type="button" onClick={c.dismiss}>
      {c.due ?? 'none'}
    </button>
  );
}

const FREE = new Date(2026, 11, 9, 10, 30);

it('Catch up comes once per free stretch, then stays dismissed', () => {
  render(<CatchProbe now={NOW} pending={2} />);
  // 10:57 with a meeting at 11: under 15 free minutes.
  expect(screen.getByRole('button').textContent).toBe('none');
  cleanup();
  const { unmount } = render(<CatchProbe now={FREE} pending={2} />);
  const key = screen.getByRole('button').textContent!;
  expect(key).toMatch(/^gap:/);
  fireEvent.click(screen.getByRole('button'));
  expect(JSON.parse(localStorage.getItem(CATCH_SHOWN_KEY)!)).toEqual([key]);
  unmount();
  render(<CatchProbe now={FREE} pending={2} />);
  expect(screen.getByRole('button').textContent).toBe('none');
});

it('the wrap-up head keeps the time outside the cut, so a long title or company never clips it', () => {
  const { container } = render(
    <WrapUp title={'Quarterly review '.repeat(8)} ended="ended 12m ago" company={'Northwind Traders '.repeat(4)} followups={{ krisp: 'ready', summary: [], suggestions: ITEMS }} items={ITEMS} known={KNOWN} now={NOW} onLater={() => undefined} />,
  );
  const when = container.querySelector('.mtk-head .mtk-head-when');
  expect(when?.textContent).toBe('ended 12m ago');
  expect(when?.closest('.ellipsis')).toBeNull();
  expect(container.querySelector('.mtk-head .ellipsis')?.textContent).toContain('Northwind Traders');
});

it('the Follow-ups tab opens the form that scrolls above its footer', () => {
  const { container } = render(<FollowUps items={ITEMS} known={KNOWN} now={NOW} />);
  fireEvent.click(container.querySelector('.mtk-pencil')!);
  expect(container.querySelector('.mtk-editor')!.className).toBe('mtk-editor scrolls');
});
