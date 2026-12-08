import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { Meet } from '../meet/Meet';
import { resetMeetStore } from '../meet/meetStore';
import type { Meeting } from '../meet/model';
import { useSignalStore } from '../signals/store';
import { usePlaceStore } from '../state/places';
import { resetAsk, useAskStore } from './store';

let live = false;
vi.mock('../onair/useOnAirLiveReport', () => ({ useOnAirLive: () => live }));

const NOW = Date.parse('2026-11-12T17:00:00Z');
const at = (mins: number) => new Date(NOW + mins * 60_000).toISOString().replace('.000Z', 'Z');
const m = (key: string, title: string, from: number, to: number): Meeting => ({ key, accountId: 'work', title, start: at(from), end: at(to), canJoin: false });
const accounts = [{ id: 'work', label: 'Work', state: 'ok' as const }];
const flush = (ms = 10) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
let calls: { key: unknown }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  live = false;
  calls = [];
  resetAsk();
  resetMeetStore();
  usePlaceStore.setState({ active: 'meet' });
  useSignalStore.setState({ known: true, call: null, recording: false, leave: null });
  const data = { accounts, meetings: [m('1-0', 'Design review', 20, 50), m('1-1', 'Lunch', 90, 150)] };
  mocks.set('wall2_meet_next', () => data);
  mocks.set('wall2_meet_day', () => ({ accounts, events: [] }));
  mocks.set('wall2_meet_checklist', () => ({ state: 'missing', items: [], reason: null }));
  mocks.set('wall2_ask', (args) => (calls.push(args as { key: unknown }), { a: 'Answer.', model: 'Sonnet', sources: [] }));
});
afterEach(() => {
  cleanup();
  mocks.clear();
  vi.useRealTimers();
  usePlaceStore.setState({ active: 'work' });
  useSignalStore.setState({ known: false, call: null, recording: false, leave: null });
});

const panel = () => screen.queryByRole('region', { name: 'Ask' });

it('the Today header flips the right panel to Ask, which asks about the meeting on screen; Today flips back', async () => {
  render(<Meet />);
  await flush();
  const today = screen.getByRole('button', { name: /^Today · 2$/ });
  expect(today.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect(panel()).toBeTruthy();
  expect(screen.queryByText('Lunch')).toBeNull();
  // The switch keeps focus through the toggle (its header was swapped).
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ask' }));
  const box = screen.getByLabelText('Ask anything');
  fireEvent.change(box, { target: { value: 'Who is coming?' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  expect(calls).toEqual([{ q: 'Who is coming?', turns: [], key: '1-0' }]);
  expect(screen.getByText('Answer.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Today · 2$/ }));
  expect(panel()).toBeNull();
  expect(screen.getByText('Lunch')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Today · 2$/ }));
  expect(useAskStore.getState().thread).toHaveLength(1);
});

it('while On Air is live the right panel is the plain Today card, with no switch and no Ask', async () => {
  useAskStore.setState({ meetView: 'ask' });
  live = true;
  render(<Meet />);
  await flush();
  expect(panel()).toBeNull();
  expect(screen.queryByRole('button', { name: 'Ask' })).toBeNull();
  expect(screen.queryByLabelText('Ask anything')).toBeNull();
});

it('the brief has no ask field of its own any more', async () => {
  render(<Meet />);
  await flush();
  expect(screen.queryByLabelText(/Ask about/i)).toBeNull();
  expect(document.querySelector('.meet-island .meet-ask')).toBeNull();
});
