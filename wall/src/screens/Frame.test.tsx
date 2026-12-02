import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { usePlaceStore, type PlaceId } from '../state/places';
import { ribbonKind } from './Frame';
import { Screens } from './Screens';

beforeEach(() => {
  vi.useFakeTimers();
  // A fixed clock, so the ribbon these screens carry never depends on when the test runs.
  vi.setSystemTime(new Date(2026, 10, 11, 10, 24));
  mocks.set('wall2_meet_day', () => ({ accounts: [], events: [] }));
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  usePlaceStore.setState({ active: 'work' });
});

async function show(place: PlaceId) {
  usePlaceStore.setState({ active: place });
  const r = render(<Screens />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return r;
}

it('puts the ribbon on Work, Home and Meet in the three-row frame', async () => {
  for (const place of ['work', 'home', 'meet'] as const) {
    const r = await show(place);
    const main = r.container.querySelector('.main')!;
    expect(main.className).toBe('main');
    expect(main.querySelector(':scope > .top .clk')).not.toBeNull();
    expect(main.querySelector(':scope > .band')).not.toBeNull();
    expect(main.querySelector(':scope > .rib')).not.toBeNull();
    r.unmount();
  }
});

it('renders no ribbon on Zen or Unwind', async () => {
  for (const place of ['zen', 'unwind'] as const) {
    const r = await show(place);
    expect(r.container.querySelector('.main')!.className).toBe('main tall');
    expect(r.container.querySelector('.rib')).toBeNull();
    r.unmount();
  }
  expect(ribbonKind('zen')).toBeNull();
  expect(ribbonKind('unwind')).toBeNull();
});

it('Home hosts the moods and the network tile, with no placeholder heading', async () => {
  const r = await show('home');
  expect(r.container.querySelector('h1')).toBeNull();
  expect(r.container.querySelector('.home .moods, .home [aria-label="Moods"]')).not.toBeNull();
  expect(r.container.querySelector('.home .network')).not.toBeNull();
  expect(ribbonKind('home')).toBe('home');
});

it('keeps the same clock element when the place changes', async () => {
  const r = await show('work');
  const clk = r.container.querySelector('.clk');
  act(() => usePlaceStore.setState({ active: 'home' }));
  expect(r.container.querySelector('.clk')).toBe(clk);
});

it('Meet shows the ribbon with today\'s events', async () => {
  vi.setSystemTime(new Date(2026, 10, 11, 12, 12));
  const at = (h: number, m: number) => new Date(2026, 10, 11, h, m).toISOString();
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: [
      { key: 'd-0', accountId: 'work', title: 'AE sync', start: at(9, 0), end: at(9, 45), canJoin: true, isLive: false },
      { key: 'd-1', accountId: 'work', title: 'Call', start: at(12, 0), end: at(12, 25), canJoin: true, isLive: false },
    ],
  }));
  const r = await show('meet');
  const rib = r.container.querySelector('.main > .rib')!;
  expect(rib.getAttribute('data-kind')).toBe('work');
  expect([...rib.querySelectorAll('.ev')].map((e) => [e.textContent, e.className])).toEqual([
    ['AE sync', 'ev past'],
    ['', 'ev now'],
  ]);
  // The short chip's title is written beside it and is still its accessible name.
  expect([...rib.querySelectorAll('.ev-side')].map((e) => [e.textContent, e.className])).toEqual([['Call', 'ev-side spill now']]);
  expect(rib.querySelectorAll('.ev')[1].getAttribute('aria-label')).toMatch(/^Call, /);
});
