import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetMusicLights, type MusicLightsView } from '../../home';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetHome } from '../homeStore';
import { OfficeMoods } from '../OfficeMoods';
import { SYNC_POLL_MS, resetLightSync, useLightSync } from './store';

// Music lights on Home and the office Music sync share the Hue bridge's one stream: the chip says when the house took it, and asks
// before taking it back.

const house: MusicLightsView = {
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

let calls: string[];
let running: boolean;
let lights: MusicLightsView | null;
let setWord: string | null;
let sets: Record<string, unknown>[];

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetHome();
  resetTip();
  resetLightSync();
  resetMusicLights();
  calls = [];
  running = false;
  lights = null;
  setWord = null;
  sets = [];
  const answer = () => ({ stale: false, moods: [{ id: 'gaming', label: 'Gaming', line: null, active: false }], off: { active: true }, canWrite: true, writeBlock: null });
  mocks.set('wall2_office_moods', () => answer());
  mocks.set('wall2_lightsync_status', () => ({ paired: true, bridgeChanged: false, running, starting: false, lastError: running ? null : 'dtls', stoppedHueSync: false }));
  mocks.set('wall2_lightsync_start', () => {
    calls.push('start');
    running = true;
    return 'started';
  });
  mocks.set('wall2_lightsync_stop', () => {
    calls.push('stop');
    running = false;
  });
  mocks.set('wall2_lightsync_tune', () => undefined);
  mocks.set('wall2_music_lights', () => {
    if (!lights) throw 'absent';
    return { ...lights };
  });
  mocks.set('wall2_music_lights_set', (args) => {
    calls.push('house-set');
    sets.push((args ?? {}) as Record<string, unknown>);
    if (setWord) throw setWord;
    lights = { ...(lights as MusicLightsView), on: false, auto: false, running: false, song: null };
    return { ...lights };
  });
});

afterEach(() => {
  resetLightSync();
  resetMusicLights();
  vi.useRealTimers();
  mocks.clear();
  resetHome();
  resetTip();
});

const show = async () => {
  const view = render(
    <>
      <OfficeMoods />
      <HoverTipLayer />
    </>,
  );
  await flush();
  return view;
};
const chip = () => document.querySelector('[data-mood="sync"]') as HTMLElement;
const flip = () => fireEvent.click(chip().querySelector('[data-part="sync-switch"]') as HTMLElement);
const ask = () => document.querySelector('[data-part="sync-ask"]') as HTMLElement | null;

it('with no music lights, the switch starts sync at once', async () => {
  await show();
  flip();
  await flush();
  expect(ask()).toBeNull();
  expect(calls).toEqual(['start']);
});

it('music lights holding the stream: the switch asks first, and Cancel leaves both alone', async () => {
  lights = { ...house };
  await show();
  flip();
  await flush();
  expect(ask()?.getAttribute('role')).toBe('alertdialog');
  expect(ask()?.textContent).toContain('Music lights on Home are using the Hue stream');
  expect(calls).toEqual([]);
  fireEvent.click(document.querySelector('[data-part="sync-ask-no"]') as HTMLElement);
  await flush();
  expect(ask()).toBeNull();
  expect(calls).toEqual([]);
});

it('Take it back turns music lights off, Auto too, then starts sync', async () => {
  lights = { ...house };
  await show();
  flip();
  await flush();
  fireEvent.click(document.querySelector('[data-part="sync-ask-yes"]') as HTMLElement);
  await flush();
  expect(sets).toEqual([{ on: false, auto: false }]);
  expect(calls).toEqual(['house-set', 'start']);
  expect(chip().dataset.state).toBe('on');
});

it('music lights refusing to stop: sync does not start, and the chip says why', async () => {
  lights = { ...house };
  setWord = 'forbidden';
  await show();
  flip();
  await flush();
  fireEvent.click(document.querySelector('[data-part="sync-ask-yes"]') as HTMLElement);
  await flush();
  expect(calls).toEqual(['house-set']);
  expect(chip().dataset.state).toBe('failed');
  expect(document.querySelector('[data-part="sync-fail"]')?.textContent).toContain('Music lights on Home would not turn off');
});

it('Auto waiting (not running) does not hold the stream: no ask', async () => {
  lights = { ...house, on: false, running: false, song: null, waiting: 'desk-sync' };
  await show();
  flip();
  await flush();
  expect(ask()).toBeNull();
  expect(calls).toEqual(['start']);
});

it('sync ended because music lights took the stream: Paused for house music lights, not a failure', async () => {
  await show();
  flip();
  await flush();
  expect(chip().dataset.state).toBe('on');
  // The house turns music lights on by hand: it stops the desk's stream.
  lights = { ...house, on: true, auto: false, stoppedOther: 'Gaming Desk' };
  running = false;
  await flush(SYNC_POLL_MS);
  expect(chip().dataset.state).toBe('paused');
  expect(useLightSync.getState().failure).toBeNull();
  expect(document.querySelector('[data-part="sync-fail"]')?.textContent).toBe('Paused for house music lights.');
  fireEvent.mouseEnter(chip().querySelector('[data-part="sync-switch"]') as HTMLElement);
  await flush(300);
  expect(document.querySelector('.hover-tip')?.textContent).toContain('Paused for house music lights');
});

it('sync ended for another reason: the failure stays a failure', async () => {
  lights = null;
  await show();
  flip();
  await flush();
  running = false;
  await flush(SYNC_POLL_MS);
  expect(chip().dataset.state).toBe('failed');
});
