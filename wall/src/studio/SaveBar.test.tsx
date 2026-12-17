import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { HoverTipLayer, resetTip } from '../ui/HoverTip';
import { group, studioWith } from './homeKit';
import { resetHome, useHome } from './homeStore';
import { StudioDrawer } from './StudioDrawer';
import { BASE_AFTER_MS, IDLE_WAIT_MS, NOTE_MS, pollUserChange, resetKeyLights, useKeyLights } from './store';

vi.setConfig({ testTimeout: 20_000 });

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

type Json = Record<string, unknown>;
/** A fake home app that saves defaults: what it says now, and what the wall sent it. */
let home: { active: string | null; changed: boolean; panels: number; overhead: boolean; look: string; saved: boolean; canUndo: boolean; linked: boolean | null; offers: boolean; may: boolean; setAt: number | null };
let sent: { command: string; args?: Json }[];
let writeWord: string | null;
/** Holds the key lights' own writes until it resolves. */
let keyGate: Promise<void> | null;
let light: { on: boolean; brightness: number; kelvin: number };

const answer = (): Json => {
  const a = studioWith(home.active ?? 'none', {
    changed: home.changed,
    canNormal: home.active !== null,
    canWrite: home.may,
    writeBlock: home.may ? null : 'not-set-up',
    groups: [group('panels', 'Panels', true, home.panels), group('behindMonitor', 'Behind monitor', true, 80), group('overhead', 'Overhead', home.overhead, 90)],
    looks: ['glow', 'calm'].map((id) => ({ id, label: id === 'glow' ? 'Glow' : 'Calm', active: home.look === id })),
  });
  if (!home.offers) return a;
  const presets = (a.presets as Json[]).map((p) => (p.id === home.active ? { ...p, saved: home.saved, canUndo: home.canUndo, linked: home.linked, setAt: home.setAt, ...(home.saved ? { line: 'The whole saved line', short: 'The short saved line' } : {}) } : { ...p, saved: false, canUndo: false, linked: null }));
  return { ...a, presets, canSaveDefault: true };
};

beforeEach(() => {
  vi.useFakeTimers();
  resetKeyLights();
  resetHome();
  resetTip();
  home = { active: 'recording', changed: false, panels: 50, overhead: true, look: 'glow', saved: false, canUndo: false, linked: null, offers: true, may: true, setAt: null };
  sent = [];
  writeWord = null;
  keyGate = null;
  light = { on: true, brightness: 60, kelvin: 4400 };
  mocks.set('wall2_keylights_status', () => ({ left: { set: true }, right: { set: true } }));
  mocks.set('wall2_keylights_read', () => ({ left: { ...light }, right: { ...light } }));
  mocks.set('wall2_keylights_set', async (args) => {
    if (keyGate) await keyGate;
    if (typeof args?.on === 'boolean') light.on = args.on;
    if (typeof args?.brightness === 'number') light.brightness = args.brightness;
    if (typeof args?.kelvin === 'number') light.kelvin = args.kelvin;
    sent.push({ command: 'wall2_keylights_set', args });
    return { left: { ...light }, right: { ...light } };
  });
  mocks.set('wall2_studio', () => answer());
  const write = (command: string, f: (args: Json) => void) =>
    mocks.set(command, (args) => {
      sent.push({ command, args });
      if (writeWord) throw writeWord;
      f(args ?? {});
      return answer();
    });
  write('wall2_studio_group', (a) => {
    if (a.id === 'panels') home.panels = (a.level as number) ?? home.panels;
    if (a.id === 'overhead') home.overhead = a.on === true;
    home.changed = true;
  });
  write('wall2_studio_look', (a) => {
    home.look = String(a.id);
    home.changed = true;
  });
  write('wall2_studio_preset', (a) => {
    home.active = String(a.id);
    home.changed = false;
  });
  write('wall2_studio_default', (a) => {
    Object.assign(home, { saved: true, canUndo: true, linked: a.linked, changed: false });
  });
  write('wall2_studio_default_undo', () => {
    Object.assign(home, { saved: false, canUndo: false, linked: null, changed: true });
  });
  write('wall2_studio_restore', () => {
    home.changed = false;
    home.panels = 50;
    light = { on: true, brightness: 60, kelvin: 4400 };
  });
});
afterEach(() => {
  resetHome();
  vi.useRealTimers();
  mocks.clear();
});

