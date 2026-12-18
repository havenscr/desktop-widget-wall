import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// "YouTube as sound only" (Tools, Unofficial extras): on, a video leaves Watch and plays on out of sight; off, leaving pauses it.
vi.mock('../../bridge/tauri', () => ({
  isTauri: () => true,
  mocks: new Map(),
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'wall2_display_state') return { visible: true };
    if (cmd === 'wall2_monitors_mode') return { active: false };
    if (cmd === 'wall2_idle_state') return { idle: false };
    throw new Error('not mocked');
  }),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));

import { resetSoundOnly, useSoundOnly } from '../../settings/extras';
import { usePlaceStore } from '../../state/places';
import { SAVED_KEY } from './saved';
import { resetWatch, useWatchStore } from './store';
import { WatchStageLayer } from './StageLayer';

const V = 'Ab3dEfGh1jK';

async function start(kind: 'video' | 'twitch' = 'video') {
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: V, label: 'Night drive mix' }]));
  resetWatch();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  useWatchStore.getState().setTab('watch');
  useWatchStore.getState().play(kind === 'video' ? { kind: 'video', id: V } : { kind: 'twitch', id: 'somechannel' });
  render(<WatchStageLayer />);
  await act(async () => {});
}

beforeEach(() => {
  localStorage.clear();
  resetSoundOnly();
});
afterEach(() => {
  localStorage.clear();
  resetSoundOnly();
});

it('on (the default): leaving Watch plays the video on out of sight', async () => {
  await start();
  await act(async () => useWatchStore.getState().setTab('listen'));
  expect(useWatchStore.getState().playing).not.toBeNull();
  expect(useWatchStore.getState().paused).toBe(false);
});

it('off: leaving Watch pauses the video; staying on Watch does not', async () => {
  await start();
  await act(async () => useSoundOnly.getState().setOn(false));
  expect(useWatchStore.getState().paused).toBe(false);
  await act(async () => useWatchStore.getState().setTab('listen'));
  expect(useWatchStore.getState().paused).toBe(true);
  expect(useWatchStore.getState().playing).not.toBeNull();
});

it('off: switching it off while a video plays out of sight pauses it', async () => {
  await start();
  await act(async () => useWatchStore.getState().setTab('listen'));
  expect(useWatchStore.getState().paused).toBe(false);
  await act(async () => useSoundOnly.getState().setOn(false));
  expect(useWatchStore.getState().paused).toBe(true);
});

it('off: a Twitch stream is not a YouTube video and is left alone', async () => {
  await start('twitch');
  await act(async () => useSoundOnly.getState().setOn(false));
  await act(async () => useWatchStore.getState().setTab('listen'));
  expect(useWatchStore.getState().paused).toBe(false);
});
