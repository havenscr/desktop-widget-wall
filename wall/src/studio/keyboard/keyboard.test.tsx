import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { KEYBOARD_WITH_SYNC_KEY } from '../../settings/settings';
import { resetTip } from '../../ui/HoverTip';
import { resetLightSync, useLightSync } from '../lightsync/store';
import { fitMoodRow, SYNC_WIDTH } from '../moodRow';
import { KeyboardCard, KeyboardChip, WITH_SYNC_WORDS } from './KeyboardChip';
import { css, trouble, type KeyboardChange, type KeyboardStatus } from './model';
import { CARD_POLL_MS, HOLD_MS, IDLE_POLL_MS, resetKeyboard, useKeyboard } from './store';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

let calls: { command: string; args?: Record<string, unknown> }[];
let setUp: boolean;
let up: boolean;
let on: boolean;
let sync: boolean;
let program: Record<string, unknown>;
let musicWord: string | null;
let holdSet: (() => void) | null;
const sent = (c: string) => calls.filter((x) => x.command === c);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  calls = [];
  setUp = up = true;
  on = sync = false;
  musicWord = null;
  holdSet = null;
  program = { look: 'rain', palette: 'synthwave', music: 'rings', speed: 1, tone: 50, eggs_on: true, playing: false, paused: false, problem: '', frame: [[0, 255, 255]] };
  const log = (command: string, f: (args?: Record<string, unknown>) => unknown) =>
    mocks.set(command, async (args) => {
      calls.push({ command, args });
      return f(args);
    });
  log('wall2_keyboard_status', () => ({ setUp, on, state: setUp && up ? { ...program } : null }));
  log('wall2_keyboard_about', () => ({ keys: [[0, 0, 1]], routines: [['rain', 'Pixel rain', 'Falls.'], ['arcade', 'Arcade chase', 'Eats.']], music: [['rings', 'Rings', 'Beat.'], ['bars', 'Bars', 'Meter.']] }));
  log('wall2_keyboard_set', async (args) => {
    if (holdSet) await new Promise<void>((done) => (holdSet = done));
    Object.assign(program, args?.change);
  });
  log('wall2_keyboard_music', (args) => {
    if (musicWord && args?.on) throw musicWord;
    on = args?.on === true;
  });
  log('wall2_lightsync_status', () => ({ paired: true, bridgeChanged: false, running: sync, starting: false, lastError: null, stoppedHueSync: false }));
  log('wall2_lightsync_start', () => {
    sync = true;
    return 'running';
  });
  log('wall2_lightsync_stop', () => {
    sync = false;
  });
  resetLightSync();
  resetKeyboard();
  resetTip();
});
afterEach(() => vi.useRealTimers());

const show = async () => {
  const view = render(
    <>
      <KeyboardChip />
      <KeyboardCard />
    </>,
  );
  await flush();
  return view;
};
const chip = () => screen.getByRole('switch', { name: 'Music on the keyboard, on or off' });
const openCard = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Keyboard: looks and settings' }));
  await flush();
};

it('a wall with no keyboard set up shows no chip and reads once', async () => {
  setUp = false;
  await show();
  expect(screen.queryByText('Keyboard')).toBeNull();
  await flush(IDLE_POLL_MS * 4);
  expect(sent('wall2_keyboard_status')).toHaveLength(1);
});

it('the switch plays music on the keyboard alone, not tied to Music sync', async () => {
  await show();
  expect(chip().getAttribute('aria-checked')).toBe('false');
  fireEvent.click(chip());
  await flush();
  expect(sent('wall2_keyboard_music')[0].args).toEqual({ on: true, follow: false });
  expect(chip().getAttribute('aria-checked')).toBe('true');
  expect(sent('wall2_lightsync_start')).toHaveLength(0);
  fireEvent.click(chip());
  await flush();
  expect(sent('wall2_keyboard_music')[1].args).toMatchObject({ on: false });
  expect(chip().getAttribute('aria-checked')).toBe('false');
});

it('Music sync turns on the keyboard by default, and that session follows sync', async () => {
  await show();
  await act(() => useLightSync.getState().start());
  await flush();
  expect(sent('wall2_keyboard_music').map((c) => c.args)).toEqual([{ on: true, follow: true }]);
  expect(chip().getAttribute('aria-checked')).toBe('true');
  // The native side ends it with sync; the chip reads that soon after.
  on = false;
  await act(() => useLightSync.getState().stop());
  await flush(400);
  expect(chip().getAttribute('aria-checked')).toBe('false');
});