const show = async () => {
  // The place under the sheet keeps the lights read.
  pollUserChange(1);
  render(
    <div className="stage">
      <button>opener</button>
    </div>,
  );
  const view = render(
    <>
      <StudioDrawer />
      <HoverTipLayer />
    </>,
  );
  await act(async () => {
    await useKeyLights.getState().refresh();
  });
  await flush();
  return view;
};
const bar = () => document.querySelector('.st-sv');
const readHome = async () => {
  await act(async () => {
    await useHome.getState().readStudio();
  });
};
const button = (name: string) => screen.getByRole('button', { name });
const press = async (name: string) => {
  fireEvent.click(button(name));
  await flush();
};
const tile = () => document.querySelector('.st-drawer .st-pt.on')?.textContent ?? '';
const status = () => document.querySelector('.st-drawer .u-sr-only')?.textContent;
const moveKeys = async (patch: { on?: boolean; brightness?: number; kelvin?: number }) => {
  await act(async () => {
    await useKeyLights.getState().set('both', patch);
  });
};
const setPanels = async (level: number) => {
  await act(async () => {
    await useHome.getState().setGroup('panels', true, level);
  });
};

// Section: when the bar shows

it('nothing changed: the foot line, no bar', async () => {
  await show();
  expect(bar()).toBeNull();
  expect(screen.getByText('Esc or a click outside closes it')).toBeTruthy();
  expect(tile()).toMatch(/^Recording/);
  expect(tile()).not.toContain('changed');
});

it('a key light moved straight from the wall counts, though the home app does not know', async () => {
  await show();
  await moveKeys({ brightness: 24 });
  expect(home.changed).toBe(false);
  expect(bar()?.textContent).toContain('Changed since it was set');
  expect(document.querySelector('.st-sv-l')?.textContent).toBe('Key lights');
  expect(tile()).toContain('Recording, changed');
  expect(screen.queryByText('Esc or a click outside closes it')).toBeNull();
  expect(button('Save as Recording default')).toBeTruthy();
});

it('Put back shows only once a default is saved', async () => {
  home.changed = true;
  await show();
  expect(screen.queryByRole('button', { name: 'Put back' })).toBeNull();
  await press('Save as Recording default');
  await setPanels(80);
  expect(button('Put back')).toBeTruthy();
  await press('Put back');
  expect(sent[sent.length - 1].command).toBe('wall2_studio_restore');
});

it('names what changed, in the order of the sheet', async () => {
  await show();
  await setPanels(70);
  await act(async () => {
    await useHome.getState().applyLook('calm');
    await useHome.getState().setGroup('overhead', false);
  });
  await moveKeys({ brightness: 24, kelvin: 5600 });
  fireEvent.click(screen.getByText('Linked'));
  await flush();
  expect(document.querySelector('.st-sv-l')?.textContent).toBe('Key lights, warmth, link, panels, effect, overhead');
  expect(status()).toBe('Changed since it was set: Key lights, warmth, link, panels, effect, overhead');
  // The link put back by hand is no change any more.
  fireEvent.click(screen.getByText('Split'));
  await flush();
  expect(document.querySelector('.st-sv-l')?.textContent).not.toContain('link');
});

it('changed before the wall looked: it says so without a guess', async () => {
  home.changed = true;
  await show();
  expect(document.querySelector('.st-sv-l')?.textContent).toBe('Some lights moved');
});

it('a move the light did not take is no change', async () => {
  await show();
  mocks.set('wall2_keylights_set', () => ({ left: 'failed', right: 'failed' }));
  await moveKeys({ brightness: 24 });
  expect(bar()).toBeNull();
});

it.each([
  ['an older home app', { offers: false }],
  ['a PC that may not write', { may: false }],
  ['no preset on', { active: null }],
])('no bar with %s', async (_, over) => {
  Object.assign(home, over, { changed: true });
  await show();
  await moveKeys({ brightness: 24 });
  expect(bar()).toBeNull();
  expect(screen.getByText('Esc or a click outside closes it')).toBeTruthy();
});

it('On air has its own words', async () => {
  home.active = 'onAir';
  home.changed = true;
  await show();
  expect(tile()).toContain('On air, changed');
  expect(button('Save as On air default')).toBeTruthy();
});

