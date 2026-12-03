import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LIVE_FOR_MS, noteLive, resetLiveNow, useLiveNow } from './liveNow';

const id = 'Vid00000001';
beforeEach(() => {
  vi.useFakeTimers();
  resetLiveNow();
});
afterEach(() => {
  resetLiveNow();
  vi.useRealTimers();
});

it('a live answer lapses after the live window, so an ended broadcast stops reading live', () => {
  noteLive(id, true);
  expect(useLiveNow.getState().ids.has(id)).toBe(true);
  vi.advanceTimersByTime(LIVE_FOR_MS - 1);
  expect(useLiveNow.getState().ids.has(id)).toBe(true);
  vi.advanceTimersByTime(1);
  expect(useLiveNow.getState().ids.has(id)).toBe(false);
});

it('a fresh live answer restarts the window, and a not-live answer clears it at once', () => {
  noteLive(id, true);
  vi.advanceTimersByTime(LIVE_FOR_MS - 10);
  noteLive(id, true);
  vi.advanceTimersByTime(20);
  expect(useLiveNow.getState().ids.has(id)).toBe(true);
  noteLive(id, false);
  expect(useLiveNow.getState().ids.has(id)).toBe(false);
  vi.advanceTimersByTime(LIVE_FOR_MS);
  expect(useLiveNow.getState().ids.has(id)).toBe(false);
});
