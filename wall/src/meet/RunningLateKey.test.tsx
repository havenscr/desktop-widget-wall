import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { HoverTipLayer, resetTip, TIP_DELAY_MS } from '../ui/HoverTip';
import { BEFORE_LATER } from './heroModel';
import { LATE_DIM_TIP, LATE_MINUTES, lateNote, lateState } from './lateModel';
import type { LateState, Meeting } from './model';
import { RunningLateKey } from './RunningLateKey';

const spec = BEFORE_LATER.find((k) => k.label === 'Running late')!;
const meeting = (late: LateState | undefined): Meeting => ({ key: '1-0', accountId: 'work', title: 'Standup', start: '2026-11-12T17:00:00Z', end: '2026-11-12T17:30:00Z', canJoin: true, ...(late ? { teams: { late } } : {}) });
let calls: { command: string; args?: unknown }[] = [];

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const draw = (m: Meeting | undefined) =>
  render(
    <>
      <RunningLateKey k={spec} meeting={m} />
      <HoverTipLayer />
    </>,
  );

beforeEach(() => {
  vi.useFakeTimers();
  resetTip();
  calls = [];
  mocks.set('wall2_meet_late', (args) => (calls.push({ command: 'wall2_meet_late', args }), 'sent'));
  mocks.set('wall2_meet_late_open_chat', (args) => (calls.push({ command: 'wall2_meet_late_open_chat', args }), null));
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
});

it('the key is live in the deck', () => {
  expect(spec.live).toBe('late');
});

it('the minute menu offers 5, 10 and 15 only, under the key', () => {
  draw(meeting('ok'));
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  const items = screen.getAllByRole('menuitem').map((b) => b.textContent);
  expect(items).toEqual(['5 min', '10 min', '15 min']);
  expect(LATE_MINUTES).toEqual([5, 10, 15]);
});

it('each dim state is a dashed key with its own tooltip and does nothing', async () => {
  for (const state of ['not-teams', 'not-work', 'not-accepted', 'not-allowed'] as const) {
    const { unmount } = draw(meeting(state));
    const key = screen.getByRole('button', { name: 'Running late' });
    expect(key.className).toContain('later');
    fireEvent.click(key);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.mouseEnter(key);
    await flush(TIP_DELAY_MS + 10);
    expect(screen.getByText(LATE_DIM_TIP[state])).toBeTruthy();
    unmount();
    resetTip();
  }
  expect(LATE_DIM_TIP['not-teams']).toBe('Teams meetings only');
  expect(LATE_DIM_TIP['not-accepted']).toBe('Accept the invite first');
  expect(LATE_DIM_TIP['not-allowed']).toBe('Allow Teams actions in Tools');
  expect(calls).toEqual([]);
});

it('a meeting with no teams answer, or no meeting, is dim', () => {
  expect(lateState(meeting(undefined))).toBe('not-teams');
  expect(lateState(undefined)).toBe('not-teams');
  draw(undefined);
  expect(screen.getByRole('button', { name: 'Running late' }).className).toContain('later');
});

it('picking a time posts at once with the meeting key and the minutes, and the key says Posted', async () => {
  draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '10 min' }));
  await flush();
  expect(calls).toEqual([{ command: 'wall2_meet_late', args: { key: '1-0', minutes: 10 } }]);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe('Posted');
  await flush(10_000);
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe('Running late');
});

it("a refusal says Can't post here and offers Open chat instead, which sends nothing", async () => {
  mocks.set('wall2_meet_late', (args) => (calls.push({ command: 'wall2_meet_late', args }), Promise.reject(new Error('cant-post'))));
  draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '5 min' }));
  await flush();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe("Can't post here");
  fireEvent.click(screen.getByRole('button', { name: 'Open chat instead' }));
  await flush();
  expect(calls.map((c) => c.command)).toEqual(['wall2_meet_late', 'wall2_meet_late_open_chat']);
  expect(calls[1].args).toEqual({ key: '1-0' });
  expect(screen.queryByRole('button', { name: 'Open chat instead' })).toBeNull();
});

it('every answer word has a short plain line', () => {
  expect(lateNote('sent').text).toBe('Posted');
  expect(lateNote('busy').bad).toBe(false);
  expect(lateNote('cant-post').chat).toBe(true);
  expect(lateNote('failed').bad).toBe(true);
  expect(lateNote('anything else').text).toBe('Could not post');
  expect(lateNote('not-allowed').text).toBe('Allow Teams actions in Tools');
});

it('the menu closes on Escape and on a click elsewhere', () => {
  draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();
});

