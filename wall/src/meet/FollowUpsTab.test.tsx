import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PanelSwitch } from '../ask/AskChat';
import { useAskStore } from '../ask/store';
import { mocks } from '../bridge/tauri';
import { emptyState, type QueueItem } from './followupsModel';
import { useFollowups } from './followupsStore';
import { FollowUpsPanel } from './Meet';

const item = (id: string, title: string): QueueItem => ({ id, title, dueWords: null, due: null, mine: true, source: 'krisp', quote: null, meetingKey: 'm1', meetingTitle: 'Design sync', meetingStart: '2026-12-09T09:00:00', meetingEnd: '2026-12-09T09:30:00', seenAt: Date.now() });

afterEach(() => {
  mocks.clear();
  useFollowups.setState({ state: emptyState(), openTasks: [], openTitles: [] });
  useAskStore.setState({ meetView: 'today' });
});

it('the right panel switch has a Follow-ups tab with the pending count, and it opens the queue', () => {
  useFollowups.setState({ state: { queue: [item('a1', 'Fix the header spacing'), item('a2', 'Send the font licence')], handled: {} }, openTitles: ['Send the font licence'] });
  render(<PanelSwitch view="today" today="Today" onToday={() => {}} onAsk={() => {}} />);
  // The second item matches an open task, so only one is pending.
  const tab = screen.getByRole('button', { name: /Follow-ups/ });
  expect(tab.textContent).toMatch(/1/);
  fireEvent.click(tab);
  expect(useAskStore.getState().meetView).toBe('followups');
});

it('the Follow-ups tab lists the pending queue, deduped against open tasks', async () => {
  mocks.set('wall2_tasks_lists', () => ['AE Work']);
  mocks.set('wall2_task_tag_list', () => []);
  useFollowups.setState({ state: { queue: [item('a1', 'Fix the header spacing'), item('a2', 'Send the font licence')], handled: {} }, openTitles: ['send the FONT licence'] });
  render(<FollowUpsPanel />);
  await act(async () => {});
  expect(screen.getByText('Fix the header spacing')).toBeTruthy();
  expect(screen.queryByText('Send the font licence')).toBeNull();
});
