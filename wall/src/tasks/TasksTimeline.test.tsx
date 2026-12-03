// @ts-ignore node's own file call; the stylesheet rules are read as text.
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { Frame, ribbonKind } from '../screens/Frame';
import { usePlaceStore } from '../state/places';
import { EDGE_CLOSE_MS, EDGE_OPEN_MS } from './TasksTimeline';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const layer = () => document.querySelector<HTMLElement>('.t-day .u-work')!;
const day = () => document.querySelector<HTMLElement>('.t-day')!;

beforeEach(() => {
  vi.useFakeTimers();
  mocks.set('wall2_meet_day', () => ({ accounts: [], events: [] }));
  usePlaceStore.setState({ active: 'tasks' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
  usePlaceStore.setState({ active: 'work' });
});

it('on Tasks the bottom is the thin line, not the full ribbon, and the frame keeps its rows', async () => {
  render(<Frame place="tasks">{null}</Frame>);
  await flush();
  expect(ribbonKind('tasks')).toBeNull();
  expect(document.querySelector('.rib-line')).not.toBeNull();
  expect(document.querySelector('.main > .rib')).toBeNull();
  expect(document.querySelector('.main')!.className).toBe('main');
  expect(layer().hasAttribute('data-shown')).toBe(false);
  expect(layer().hasAttribute('inert')).toBe(true);
  expect(layer().querySelector('.rib')).toBeNull();
});

it('the pointer at the bottom edge slides the short calendar up, and it goes after the pointer leaves', async () => {
  render(<Frame place="tasks">{null}</Frame>);
  await flush();
  fireEvent.pointerEnter(day());
  await flush(EDGE_OPEN_MS + 20);
  expect(layer().hasAttribute('data-shown')).toBe(true);
  expect(layer().hasAttribute('inert')).toBe(false);
  expect(layer().classList.contains('slide')).toBe(true);
  expect(layer().querySelector('.rib')).not.toBeNull();
  // The cover takes the clicks, so the chips under it are out of the Tab order.
  expect(layer().querySelector(':scope > .rib')!.hasAttribute('inert')).toBe(true);
  expect(document.querySelector('.main')!.hasAttribute('data-work-shown')).toBe(true);
  fireEvent.pointerLeave(day());
  await flush(EDGE_CLOSE_MS + 20);
  expect(layer().hasAttribute('data-shown')).toBe(false);
  expect(document.querySelector('.main')!.hasAttribute('data-work-shown')).toBe(false);
});

it('a click on the line or on the short calendar goes to the Work tab, never full screen', async () => {
  render(<Frame place="tasks">{null}</Frame>);
  await flush();
  fireEvent.click(document.querySelector('.t-edge')!);
  expect(usePlaceStore.getState().active).toBe('work');
  usePlaceStore.setState({ active: 'tasks' });
  fireEvent.pointerEnter(day());
  await flush(EDGE_OPEN_MS + 20);
  fireEvent.click(document.querySelector('.t-cover')!);
  expect(usePlaceStore.getState().active).toBe('work');
  expect(document.querySelector('.day-drawer')).toBeNull();
});

it('the calendar slides up from below the frame and covers no lane: it is 104 px at the foot', () => {
  const css = (readFileSync('src/styles/tasks.css', 'utf8') as string).replace(/\r\n/g, '\n');
  expect(/\.t-day \{([^}]*)\}/.exec(css)?.[1] ?? '').toMatch(/height:\s*104px/);
  expect(/\.t-day \.u-work\.slide \{([^}]*)\}/.exec(css)?.[1] ?? '').toMatch(/translateY\(100%\)/);
});
