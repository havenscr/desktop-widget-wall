import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { HoverTipLayer, resetTip, TIP_DELAY_MS } from '../ui/HoverTip';
import { DndKey } from './DndKey';
import { DND_DIM_TIP, dndAnswer, dndLabel, dndNote, readAnswer } from './dndModel';
import { BEFORE_LATER } from './heroModel';
import type { DndState, Meeting } from './model';

const spec = BEFORE_LATER.find((k) => k.label === 'Do Not Disturb')!;
const until = new Date(2026, 10, 12, 15, 30).toISOString();
const meeting = (dnd: DndState | undefined, dndUntil?: string): Meeting => ({
  key: '1-0',
  accountId: 'work',
  title: 'Standup',
  start: '2026-11-12T17:00:00Z',
  end: '2026-11-12T17:30:00Z',
  canJoin: true,
  ...(dnd ? { teams: { late: 'ok' as const, dnd, ...(dndUntil ? { dndUntil } : {}) } } : {}),
});
let calls: { command: string; args?: unknown }[] = [];
let readReply: unknown;

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const draw = (m: Meeting | undefined) =>
  render(
    <>
      <DndKey k={spec} meeting={m} />
      <HoverTipLayer />
    </>,
  );
const key = () => screen.getByRole('button', { name: /Do Not Disturb|DND/ });

beforeEach(() => {
  vi.useFakeTimers();
  resetTip();
  calls = [];
  readReply = { state: 'off' };
  mocks.set('wall2_meet_dnd_read', (args) => (calls.push({ command: 'read', args }), readReply));
  mocks.set('wall2_meet_dnd', (args) => (calls.push({ command: 'dnd', args }), { state: (args as { on: boolean }).on ? 'on-wall' : 'off', until }));
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
});

it('the key is live in the deck', () => {
  expect(spec.live).toBe('dnd');
});

it('the dim states are dashed keys with their own tooltip and never call Rust', async () => {
  for (const state of ['not-work', 'not-allowed'] as const) {
    const { unmount } = draw(meeting(state));
    expect(key().className).toContain('later');
    fireEvent.click(key());
    fireEvent.mouseEnter(key());
    await flush(TIP_DELAY_MS + 10);
    expect(screen.getByText(DND_DIM_TIP[state])).toBeTruthy();
    unmount();
    resetTip();
  }
  expect(DND_DIM_TIP['not-work']).toBe('Work account meetings only');
  expect(DND_DIM_TIP['not-allowed']).toBe('Allow Teams actions in Tools');
  expect(calls).toEqual([]);
});

it('a meeting with no dnd answer, or no meeting, is dim', () => {
  expect(dndAnswer(meeting(undefined)).state).toBe('not-work');
  draw(undefined);
  expect(key().className).toContain('later');
});

it('off: a press sets Do Not Disturb with the meeting key only, then lights and says until when', async () => {
  draw(meeting('off'));
  await flush();
  expect(key().className).not.toContain('lit');
  fireEvent.click(key());
  await flush();
  expect(calls.filter((c) => c.command === 'dnd')).toEqual([{ command: 'dnd', args: { key: '1-0', on: true } }]);
  expect(key().className).toContain('lit');
  expect(key().textContent).toBe('DND until 3:30 PM');
});

it('on by the wall: a press clears it', async () => {
  readReply = { state: 'on-wall', until };
  draw(meeting('on-wall', until));
  await flush();
  expect(key().textContent).toBe('DND until 3:30 PM');
  expect(key().className).toContain('lit');
  readReply = { state: 'off' };
  fireEvent.click(key());
  await flush();
  expect(calls.filter((c) => c.command === 'dnd')).toEqual([{ command: 'dnd', args: { key: '1-0', on: false } }]);
  expect(key().textContent).toBe('Do Not Disturb');
  expect(key().className).not.toContain('lit');
});

it('set in Teams: the key says so, is dim and inert', async () => {
  readReply = { state: 'on-elsewhere' };
  draw(meeting('off'));
  await flush();
  expect(key().textContent).toBe('DND on (set in Teams)');
  expect(key().className).toContain('later');
  fireEvent.click(key());
  await flush();
  expect(calls.filter((c) => c.command === 'dnd')).toEqual([]);
});

it('a press that Rust refuses as set elsewhere turns the key into the set in Teams state', async () => {
  draw(meeting('on-wall', until));
  mocks.set('wall2_meet_dnd', (args) => (calls.push({ command: 'dnd', args }), { state: 'on-elsewhere' }));
  fireEvent.click(key());
  await flush();
  expect(key().textContent).toBe('DND on (set in Teams)');
});

