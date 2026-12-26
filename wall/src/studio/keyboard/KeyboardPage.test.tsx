import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { GROUP_KEY, resetTools, useToolsStore } from '../../tools/store';
import { ToolsDrawer } from '../../tools/ToolsDrawer';
import { resetTip } from '../../ui/HoverTip';
import { KeyboardCard, KeyboardChip } from './KeyboardChip';
import { ownOptions, withChange, type KeyboardAbout, type KeyboardState } from './model';
import { CARD_POLL_MS, IDLE_POLL_MS, attachKeyboard, resetKeyboard, useKeyboard } from './store';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

let setUp: boolean;
let up: boolean;
let reads: number;
let sent: unknown[];
let program: Record<string, unknown>;
let about: Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  setUp = up = true;
  reads = 0;
  sent = [];
  program = {
    look: 'rain', palette: 'synthwave', music: 'rings', speed: 1, tone: 50, bright: 1, depth: 0.5, eggs_on: true, playing: false, paused: false, problem: '', frame: [[0, 255, 255]],
    eggs: { blast: true, code: true },
    options: { rain: { rest: '#19c5ff', trail: 4 }, rings: { kick: true, kick_sens: 50, width: 1.7 }, blast: { color: '#ff2d9e', strength: 1 } },
    hits: { rings: [['kick', 'Kick', true, 50]] },
  };
  about = {
    keys: [[0, 0, 1]],
    routines: [['rain', 'Pixel rain', 'Falls.'], ['a', 'My colors', 'Still.']],
    music: [['rings', 'Rings', 'Beat.']],
    palettes: [['synthwave', 'Synthwave', [[129, 215, 255], [182, 225, 255]]], ['lava', 'Lava', [[30, 235, 255], [4, 245, 230]]]],
    options: {
      rain: [['rest', 'Resting color', 'color', 5], ['trail', 'Trail length', 'range', 4, 0, 6, 0.5]],
      rings: [['kick', 'Kick', 'switch', true], ['kick_sens', 'Kick sensitivity', 'range', 50, 0, 100, 1], ['width', 'Ring width', 'range', 1.7, 0.8, 4, 0.1]],
    },
    eggs: [['blast', 'Delete blast', 'Bursts.', true], ['code', 'Secret code', 'Up, up, down, down.', true, 'plays once']],
    eggs_note: 'A note.',
  };
  mocks.set('wall2_keyboard_status', () => {
    reads += 1;
    return { setUp, on: false, state: setUp && up ? { ...program } : null };
  });
  mocks.set('wall2_keyboard_about', () => about);
  mocks.set('wall2_keyboard_set', (args) => void sent.push(args?.change));
  resetTools();
  resetKeyboard();
  resetTip();
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
});

const openPage = async (focus: 'keyboard' | null = 'keyboard') => {
  const view = render(<ToolsDrawer />);
  act(() => useToolsStore.getState().openDrawer(focus));
  await flush();
  await flush();
  return view;
};
const railTab = () => document.querySelector('.tools-tab[data-group="keyboard"]');
const tab = (name: string) => fireEvent.click(within(screen.getByRole('tablist', { name: 'Keyboard settings' })).getByRole('tab', { name }));

it('a wall with no light program has no Keyboard group, even when it was the last one open', async () => {
  setUp = false;
  localStorage.setItem(GROUP_KEY, 'keyboard');
  await openPage(null);
  expect(railTab()).toBeNull();
  expect(document.querySelector('.tools-tab.on')?.getAttribute('data-group')).toBe('accounts');
});

it('a wall whose status cannot be read has no Keyboard group either', async () => {
  mocks.set('wall2_keyboard_status', () => Promise.reject('failed'));
  await openPage(null);
  expect(railTab()).toBeNull();
});

it('the Look tab picks a look and its colors, and shows the settings of that look only', async () => {
  await openPage();
  expect(railTab()?.textContent).toContain('Pixel rain');
  fireEvent.click(screen.getByRole('button', { name: 'Lava' }));
  fireEvent.change(screen.getByLabelText('Resting color'), { target: { value: '#ff0000' } });
  fireEvent.change(screen.getByLabelText('Trail length'), { target: { value: '2.5' } });
  await flush();
  expect(sent).toEqual([{ palette: 'lava' }, { opt: ['rain', 'rest', '#ff0000'] }, { opt: ['rain', 'trail', 2.5] }]);
  expect((screen.getByLabelText('Trail length') as HTMLInputElement).value).toBe('2.5');
  fireEvent.click(screen.getByRole('button', { name: 'My colors' }));
  expect(screen.queryByLabelText('Trail length')).toBeNull();
});

