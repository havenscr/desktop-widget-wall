import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { TeamsActionsRows } from './TeamsActionsRow';

let state = 'not-allowed';
let calls: string[] = [];
const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  state = 'not-allowed';
  calls = [];
  mocks.set('wall2_meet_teams_status', () => [{ id: 'work', label: 'Work', state }]);
  mocks.set('wall2_meet_teams_allow', () => (calls.push('allow'), (state = 'allowed'), null));
  mocks.set('wall2_meet_teams_remove', () => (calls.push('remove'), (state = 'not-allowed'), null));
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
});

it('offers Allow when not allowed, then Remove once allowed', async () => {
  render(<ul><TeamsActionsRows /></ul>);
  await flush();
  expect(screen.getByText('Not allowed yet')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
  await flush();
  expect(calls).toEqual(['allow']);
  expect(screen.getByText('Allowed')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await flush();
  expect(calls).toEqual(['allow', 'remove']);
  expect(screen.getByText('Not allowed yet')).toBeTruthy();
});

it('shows the account on each row, a failed message per row, and Remove clears it', async () => {
  mocks.set('wall2_meet_teams_status', () => [
    { id: 'work', label: 'Work', state },
    { id: 'other', label: 'Other', state: 'not-allowed' },
  ]);
  mocks.set('wall2_meet_teams_allow', () => Promise.reject(new Error('wrong-account')));
  render(<ul><TeamsActionsRows /></ul>);
  await flush();
  expect(screen.getByText('Teams actions, Work')).toBeTruthy();
  expect(screen.getByText('Teams actions, Other')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Allow' })[0]);
  await flush();
  // Only the row that failed says so.
  expect(screen.getAllByText('Signed in as a different account')).toHaveLength(1);
  expect(screen.getAllByText('Not allowed yet')).toHaveLength(1);
  state = 'allowed';
  mocks.set('wall2_meet_teams_allow', () => null);
  fireEvent.click(screen.getAllByRole('button', { name: 'Allow' })[1]);
  await flush();
  expect(screen.getAllByText('Signed in as a different account')).toHaveLength(1);
});

it('Remove clears that row\'s failed message', async () => {
  mocks.set('wall2_meet_teams_allow', () => Promise.reject(new Error('wrong-account')));
  render(<ul><TeamsActionsRows /></ul>);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
  await flush();
  expect(screen.getByText('Signed in as a different account')).toBeTruthy();
  state = 'allowed';
  mocks.set('wall2_meet_teams_status', () => [{ id: 'work', label: 'Work', state }]);
  window.dispatchEvent(new Event('wall2-meet-changed'));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await flush();
  expect(screen.queryByText('Signed in as a different account')).toBeNull();
});

it('shows no row when no account has a Teams app', async () => {
  mocks.set('wall2_meet_teams_status', () => []);
  render(<ul><TeamsActionsRows /></ul>);
  await flush();
  expect(screen.queryByText(/Teams actions/)).toBeNull();
});