// Section: saving

it('a save sends the link setting only, says so, and the tile shows the saved default', async () => {
  await show();
  await setPanels(70);
  fireEvent.click(screen.getByText('Linked'));
  await flush();
  button('Save as Recording default').focus();
  await press('Save as Recording default');
  expect(sent[sent.length - 1]).toEqual({ command: 'wall2_studio_default', args: { id: 'recording', linked: false } });
  expect(bar()?.textContent).toContain('Saved as your Recording default');
  expect(bar()?.textContent).toContain('Every Recording now starts like this');
  expect(status()).toContain('Saved as your Recording default');
  expect(tile()).toContain('The short saved line');
  expect(tile()).not.toContain('changed');
  expect(useKeyLights.getState().linked).toBe(false);
  // The Save button went away: the focus stays at the bar, not lost and not on Undo.
  expect(document.activeElement).toBe(bar());
});

it('a save waits for a key light move that is still on its way', async () => {
  await show();
  await setPanels(70);
  let open!: () => void;
  keyGate = new Promise((r) => (open = r));
  void useKeyLights.getState().set('both', { brightness: 24 });
  await press('Save as Recording default');
  expect(sent.some((c) => c.command === 'wall2_studio_default')).toBe(false);
  // A second click while it waits sends nothing more.
  await press('Save as Recording default');
  open();
  await flush();
  expect(sent.map((c) => c.command).slice(-2)).toEqual(['wall2_keylights_set', 'wall2_studio_default']);
  expect(bar()?.textContent).toContain('Saved as your Recording default');
});

it('a key light move that starts while the save waits behind a room write lands before the lights are read', async () => {
  await show();
  await setPanels(70);
  let openRoom!: () => void;
  const room = new Promise<void>((r) => (openRoom = r));
  mocks.set('wall2_studio_group', async () => {
    await room;
    return answer();
  });
  void useHome.getState().setGroup('overhead', true, 70);
  await press('Save as Recording default');
  let openKeys!: () => void;
  keyGate = new Promise((r) => (openKeys = r));
  void useKeyLights.getState().set('both', { brightness: 24 });
  openRoom();
  await flush();
  expect(sent.some((c) => c.command === 'wall2_studio_default')).toBe(false);
  openKeys();
  await flush();
  expect(sent.map((c) => c.command).slice(-2)).toEqual(['wall2_keylights_set', 'wall2_studio_default']);
  expect(bar()?.textContent).toContain('Saved as your Recording default');
});

it('a key light move made while the home app saves goes out after it, and counts as a change', async () => {
  await show();
  await setPanels(70);
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  mocks.set('wall2_studio_default', async (args) => {
    await gate;
    sent.push({ command: 'wall2_studio_default', args });
    Object.assign(home, { saved: true, canUndo: true, linked: true, changed: false });
    return answer();
  });
  await press('Save as Recording default');
  void useKeyLights.getState().set('both', { brightness: 24 });
  await flush();
  expect(sent.some((c) => c.command === 'wall2_keylights_set')).toBe(false);
  open();
  await flush();
  expect(sent.map((c) => c.command).slice(-2)).toEqual(['wall2_studio_default', 'wall2_keylights_set']);
  expect(bar()?.textContent).toContain('Changed since it was set');
  expect(bar()?.textContent).toContain('Key lights');
});

it('a key light write that never settles ends the wait, and the bar says so', async () => {
  await show();
  await setPanels(70);
  keyGate = new Promise(() => {});
  void useKeyLights.getState().set('both', { brightness: 24 });
  await press('Save as Recording default');
  await flush(IDLE_WAIT_MS);
  expect(bar()?.textContent).toContain('A light did not answer');
  expect(button('Save as Recording default').getAttribute('aria-disabled')).toBeNull();
  expect(sent.some((c) => c.command === 'wall2_studio_default')).toBe(false);
});

it('the saved line goes when something changes, and does not come back with a new sheet', async () => {
  await show();
  await setPanels(70);
  await press('Save as Recording default');
  await setPanels(80);
  expect(bar()?.textContent).toContain('Changed since it was set');
  expect(document.querySelector('.st-sv-l')?.textContent).toBe('Panels');
  await press('Save as Recording default');
  document.body.innerHTML = '';
  await show();
  expect(bar()).toBeNull();
});