it('Music sync leaves the keyboard alone with the option off, and the choice is kept', async () => {
  await show();
  await openCard();
  const option = screen.getByRole('switch', { name: WITH_SYNC_WORDS });
  expect(option.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(option);
  expect(localStorage.getItem(KEYBOARD_WITH_SYNC_KEY)).toBe('off');
  resetKeyboard();
  expect(useKeyboard.getState().withSync).toBe(false);
  await act(() => useLightSync.getState().start());
  await flush();
  expect(sent('wall2_keyboard_music')).toHaveLength(0);
});

it('a keyboard that already plays by itself is not taken over by Music sync', async () => {
  await show();
  fireEvent.click(chip());
  await flush();
  await act(() => useLightSync.getState().start());
  await flush();
  expect(sent('wall2_keyboard_music').map((c) => c.args)).toEqual([{ on: true, follow: false }]);
});

it('a failed Music sync start does not start the keyboard', async () => {
  mocks.set('wall2_lightsync_start', () => Promise.reject('not-paired'));
  await show();
  await act(() => useLightSync.getState().start());
  await flush();
  expect(sent('wall2_keyboard_music')).toHaveLength(0);
});

it('turning the option on while Music sync runs applies now', async () => {
  localStorage.setItem(KEYBOARD_WITH_SYNC_KEY, 'off');
  resetKeyboard();
  await show();
  await act(() => useLightSync.getState().start());
  await flush();
  act(() => useKeyboard.getState().setWithSync(true));
  await flush();
  expect(sent('wall2_keyboard_music').map((c) => c.args)).toEqual([{ on: true, follow: true }]);
});

it('Music sync from another page with no keyboard set up shows no failure', async () => {
  setUp = false;
  musicWord = 'not-set-up';
  await act(() => useLightSync.getState().start());
  await flush();
  expect(useKeyboard.getState().failure).toBeNull();
});

it('says why when the light program is not running, and a later start clears it', async () => {
  up = false;
  musicWord = 'not-answering';
  await show();
  fireEvent.click(chip());
  await flush();
  await openCard();
  expect(screen.getByRole('alert').textContent).toContain('The keyboard light program is not running.');
  up = true;
  musicWord = null;
  fireEvent.click(chip());
  await flush();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('the card shows the live keyboard, picks looks, and closes on Escape and a click outside', async () => {
  await show();
  await openCard();
  expect(document.querySelector('.kb-board rect')?.getAttribute('fill')).toBe('hsl(0 100% 50%)');
  program.frame = [[128, 255, 255]];
  await flush(CARD_POLL_MS + 10);
  expect(document.querySelector('.kb-board rect')?.getAttribute('fill')).toBe('hsl(180 100% 50%)');
  fireEvent.click(screen.getByRole('button', { name: 'Bars' }));
  fireEvent.click(screen.getByRole('button', { name: 'Arcade chase' }));
  await flush();
  expect(sent('wall2_keyboard_set').map((c) => c.args?.change)).toEqual([{ music: 'bars' }, { look: 'arcade' }]);
  expect(screen.getByRole('button', { name: 'Bars' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  await openCard();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('dialog')).toBeNull();
});

const withHits = () => {
  const rows = [['kick', 'Kick', true, 50], ['snare', 'Snare', false, 50], ['highs', 'Highs', false, 50]];
  program.hits = { rings: rows, bars: [['sens', 'Sensitivity', null, 50]] };
  program.hearing = { kick: 0.4 };
};
const changes = () => sent('wall2_keyboard_set').map((c) => c.args?.change);

it('each hit of the picked effect has a switch and a sensitivity, and a change shows at once', async () => {
  withHits();
  await show();
  await openCard();
  const snare = () => screen.getByRole('switch', { name: 'Rings reacts to snare' });
  const slider = () => screen.getByLabelText('Snare sensitivity') as HTMLInputElement;
  expect(snare().getAttribute('aria-checked')).toBe('false');
  expect(slider().disabled).toBe(true);
  fireEvent.click(snare());
  expect(snare().getAttribute('aria-checked')).toBe('true');
  expect(slider().disabled).toBe(false);
  fireEvent.change(slider(), { target: { value: '80' } });
  expect(slider().getAttribute('aria-valuetext')).toBe('touchy');
  expect((screen.getByLabelText('Kick sensitivity') as HTMLInputElement).value).toBe('50');
  await flush();
  expect(changes()).toEqual([{ opt: ['rings', 'snare', true] }, { opt: ['rings', 'snare_sens', 80] }]);
});

it('two hits changed while one message is out both arrive, each with its newest value', async () => {
  withHits();
  await show();
  await openCard();
  holdSet = () => undefined;
  const kick = screen.getByLabelText('Kick sensitivity');
  fireEvent.change(kick, { target: { value: '40' } });
  fireEvent.change(kick, { target: { value: '30' } });
  fireEvent.click(screen.getByRole('switch', { name: 'Rings reacts to highs' }));
  fireEvent.change(kick, { target: { value: '20' } });
  const done = holdSet as () => void;
  holdSet = null;
  done();
  await flush();
  expect(changes()).toEqual([{ opt: ['rings', 'kick_sens', 40] }, { opt: ['rings', 'kick_sens', 20] }, { opt: ['rings', 'highs', true] }]);
});

it('Bars has one sensitivity and no switches, right after it is picked', async () => {
  withHits();
  await show();
  await openCard();
  fireEvent.click(screen.getByRole('button', { name: 'Bars' }));
  expect(screen.queryByLabelText('Kick sensitivity')).toBeNull();
  fireEvent.change(screen.getByLabelText('Sensitivity'), { target: { value: '60' } });
  await flush();
  expect(changes()).toEqual([{ music: 'bars' }, { opt: ['bars', 'sens', 60] }]);
});

it('the hits and the looks without music take turns, and the card opens on the hits', async () => {
  withHits();
  await show();
  await openCard();
  expect(screen.queryByRole('button', { name: 'Arcade chase' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Looks without music: Pixel rain' }));
  expect(screen.getByRole('button', { name: 'Arcade chase' })).toBeTruthy();
  expect(screen.getByRole('switch', { name: 'Key effects' })).toBeTruthy();
  expect(screen.queryByLabelText('Kick sensitivity')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'What it reacts to: Reacts to kick' }));
  expect(screen.getByLabelText('Kick sensitivity')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Looks without music: Pixel rain' }));
  fireEvent.keyDown(window, { key: 'Escape' });
  await openCard();
  expect(screen.getByLabelText('Kick sensitivity')).toBeTruthy();
});

it('a dragged slider sends the newest value, not every one, and never jumps back', async () => {
  await show();
  await openCard();
  holdSet = () => undefined;
  const slider = screen.getByLabelText('Light or dark');
  for (const v of [40, 30, 20, 10]) fireEvent.change(slider, { target: { value: String(v) } });
  await flush(CARD_POLL_MS * 3);
  expect((slider as HTMLInputElement).value).toBe('10');
  const done = holdSet as () => void;
  holdSet = null;
  done();
  await flush();
  expect(sent('wall2_keyboard_set').map((c) => (c.args?.change as KeyboardChange).tone)).toEqual([40, 10]);
  await flush(HOLD_MS + CARD_POLL_MS * 2);
  expect((slider as HTMLInputElement).value).toBe('10');
});

it('the card and the Music sync strip are never open together', async () => {
  await show();
  await openCard();
  act(() => useLightSync.getState().openStrip(true));
  expect(useKeyboard.getState().open).toBe(false);
  act(() => useKeyboard.getState().setOpen(true));
  expect(useLightSync.getState().stripOpen).toBe(false);
});

it('the row makes room for the Keyboard chip: the label goes first', () => {
  const names = [60, 80, 70, 60];
  expect(fitMoodRow(names, 195, 55, 132, SYNC_WIDTH).label).toBe(true);
  expect(fitMoodRow(names, 195, 55, 132, SYNC_WIDTH, SYNC_WIDTH)).toMatchObject({ label: false, cap: null, clip: false });
});

it('words and colors', () => {
  const s = (state: Partial<NonNullable<KeyboardStatus['state']>> | null): KeyboardStatus => ({ setUp: true, on: false, state: state && ({ paused: false, problem: '', ...state } as NonNullable<KeyboardStatus['state']>) });
  expect(trouble({ status: null, failure: null })).toBeNull();
  expect(trouble({ status: s({}), failure: null })).toBeNull();
  expect(trouble({ status: s(null), failure: null })).toContain('not running');
  expect(trouble({ status: s({ paused: true }), failure: null })).toContain('paused');
  expect(trouble({ status: s({ problem: 'Use the cable.' }), failure: null })).toBe('Use the cable.');
  expect(css([0, 0, 255])).toBe('hsl(0 0% 100%)');
  expect(css([0, 0, 0])).toBe('hsl(0 0% 0%)');
});