it('the Music tab has the hits and the effect\'s own settings, each once', async () => {
  await openPage();
  tab('Music');
  expect(screen.getAllByLabelText('Kick sensitivity')).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Ring width'), { target: { value: '2' } });
  await flush();
  expect(sent).toEqual([{ opt: ['rings', 'width', 2] }]);
});

it('each key effect has its switch, color and strength; one without settings says what it does', async () => {
  await openPage();
  tab('Key effects');
  expect(screen.getByText('plays once')).toBeTruthy();
  expect(screen.getByText('A note.')).toBeTruthy();
  const blast = () => screen.getByRole('switch', { name: 'Delete blast' });
  fireEvent.click(blast());
  fireEvent.click(screen.getByRole('switch', { name: 'Secret code' }));
  expect(blast().getAttribute('aria-checked')).toBe('false');
  fireEvent.change(screen.getByLabelText('Delete blast color'), { target: { value: '#00ff00' } });
  fireEvent.change(screen.getByLabelText('Delete blast strength'), { target: { value: '0.5' } });
  await flush();
  expect(sent).toEqual([{ eggs: { blast: false } }, { eggs: { code: false } }, { opt: ['blast', 'color', '#00ff00'] }, { opt: ['blast', 'strength', 0.5] }]);
});

it('Whole board sets brightness and color depth, and Pause for Launcher lets go of the keyboard', async () => {
  await openPage();
  tab('Whole board');
  fireEvent.change(screen.getByLabelText('Brightness'), { target: { value: '0.4' } });
  fireEvent.change(screen.getByLabelText('Color depth'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Pause for Launcher' }));
  await flush();
  expect(sent).toEqual([{ bright: 0.4 }, { depth: 1 }, { paused: true }]);
  expect(screen.getByRole('button', { name: 'Turn lights back on' })).toBeTruthy();
  expect(railTab()?.textContent).toContain('Paused');
});

it('says when the light program is not running, with an amber line on the rail', async () => {
  up = false;
  await openPage();
  expect(screen.getByRole('alert').textContent).toContain('not running');
  expect(document.querySelector('[data-rail-status="keyboard"]')?.className).toContain('bad');
  expect(screen.queryByRole('tablist', { name: 'Keyboard settings' })).toBeNull();
});

it('a light program from before this page shows what it has', async () => {
  for (const k of ['bright', 'depth', 'eggs', 'options', 'hits']) delete program[k];
  for (const k of ['palettes', 'options', 'eggs', 'eggs_note']) delete about[k];
  await openPage();
  expect(screen.getByLabelText('Speed')).toBeTruthy();
  tab('Key effects');
  expect(screen.getByRole('switch', { name: 'All' })).toBeTruthy();
  tab('Whole board');
  expect(screen.queryByLabelText('Brightness')).toBeNull();
  expect(screen.getByLabelText('Light or dark')).toBeTruthy();
});

it('reads fast only while the page shows, and stops when the drawer closes', async () => {
  await openPage();
  let from = reads;
  await flush(CARD_POLL_MS * 10);
  expect(reads - from).toBeGreaterThanOrEqual(9);
  fireEvent.click(screen.getByRole('tab', { name: /^Display/ }));
  await flush();
  from = reads;
  await flush(IDLE_POLL_MS - 100);
  expect(reads - from).toBeLessThanOrEqual(1);
  act(() => useToolsStore.getState().close());
  from = reads;
  await flush(IDLE_POLL_MS * 3);
  expect(reads).toBe(from);
});

it('the chip and the drawer share one reader, and it lives until the last one is gone', async () => {
  const chip = attachKeyboard();
  const drawer = attachKeyboard();
  await flush();
  expect(reads).toBe(1);
  drawer();
  drawer();
  await flush(IDLE_POLL_MS + 10);
  expect(reads).toBe(2);
  chip();
  await flush(IDLE_POLL_MS * 2);
  expect(reads).toBe(2);
});

it('All settings on the Unwind card closes it and opens the page', async () => {
  render(
    <>
      <KeyboardChip />
      <KeyboardCard />
      <ToolsDrawer />
    </>,
  );
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Keyboard: looks and settings' }));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
  await flush();
  expect(useKeyboard.getState().open).toBe(false);
  expect(document.querySelector('.tools-tab.on')?.getAttribute('data-group')).toBe('keyboard');
});

it('a changed setting keeps the hits and the options the same', () => {
  const s = program as unknown as KeyboardState;
  const next = withChange(s, { opt: ['rings', 'kick_sens', 70] });
  expect(next.hits?.rings[0][3]).toBe(70);
  expect(next.options?.rings.kick_sens).toBe(70);
  expect(s.options?.rings.kick_sens).toBe(50);
  expect(ownOptions(about as unknown as KeyboardAbout, s, 'rings').map((o) => o[0])).toEqual(['width']);
});