it('Undo: the lights stay, so what changed shows again', async () => {
  await show();
  await setPanels(70);
  await moveKeys({ brightness: 24 });
  await press('Save as Recording default');
  const before = sent.filter((c) => c.command === 'wall2_keylights_set').length;
  await press('Undo');
  expect(sent[sent.length - 1]).toEqual({ command: 'wall2_studio_default_undo', args: { id: 'recording' } });
  expect(document.querySelector('.st-sv-l')?.textContent).toBe('Key lights, panels');
  expect(sent.filter((c) => c.command === 'wall2_keylights_set').length).toBe(before);
});

it('Put back: the lights are read again, nothing is changed any more, and the focus goes to the close button', async () => {
  home.saved = true;
  await show();
  await moveKeys({ brightness: 24 });
  button('Put back').focus();
  await press('Put back');
  expect(sent[sent.length - 1]).toEqual({ command: 'wall2_studio_restore', args: { id: 'recording' } });
  expect(bar()).toBeNull();
  expect(useKeyLights.getState().left).toMatchObject({ brightness: 60 });
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Close Studio lights');
});

it.each([
  ['not-answering', 'A light did not answer'],
  ['room-dark', 'Both room lights off'],
  ['not-on', 'It is no longer on'],
  ['studio-changed', 'A light just changed'],
  ['studio-not-set-up', 'Studio not set up'],
  ['failed', 'Home app error'],
  ['unreachable', 'No answer in time'],
])('a refused save (%s) says so for 5 seconds and keeps the buttons', async (word, short) => {
  await show();
  await setPanels(70);
  writeWord = word;
  button('Save as Recording default').focus();
  await press('Save as Recording default');
  expect(bar()?.textContent).toContain('Not saved');
  expect(bar()?.textContent).toContain(short);
  expect(document.activeElement).toBe(button('Save as Recording default'));
  await flush(NOTE_MS);
  expect(document.querySelector('.st-sv-t')?.textContent).toBe('Changed since it was set');
  // The next try is not held back by the last one.
  writeWord = null;
  await press('Save as Recording default');
  expect(bar()?.textContent).toContain('Saved as your Recording default');
});

// Section: the saved link setting

it.each([true, false])('applying a preset whose default was saved with linked %s sets the link to it', async (linked) => {
  Object.assign(home, { active: null });
  await show();
  useKeyLights.setState({ linked: !linked });
  Object.assign(home, { saved: true, linked });
  await act(async () => {
    await useHome.getState().applyPreset('recording');
  });
  expect(useKeyLights.getState().linked).toBe(linked);
  expect(bar()).toBeNull();
});

it('a preset with nothing saved leaves the link alone', async () => {
  home.active = null;
  await show();
  useKeyLights.setState({ linked: false });
  await act(async () => {
    await useHome.getState().applyPreset('recording');
  });
  expect(useKeyLights.getState().linked).toBe(false);
});

it('Put back sets the link to the saved one', async () => {
  Object.assign(home, { saved: true, linked: false });
  await show();
  expect(useKeyLights.getState().linked).toBe(false);
  fireEvent.click(screen.getByText('Split'));
  await flush();
  expect(document.querySelector('.st-sv-l')?.textContent).toBe('Link');
  await press('Put back');
  expect(useKeyLights.getState().linked).toBe(false);
  expect(bar()).toBeNull();
});

it('the dimmer starting the same preset again clears what was moved and sets the saved link', async () => {
  Object.assign(home, { saved: true, linked: true, setAt: 1_800_000_000_000 });
  await show();
  await moveKeys({ brightness: 24 });
  fireEvent.click(screen.getByText('Linked'));
  await readHome();
  expect(bar()?.textContent).toContain('Key lights, link');
  home.setAt = 1_800_000_060_000;
  await readHome();
  expect(bar()).toBeNull();
  expect(useKeyLights.getState().linked).toBe(true);
});

it('a save after the dimmer started it again is not taken back by the next read', async () => {
  Object.assign(home, { setAt: 1_800_000_000_000 });
  await show();
  await setPanels(70);
  home.setAt = 1_800_000_060_000;
  await press('Save as Recording default');
  await press('Undo');
  await moveKeys({ brightness: 24 });
  await readHome();
  expect(bar()?.textContent).toContain('Key lights');
});