it('a failed or busy press says so for a few seconds, then shows the label again', async () => {
  draw(meeting('off'));
  mocks.set('wall2_meet_dnd', () => ({ state: 'failed' }));
  fireEvent.click(key());
  await flush();
  expect(key().textContent).toBe('Could not change DND');
  await flush(6000);
  expect(key().textContent).toBe('Do Not Disturb');
  mocks.set('wall2_meet_dnd', () => Promise.reject(new Error('boom')));
  fireEvent.click(key());
  await flush();
  expect(key().textContent).toBe('Could not change DND');
  expect(dndNote('busy')).toBe('Working on it');
  expect(dndNote('wrong-account')).toBe('Signed in as a different account');
});

it('the answer words are read safely', () => {
  expect(readAnswer({ state: 'on-wall', until }).state).toBe('on-wall');
  expect(readAnswer({ state: 'nonsense' }).state).toBe('failed');
  expect(readAnswer(null).state).toBe('failed');
  expect(dndLabel('Do Not Disturb', { state: 'off' })).toBe('Do Not Disturb');
  expect(dndLabel('Do Not Disturb', { state: 'on-wall' })).toBe('DND on');
});

it("a switch to another meeting before a press resolves leaves the key enabled and keeps the answer, since presence is the person's", async () => {
  let release: (v: unknown) => void = () => undefined;
  mocks.set('wall2_meet_dnd', () => new Promise((resolve) => (release = resolve)));
  const ui = (m: Meeting) => (
    <>
      <DndKey k={spec} meeting={m} />
      <HoverTipLayer />
    </>
  );
  const view = render(ui(meeting('off')));
  await flush();
  fireEvent.click(key());
  await flush();
  expect((key() as HTMLButtonElement).disabled).toBe(true);
  view.rerender(ui({ ...meeting('off'), key: '2-0', start: '2026-11-12T18:00:00Z', end: '2026-11-12T18:30:00Z' }));
  await flush();
  release({ state: 'on-wall', until });
  await flush();
  expect((key() as HTMLButtonElement).disabled).toBe(false);
  expect(key().className).toContain('lit');
  // The next press clears it, the right way round.
  calls = [];
  mocks.set('wall2_meet_dnd', (args) => (calls.push({ command: 'dnd', args }), { state: 'off' }));
  fireEvent.click(key());
  await flush();
  expect(calls).toEqual([{ command: 'dnd', args: { key: '2-0', on: false } }]);
});

const ui = (m: Meeting) => (
  <>
    <DndKey k={spec} meeting={m} />
    <HoverTipLayer />
  </>
);

it('a key renewed by a read never reads Do Not Disturb again; a real switch to another meeting does', async () => {
  const view = render(ui(meeting('off')));
  await flush();
  expect(calls).toEqual([{ command: 'read', args: { key: '1-0' } }]);
  view.rerender(ui({ ...meeting('off'), key: '2-0' }));
  await flush();
  view.rerender(ui({ ...meeting('off'), key: '3-0' }));
  await flush();
  expect(calls.filter((c) => c.command === 'read')).toHaveLength(1);
  view.rerender(ui({ ...meeting('off'), key: '4-0', start: '2026-11-12T18:00:00Z', end: '2026-11-12T18:30:00Z' }));
  await flush();
  expect(calls.filter((c) => c.command === 'read')).toEqual([
    { command: 'read', args: { key: '1-0' } },
    { command: 'read', args: { key: '4-0' } },
  ]);
});

it('a press goes with the newest key, and its answer lands across a renewed key', async () => {
  let release: (v: unknown) => void = () => undefined;
  const view = render(ui(meeting('off')));
  await flush();
  view.rerender(ui({ ...meeting('off'), key: '2-0' }));
  await flush();
  mocks.set('wall2_meet_dnd', (args) => (calls.push({ command: 'dnd', args }), new Promise((resolve) => (release = resolve))));
  fireEvent.click(key());
  await flush();
  expect(calls.filter((c) => c.command === 'dnd')).toEqual([{ command: 'dnd', args: { key: '2-0', on: true } }]);
  view.rerender(ui({ ...meeting('off'), key: '3-0' }));
  await flush();
  release({ state: 'on-wall', until });
  await flush();
  expect((key() as HTMLButtonElement).disabled).toBe(false);
  expect(key().className).toContain('lit');
  expect(key().textContent).toBe('DND until 3:30 PM');
});