it("no known chat says Can't post here with no Open chat button, and a failed open chat says so", async () => {
  mocks.set('wall2_meet_late', () => Promise.reject(new Error('cant-post-no-chat')));
  draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '5 min' }));
  await flush();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe("Can't post here");
  expect(screen.queryByRole('button', { name: 'Open chat instead' })).toBeNull();
  expect(lateNote('cant-post-no-chat').chat).toBe(false);
  expect(lateNote('wrong-account').text).toBe('Signed in as a different account');
});

it('Open chat instead that fails says so instead of doing nothing', async () => {
  mocks.set('wall2_meet_late', () => Promise.reject(new Error('cant-post')));
  mocks.set('wall2_meet_late_open_chat', () => Promise.reject(new Error('unavailable')));
  draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '5 min' }));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Open chat instead' }));
  await flush();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe('Could not open chat');
});

it('an answer that arrives after the meeting changed is ignored', async () => {
  let finish: (v: string) => void = () => undefined;
  mocks.set('wall2_meet_late', () => new Promise<string>((r) => (finish = r)));
  const { rerender } = draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '10 min' }));
  await flush();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe('Posting');
  rerender(
    <>
      <RunningLateKey k={spec} meeting={{ ...meeting('ok'), key: '1-1', title: 'Next' }} />
      <HoverTipLayer />
    </>,
  );
  await flush();
  finish('sent');
  await flush();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe('Running late');
});

const redraw = (rerender: (ui: React.ReactElement) => void, m: Meeting) =>
  rerender(
    <>
      <RunningLateKey k={spec} meeting={m} />
      <HoverTipLayer />
    </>,
  );

it('a key renewed by a read keeps the menu open, and the post goes with the newest key', async () => {
  const { rerender } = draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  expect(screen.getByRole('menu')).toBeTruthy();
  // The native side mints a new action key on every read; the meeting is the same.
  redraw(rerender, { ...meeting('ok'), key: '2-0' });
  await flush();
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.click(screen.getByRole('menuitem', { name: '15 min' }));
  await flush();
  expect(calls).toEqual([{ command: 'wall2_meet_late', args: { key: '2-0', minutes: 15 } }]);
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe('Posted');
});

it('a post in flight across a renewed key still says Posted; a refusal and Open chat instead survive a renewal and use the newest key', async () => {
  let finish: (v: string) => void = () => undefined;
  mocks.set('wall2_meet_late', () => new Promise<string>((r) => (finish = r)));
  const { rerender } = draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '10 min' }));
  await flush();
  redraw(rerender, { ...meeting('ok'), key: '2-0' });
  await flush();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe('Posting');
  finish('sent');
  await flush();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe('Posted');
  await flush(10_000);
  // The native contract: each read's key resolves to its meeting; a refused post keeps the chat thread by meeting, not by key,
  // and Open chat instead finds it only through a live key of that same meeting.
  const meetingOf: Record<string, string> = { '1-0': 'plan', '2-0': 'plan', '3-0': 'plan', '3-1': 'budget' };
  const threads = new Set<string>();
  mocks.set('wall2_meet_late', (args) => {
    threads.add(meetingOf[args?.key as string]);
    return Promise.reject(new Error('cant-post'));
  });
  mocks.set('wall2_meet_late_open_chat', (args) => {
    calls.push({ command: 'wall2_meet_late_open_chat', args });
    return threads.has(meetingOf[args?.key as string]) ? null : Promise.reject(new Error('unavailable'));
  });
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  fireEvent.click(screen.getByRole('menuitem', { name: '5 min' }));
  await flush();
  redraw(rerender, { ...meeting('ok'), key: '3-0' });
  await flush();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe("Can't post here");
  fireEvent.click(screen.getByRole('button', { name: 'Open chat instead' }));
  await flush();
  expect(calls).toEqual([{ command: 'wall2_meet_late_open_chat', args: { key: '3-0' } }]);
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).not.toBe('Could not open chat');
});

it('a real switch to another meeting still closes the menu', async () => {
  const { rerender } = draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  redraw(rerender, { ...meeting('ok'), key: '2-0', start: '2026-11-12T18:00:00Z', end: '2026-11-12T18:30:00Z' });
  await flush();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('the same meeting going dim and back closes the menu and drops the note', async () => {
  const { rerender } = draw(meeting('ok'));
  fireEvent.click(screen.getByRole('button', { name: 'Running late' }));
  expect(screen.getByRole('menu')).toBeTruthy();
  redraw(rerender, { ...meeting('not-allowed'), key: '2-0' });
  await flush();
  redraw(rerender, { ...meeting('ok'), key: '3-0' });
  await flush();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'Running late' }).textContent).toBe('Running late');
});
