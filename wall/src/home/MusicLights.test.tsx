import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { resetTip } from '../ui/HoverTip';
import { MusicLightsPill } from './MusicLights';
import type { MusicLightsView } from './musicLightsModel';
import { MUSIC_LIGHTS_POLL_MS, resetMusicLights, useMusicLights } from './musicLightsStore';

const base: MusicLightsView = {
  on: true,
  auto: true,
  presetId: 'balanced',
  running: true,
  waiting: null,
  outside: false,
  song: { title: 'Night Drive', artist: 'Neon Coast' },
  stoppedOther: null,
  engineUp: true,
  canWrite: true,
  writeBlock: null,
};

let state: MusicLightsView | null;
let readWord: string | null;
let reads: number;
let sets: Record<string, unknown>[];
let opened: number;

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetTip();
  resetMusicLights();
  state = { ...base };
  readWord = null;
  reads = 0;
  sets = [];
  opened = 0;
  mocks.set('wall2_music_lights', () => {
    reads += 1;
    if (readWord) throw readWord;
    return { ...state };
  });
  mocks.set('wall2_music_lights_set', (args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    sets.push(a);
    if (state && typeof a.on === 'boolean') state = { ...state, on: a.on, running: a.on };
    if (state && typeof a.auto === 'boolean') state = { ...state, auto: a.auto };
    if (state && typeof a.presetId === 'string') state = { ...state, presetId: a.presetId };
    return { ...state };
  });
  mocks.set('wall2_music_lights_open_settings', () => {
    opened += 1;
    return undefined;
  });
});

afterEach(() => {
  mocks.delete('wall2_music_lights');
  mocks.delete('wall2_music_lights_set');
  mocks.delete('wall2_music_lights_open_settings');
  vi.useRealTimers();
});

const pill = (c: HTMLElement) => c.querySelector('[data-part="ml-pill"]') as HTMLElement | null;

it('shows the pill once read, and reads again every 5 seconds', async () => {
  const view = render(<MusicLightsPill />);
  expect(pill(view.container)).toBeNull();
  await flush();
  expect(pill(view.container)?.dataset.state).toBe('running');
  expect(view.container.querySelector('.ml-word')?.textContent).toBe('Lights');
  const first = reads;
  await flush(MUSIC_LIGHTS_POLL_MS);
  expect(reads).toBe(first + 1);
  view.unmount();
  await flush(MUSIC_LIGHTS_POLL_MS * 2);
  expect(reads).toBe(first + 1);
});

it('a home app without music lights shows nothing', async () => {
  readWord = 'absent';
  const view = render(<MusicLightsPill />);
  await flush();
  expect(pill(view.container)).toBeNull();
});

it('Auto waiting says Waiting', async () => {
  state = { ...base, on: false, running: false, song: null, waiting: 'no-music' };
  const view = render(<MusicLightsPill />);
  await flush();
  expect(pill(view.container)?.dataset.state).toBe('waiting');
  expect(view.container.querySelector('.ml-word')?.textContent).toBe('Waiting');
});

it('the pill switch turns music lights off and Auto with them', async () => {
  const view = render(<MusicLightsPill />);
  await flush();
  fireEvent.click(view.container.querySelector('[data-part="ml-pill-switch"]') as HTMLElement);
  await flush();
  expect(sets).toEqual([{ on: false, auto: false }]);
  expect(view.container.querySelector('[data-part="ml-pill-switch"]')?.getAttribute('aria-checked')).toBe('false');
  // The switch alone never opens the popup.
  expect(view.container.querySelector('[data-part="music-lights-pop"]')).toBeNull();
});

it('the popup: follows the song, picks a level, sets Auto, opens More settings', async () => {
  const view = render(<MusicLightsPill />);
  await flush();
  fireEvent.click(view.container.querySelector('.ml-main') as HTMLElement);
  const pop = view.container.querySelector('[data-part="music-lights-pop"]') as HTMLElement;
  expect(pop).not.toBeNull();
  expect(pop.querySelector('[data-part="ml-status"]')?.textContent).toBe('Following Night Drive, Neon Coast');
  expect(pop.querySelector('.ml-seg-btn.on')?.textContent).toBe('Balanced');
  expect(pop.textContent).toContain('Turns on with the music, off when it stops');
  expect(pop.textContent).toContain('Uses the house Hue stream, so Gaming Desk sync pauses while this runs.');
  fireEvent.click(pop.querySelector('[data-level="spotlight"]') as HTMLElement);
  await flush();
  expect(sets.at(-1)).toEqual({ presetId: 'spotlight' });
  expect(view.container.querySelector('.ml-seg-btn.on')?.textContent).toBe('Spotlight');
  fireEvent.click(view.container.querySelector('[data-part="ml-auto-switch"]') as HTMLElement);
  await flush();
  expect(sets.at(-1)).toEqual({ auto: false });
  fireEvent.click(view.container.querySelector('[data-part="ml-more"]') as HTMLElement);
  await flush();
  expect(opened).toBe(1);
  expect(view.container.querySelector('[data-part="music-lights-pop"]')).toBeNull();
});

it('Escape and a click outside close the popup', async () => {
  const view = render(<MusicLightsPill />);
  await flush();
  fireEvent.click(view.container.querySelector('.ml-main') as HTMLElement);
  expect(view.container.querySelector('[data-part="music-lights-pop"]')).not.toBeNull();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(view.container.querySelector('[data-part="music-lights-pop"]')).toBeNull();
  fireEvent.click(view.container.querySelector('.ml-main') as HTMLElement);
  fireEvent.pointerDown(document.body);
  expect(view.container.querySelector('[data-part="music-lights-pop"]')).toBeNull();
});

it('no desk token: the switch sends nothing and opens the popup, which says why', async () => {
  state = { ...base, canWrite: false, writeBlock: 'not-set-up' };
  const view = render(<MusicLightsPill />);
  await flush();
  fireEvent.click(view.container.querySelector('[data-part="ml-pill-switch"]') as HTMLElement);
  await flush();
  expect(sets).toEqual([]);
  expect(view.container.querySelector('[data-part="ml-fail"]')?.textContent).toContain('Add the desk token in Tools');
});

it('a read that started before a change ended never undoes it', async () => {
  let release: (() => void) | undefined;
  mocks.set('wall2_music_lights', async () => {
    const before = { ...state };
    await new Promise<void>((r) => (release = r));
    return before;
  });
  const reading = useMusicLights.getState().read();
  await useMusicLights.getState().change({ on: false, auto: false });
  release?.();
  await reading;
  expect(useMusicLights.getState().view?.on).toBe(false);
});