it('a read that started before the newest change leaves that change alone, and clears the older one', async () => {
  Object.assign(home, { saved: true, linked: true, setAt: 1_800_000_000_000 });
  await show();
  await moveKeys({ brightness: 24 });
  home.setAt = 1_800_000_060_000;
  const late = answer();
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  mocks.set('wall2_studio', async () => {
    await gate;
    return late;
  });
  const read = useHome.getState().readStudio();
  fireEvent.click(screen.getByText('Linked'));
  await moveKeys({ kelvin: 5600 });
  open();
  await act(async () => read);
  expect(useKeyLights.getState().linked).toBe(false);
  expect(useKeyLights.getState().moved).toEqual({ keys: false, warmth: true });
  expect(bar()?.textContent).toContain('Warmth, link');
});

it('a move made while Undo is on its way counts beside the ones from before the save', async () => {
  await show();
  await moveKeys({ brightness: 24 });
  await press('Save as Recording default');
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  mocks.set('wall2_studio_default_undo', async () => {
    await gate;
    Object.assign(home, { saved: false, canUndo: false, linked: null, changed: true });
    return answer();
  });
  await press('Undo');
  void useKeyLights.getState().set('both', { kelvin: 5600 });
  open();
  await flush();
  expect(bar()?.textContent).toContain('Key lights, warmth');
});

it('a key light moved back by hand to how it was set, or saved, is no change', async () => {
  await show();
  await flush(BASE_AFTER_MS);
  await moveKeys({ brightness: 24, kelvin: 5600 });
  expect(bar()?.textContent).toContain('Key lights, warmth');
  await moveKeys({ kelvin: 4400 });
  expect(bar()?.textContent).not.toContain('warmth');
  await moveKeys({ brightness: 60 });
  expect(bar()).toBeNull();
  await moveKeys({ brightness: 24 });
  await press('Save as Recording default');
  await flush(BASE_AFTER_MS);
  await moveKeys({ brightness: 30 });
  expect(bar()?.textContent).toContain('Key lights');
  await moveKeys({ brightness: 24 });
  expect(bar()).toBeNull();
});

it.each([
  ['unknown', 'No longer listed'],
  ['absent', 'Not offered there'],
  ['refused', 'Not offered now'],
  ['busy', 'Home app is busy'],
])('a save refused with %s is said once, by the bar: %s', async (word, short) => {
  await show();
  await setPanels(70);
  writeWord = word;
  await press('Save as Recording default');
  expect(document.querySelector('.st-sv-l')?.textContent).toBe(short);
  expect(status()).toContain('Not saved. ');
  expect(useHome.getState().note).toBeNull();
});

it.each([
  ['right after the preset was set', 0],
  ['once the lights have settled', BASE_AFTER_MS],
])('a first read that still shows the lights from before the preset is not how it was set: the old level back, %s, is a change', async (_, wait) => {
  home.active = 'onAir';
  await show();
  await flush(BASE_AFTER_MS);
  // The preset takes the lights to 24%, but the read that follows it still says 60%.
  const { studio } = useHome.getState();
  Object.assign(home, { saved: true, linked: true });
  await act(async () => {
    await useHome.getState().applyPreset(studio!.presets.find((p) => p.id !== 'onAir')!.id);
  });
  await flush();
  expect(useKeyLights.getState().left).toMatchObject({ brightness: 60 });
  light.brightness = 24;
  await flush(wait);
  await moveKeys({ brightness: 60 });
  expect(bar()?.textContent).toContain('Key lights');
  expect(button('Save as Recording default')).toBeTruthy();
});

it.each([
  ['Save as Recording default', 'Not saved. A light did not answer the home app. Nothing was saved. Try again in a moment.'],
  ['Put back', 'Not put back. A light did not answer the home app. Not every light was put back. Try again in a moment.'],
  ['Undo', 'Not undone. A light did not answer the home app. The save was not undone. Try again in a moment.'],
])('%s with a light that does not answer says what did not happen', async (name, words) => {
  Object.assign(home, { saved: true, linked: true });
  await show();
  await setPanels(70);
  if (name === 'Undo') await press('Save as Recording default');
  writeWord = 'not-answering';
  await press(name);
  expect(status()).toBe(words);
});
