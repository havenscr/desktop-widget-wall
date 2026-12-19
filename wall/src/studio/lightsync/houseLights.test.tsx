import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetMusicLights, useMusicLights, type MusicLightsView } from '../../home';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetHome } from '../homeStore';
import { OfficeMoods } from '../OfficeMoods';
import { HOUSE_PAUSE_POLL_MS, HOUSE_READ_MS, SYNC_POLL_MS, resetLightSync, useLightSync } from './store';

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
let readWord: string | null;
let readGate: Promise<void> | null;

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
  readWord = null;
  readGate = null;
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
  mocks.set('wall2_music_lights', async () => {
    if (readGate) await readGate;
    if (readWord) throw readWord;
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

it('the chip shows no stray text', async () => {
  await show();
  expect(chip().textContent).toBe('Music sync');
  // The text beside the chip in the row, which a stray comment in the markup would show.
  const row = document.querySelector('[data-slot="office-lights"]') as HTMLElement;
  expect([...row.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())).toEqual([]);
  expect(row.textContent).not.toContain('A click anywhere');
});

it('a stale running view is not trusted when a read made now says music lights stopped', async () => {
  useMusicLights.setState({ view: { ...house } });
  lights = { ...house, on: false, auto: false, running: false, song: null };
  await show();
  flip();
  await flush();
  expect(ask()).toBeNull();
  expect(calls).toEqual(['start']);
});

it('a read that fails while the last one had music lights running still asks; an unreachable home app says so', async () => {
  useMusicLights.setState({ view: { ...house } });
  lights = { ...house };
  readWord = 'unreachable';
  setWord = 'unreachable';
  await show();
  flip();
  await flush();
  expect(ask()).not.toBeNull();
  fireEvent.click(document.querySelector('[data-part="sync-ask-yes"]') as HTMLElement);
  await flush();
  expect(calls).toEqual(['house-set']);
  expect(chip().dataset.state).toBe('failed');
  const said = document.querySelector('[data-part="sync-fail"]')?.textContent ?? '';
  expect(said).toContain('The home app did not answer');
  expect(said).not.toContain('would not turn off');
});

it('a slow read while the last one had music lights running asks once the wait is over', async () => {
  useMusicLights.setState({ view: { ...house } });
  lights = { ...house };
  readGate = new Promise<void>(() => undefined);
  await show();
  flip();
  await flush(HOUSE_READ_MS - 100);
  expect(ask()).toBeNull();
  expect(calls).toEqual([]);
  await flush(200);
  expect(ask()).not.toBeNull();
  expect(calls).toEqual([]);
});

it('a slow read with nothing known about music lights starts sync after the wait', async () => {
  readGate = new Promise<void>(() => undefined);
  await show();
  flip();
  await flush(HOUSE_READ_MS + 100);
  expect(ask()).toBeNull();
  expect(calls).toEqual(['start']);
});

it('music lights stopped between the ask and Take it back: they are left alone and sync starts', async () => {
  lights = { ...house };
  await show();
  flip();
  await flush();
  lights = { ...house, on: false, auto: true, running: false, song: null, waiting: 'no-music' };
  fireEvent.click(document.querySelector('[data-part="sync-ask-yes"]') as HTMLElement);
  await flush();
  expect(sets).toEqual([]);
  expect(calls).toEqual(['start']);
});

it('another music lights change still going: Take it back says to try again, not that they would not turn off', async () => {
  lights = { ...house };
  await show();
  flip();
  await flush();
  useMusicLights.setState({ pending: { on: true } });
  fireEvent.click(document.querySelector('[data-part="sync-ask-yes"]') as HTMLElement);
  await flush();
  expect(calls).toEqual([]);
  expect(document.querySelector('[data-part="sync-fail"]')?.textContent).toContain('still changing');
});

it('the ask goes away with the chip', async () => {
  lights = { ...house };
  const view = await show();
  flip();
  await flush();
  expect(useLightSync.getState().askTake).toBe(true);
  view.unmount();
  expect(useLightSync.getState().askTake).toBe(false);
});

it('while the house read is slow after sync ended, the chip never shows a failure first', async () => {
  await show();
  flip();
  await flush();
  lights = { ...house, on: true, auto: false, stoppedOther: 'Gaming Desk' };
  let release: () => void = () => undefined;
  readGate = new Promise<void>((r) => (release = r));
  running = false;
  await flush(SYNC_POLL_MS);
  expect(chip().dataset.state).toBe('on');
  expect(useLightSync.getState().failure).toBeNull();
  readGate = null;
  release();
  await flush();
  expect(chip().dataset.state).toBe('paused');
  expect(useLightSync.getState().failure).toBeNull();
});

it('the pause ends when music lights stop, with Home not showing', async () => {
  await show();
  flip();
  await flush();
  lights = { ...house, on: true, auto: false, stoppedOther: 'Gaming Desk' };
  running = false;
  await flush(SYNC_POLL_MS);
  expect(chip().dataset.state).toBe('paused');
  lights = { ...house, on: false, auto: false, running: false, song: null };
  await flush(HOUSE_PAUSE_POLL_MS);
  expect(chip().dataset.state).toBe('off');
});

it('the pause ends when the home app no longer has music lights', async () => {
  await show();
  flip();
  await flush();
  lights = { ...house, on: true, auto: false, stoppedOther: 'Gaming Desk' };
  running = false;
  await flush(SYNC_POLL_MS);
  expect(chip().dataset.state).toBe('paused');
  lights = null;
  await flush(HOUSE_PAUSE_POLL_MS);
  expect(chip().dataset.state).toBe('off');
});

it('a failed read keeps the pause', async () => {
  await show();
  flip();
  await flush();
  lights = { ...house, on: true, auto: false, stoppedOther: 'Gaming Desk' };
  running = false;
  await flush(SYNC_POLL_MS);
  readWord = 'unreachable';
  await flush(HOUSE_PAUSE_POLL_MS * 2);
  expect(chip().dataset.state).toBe('paused');
});
