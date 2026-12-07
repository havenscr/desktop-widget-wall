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

it('shows no row when no account has a Teams app', async () => {
  mocks.set('wall2_meet_teams_status', () => []);
  render(<ul><TeamsActionsRows /></ul>);
  await flush();
  expect(screen.queryByText('Teams actions')).toBeNull();
});
