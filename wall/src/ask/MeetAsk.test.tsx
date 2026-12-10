import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { Meet } from '../meet/Meet';
import { resetMeetStore } from '../meet/meetStore';
import type { Meeting } from '../meet/model';
import { useSignalStore } from '../signals/store';
import { usePlaceStore } from '../state/places';
import { resetAsk, useAskStore } from './store';
import { useTaskEdit } from '../meet/taskEditStore';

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

it('Change on an Ask task card opens the editor in the centre brief card, the Ask card stays, and Save hands the draft back', async () => {
  useTaskEdit.setState({ editing: null, askDrafts: {}, owedDraft: null, askResults: {} });
  mocks.set('wall2_tasks_lists', () => ['AE Work']);
  mocks.set('wall2_task_tag_list', () => [{ label: 'Northwind', key: 'northwind' }]);
  mocks.set('wall2_tasks_board', () => []);
  const task = { title: 'Send the revised quote', due: '2026-11-14', time: null, list: 'AE Work', quadrant: 'q3', estimate: '30', tags: ['northwind'] };
  mocks.set('wall2_ask', () => ({
    a: 'Here is the task.',
    model: 'Sonnet',
    sources: [],
    s: { headline: 'Here is the task. Add it?', sections: [{ title: 'Why', items: ['The quote is owed by Friday.'] }], task },
  }));
  const added: unknown[] = [];
  mocks.set('wall2_task_add', (a) => (added.push(a), 'new-1'));
  for (const c of ['wall2_task_estimate', 'wall2_task_tags', 'wall2_task_list']) mocks.set(c, () => (c === 'wall2_task_tags' ? [] : undefined));
  const { container } = render(<Meet />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  const box = screen.getByLabelText('Ask anything');
  fireEvent.change(box, { target: { value: 'Make a task to send the quote' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  fireEvent.click(screen.getByRole('button', { name: /Change/ }));
  await flush();
  // The editor is in the centre card, never inside the Ask panel; the Ask card stays where it was.
  const editor = screen.getByRole('region', { name: 'New task' });
  expect(container.querySelector('.meet-island')?.contains(editor)).toBe(true);
  expect(panel()?.contains(editor)).toBe(false);
  expect(panel()?.querySelector('.mtk-ask')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Send the signed quote' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await flush();
  expect(screen.queryByRole('region', { name: 'New task' })).toBeNull();
  expect(added).toEqual([]);
  // The Ask card now carries the edited draft and offers Add as before.
  expect(panel()?.querySelector('.mtk-ask-title')?.textContent).toBe('Send the signed quote');
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Add task/ }));
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(added).toHaveLength(1);
  expect((added[0] as { title: string }).title).toBe('Send the signed quote');
});
