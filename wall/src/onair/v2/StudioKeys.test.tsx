import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LIBRARY_DATA } from '../../bridge/devMocks/libraryData';
import { mocks } from '../../bridge/tauri';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetLibIndex } from '../../work/keyLibrary';
import { useYtLive } from '../ytliveStore';
import { StudioKeys } from './StudioKeys';
import { StudioStatus } from './StudioStatus';
import { refusalText, STUDIO_CONFIRM_MS, STUDIO_FULL_MAX, studioAnswerText } from './studioModel';
import onair2Raw from '../../styles/onair2.css?raw';
import { withSteps } from '../../styles/sheetText';
import workRaw from '../../styles/work.css?raw';
import { DEFAULT_SLOTS, LABEL_MAX_PX, SLOT_COUNT, labelMaxPx, PICKER_ORDER, SLOT_INFO, SLOTS_KEY, loadSlots, measureLabel, parseSlots, saveSlots, toggleLabel, wrapLabel } from './studioSlots';
import { useStudio } from './studioStore';

/** The stylesheets as text, with line endings the same on every checkout. */
const onair2Css = withSteps(onair2Raw).replace(/\r\n/g, '\n');
const workCss = withSteps(workRaw).replace(/\r\n/g, '\n');
const NOW = 1_700_000_000_000;
let sends: { key: string; confirm: boolean }[];
let state: string;
let studio = true;
let refuse: string | null;

const both = () => (
  <>
    <StudioKeys now={NOW} />
    <StudioStatus now={NOW} />
  </>
);
const open = async () => {
  render(both());
  await act(async () => {
    await useStudio.getState().read();
  });
};

/** The default slots with these actions put into the first slots. */
const withSlots = (first: string[]) => DEFAULT_SLOTS.map((d, i) => (first[i] ? { a: first[i] } : d));
const tiles = () => [...document.querySelectorAll<HTMLElement>('.oa2-skgrid .key-tile')];
const rightClick = (el: Element) => fireEvent.contextMenu(el);

beforeEach(() => {
  localStorage.clear();
  sends = [];
  state = 'picked';
  studio = true;
  refuse = null;
  useStudio.getState().reset();
  useYtLive.getState().reset();
  resetLibIndex();
  mocks.set('wall2_keys_library', () => LIBRARY_DATA);
  mocks.set('wall2_studio_pick_start', () => ({ state: 'waiting' }));
  mocks.set('wall2_studio_pick_status', () => ({ state, browser: state === 'none' || state === 'several' ? null : 'firefox', studio: studio }));
  mocks.set('wall2_studio_key', (args) => {
    sends.push({ key: String(args?.key), confirm: args?.confirm === true });
    if (refuse) throw refuse;
    return { sent: args?.key, at: NOW - 120_000 };
  });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  resetTip();
  mocks.clear();
});

it('never shows a keys file button: Find window with no window, a quiet Find window once picked, no tile dim', async () => {
  state = 'none';
  await open();
  const tiles = [...document.querySelectorAll('.oa2-skgrid .key-tile')];
  expect(tiles.map((t) => t.getAttribute('aria-label'))).toEqual(['Full speaker, Full Screen Speaker', 'Presenter View', '2 Person Presenter View', 'Screenshare', 'Mute mic', 'Camera off', 'Mark a moment', 'Go live']);
  expect(tiles.some((t) => t.classList.contains('off') || t.hasAttribute('aria-disabled'))).toBe(false);
  const head = document.querySelector('.oa2-studiokeys .oa2-hd') as HTMLElement;
  const needle = ['Open', 'keys', 'file'].join(' ');
  expect(head.querySelectorAll('button').length).toBe(1);
  expect(head.textContent).toContain('Find window');
  expect(head.textContent).not.toContain(needle);
  state = 'picked';
  await act(async () => {
    await useStudio.getState().read();
  });
  expect(head.textContent).not.toContain(needle);
  expect(head.querySelectorAll('button').length).toBe(1);
  expect(head.querySelector('button')?.classList.contains('cy')).toBe(false);
  expect(sends.length).toBe(0);
});

it('Go live needs a second click within 3 seconds and sends confirm only then', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();
  const go = () => screen.getByRole('button', { name: /^Go live/ });
  fireEvent.click(go(), { detail: 1 });
  expect(sends.length).toBe(0);
  expect(screen.getByRole('button', { name: 'Go live? Click again' })).toBeTruthy();
  // Too late: the arm runs out and the next click only arms again.
  act(() => void vi.advanceTimersByTime(STUDIO_CONFIRM_MS + 50));
  expect(screen.queryByRole('button', { name: 'Go live? Click again' })).toBeNull();
  fireEvent.click(go(), { detail: 1 });
  expect(sends.length).toBe(0);
  fireEvent.click(go(), { detail: 1 });
  await waitFor(() => expect(sends).toEqual([{ key: 'golive', confirm: true }]));
});

it('the half of a double click never confirms', async () => {
  await open();
  const go = screen.getByRole('button', { name: /^Go live/ });
  fireEvent.click(go, { detail: 1 });
  fireEvent.click(go, { detail: 2 });
  expect(sends.length).toBe(0);
});

it('Two up sends at once, without confirm, and the Sent line says what the wall sent', async () => {
  localStorage.setItem(SLOTS_KEY, JSON.stringify(withSlots(['two'])));
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Two up' }), { detail: 1 });
  await waitFor(() => expect(sends).toEqual([{ key: 'two', confirm: false }]));
  await waitFor(() => expect(screen.getAllByText(/Sent: Two up, 2 min ago/).length).toBe(1));
  expect(screen.getByText('Last key sent: Two up, 2 min ago')).toBeTruthy();
  expect(screen.getByText('The wall cannot see which layout is live. It shows what it sent.')).toBeTruthy();
  expect(document.querySelector('.oa2-skgrid [aria-pressed="true"]')).toBeNull();
});

it('says each refusal in words and leaves the Sent line alone', async () => {
  localStorage.setItem(SLOTS_KEY, JSON.stringify(withSlots(['share'])));
  await open();
  const cases: [string, RegExp][] = [
    ['no studio window', /Open StreamYard, or press Find window/],
    ['not streamyard', /Switch that window to the StreamYard tab/],
    ['gone', /The studio window is gone; press Find window/],
    ['not forward', /would not come forward/],
    ['busy', /still sending/],
    ['not set up', /Set a hotkey in StreamYard Settings, Hotkeys/],
  ];
  for (const [word, text] of cases) {
    refuse = word;
    fireEvent.click(screen.getByRole('button', { name: 'Share' }), { detail: 1 });
    await waitFor(() => expect(screen.getAllByText(text).length).toBeGreaterThan(0));
    await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
  }
  expect(useStudio.getState().sent).toBeNull();
  // The right-hand text steps aside while a refusal shows; it is drawn again once the brief clears.
  expect(document.querySelector('.oa2-studiokeys .oa2-hd-r')).toBeNull();
  for (const w of ['no studio window', 'not streamyard', 'not set up', 'gone', 'not forward', 'busy', 'needs confirm', 'other']) {
    expect(refusalText(w).length).toBeLessThanOrEqual(STUDIO_FULL_MAX);
  }
});

it('the status block warns in amber when the window is minimized', async () => {
  state = 'minimized';
  await open();
  const line = screen.getByText('Studio window: minimized (StreamYard in Firefox)');
  expect(line.getAttribute('data-warn')).toBe('true');
});

it('shows eight keys in two rows of four, defaults in order, short scene labels with full names in the key hover', async () => {
  await open();
  const t = tiles();
  expect(t.length).toBe(8);
  expect(t.map((k) => k.getAttribute('data-key'))).toEqual(['scene1', 'scene2', 'scene3', 'scene4', 'mute', 'camera', 'mark', 'golive']);
  expect(t.map((k) => k.querySelector('.deck-lbl')?.textContent)).toEqual(['Full speaker', 'Presenter', '2 Person', 'Screenshare', 'Mute mic', 'Camera off', 'Mark a moment', 'Go live']);
  expect(t[0].getAttribute('aria-label')).toBe('Full speaker, Full Screen Speaker');
  const grid = document.querySelector('.oa2-skgrid') as HTMLElement;
  expect(grid.querySelectorAll('.key-tile').length).toBe(8);
  expect(ruleOf(onair2Css, '.oa2-skgrid')).toContain('repeat(4, minmax(0, 1fr))');
});

it('right-click opens the picker with the StreamYard group then the Wall group, and a pick survives a reload', async () => {
  await open();
  rightClick(tiles()[7]);
  const dlg = screen.getByRole('dialog');
  const heads = [...dlg.querySelectorAll('.pk-gh')].map((h) => h.textContent);
  expect(heads).toEqual(['StreamYard', 'Wall']);
  const rows = [...dlg.querySelectorAll('.pk-row')].map((r) => r.getAttribute('aria-label'));
  expect(rows).toEqual(['Full Screen Speaker', 'Presenter View', '2 Person Presenter View', 'Screenshare', 'Mute mic', 'Camera off', 'Share', 'Go live', 'Solo', 'Two up', 'Mark a moment', 'Snip', 'Hide screen']);
  expect(dlg.querySelector('input[aria-label="Label"]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Snip' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(tiles()[7].getAttribute('data-key')).toBe('snip');
  expect(JSON.parse(localStorage.getItem(SLOTS_KEY) ?? '')[7]).toEqual({ a: 'snip' });
  cleanup();
  await open();
  expect(tiles()[7].getAttribute('data-key')).toBe('snip');
});

it('a scene key has a Label field that renames the key and keeps the full name in its aria name', async () => {
  await open();
  rightClick(tiles()[1]);
  const field = screen.getByLabelText('Label') as HTMLInputElement;
  fireEvent.change(field, { target: { value: 'Host' } });
  expect(tiles()[1].querySelector('.deck-lbl')?.textContent).toBe('Host');
  expect(tiles()[1].getAttribute('aria-label')).toBe('Host, Presenter View');
  expect(JSON.parse(localStorage.getItem(SLOTS_KEY) ?? '')[1]).toEqual({ a: 'scene2', l: 'Host' });
});

it('a bad stored value falls back to the defaults', async () => {
  for (const bad of ['not json', '[]', JSON.stringify(Array(8).fill({ a: 'nope' })), JSON.stringify([...DEFAULT_SLOTS.slice(0, 7), 5])]) {
    localStorage.setItem(SLOTS_KEY, bad);
    render(both());
    expect(tiles().map((k) => k.getAttribute('data-key'))).toEqual(DEFAULT_SLOTS.map((d) => d.a));
    cleanup();
  }
});

it('scene, mute and camera keys send the right action, the scene by its full name, and never the hotkey path', async () => {
  const calls: { action: string; name: unknown }[] = [];
  mocks.set('wall2_stagepop_studio', (args) => {
    calls.push({ action: String(args?.action), name: args?.name });
    return { ok: true, reason: 'ok' };
  });
  localStorage.setItem(SLOTS_KEY, JSON.stringify(DEFAULT_SLOTS.map((d) => (d.a === 'scene2' ? { a: 'scene2', l: 'Panel' } : d))));
  await open();
  const order = [0, 1, 4, 5];
  for (const i of order) {
    fireEvent.click(tiles()[i], { detail: 1 });
    await waitFor(() => expect(calls.length).toBe(order.indexOf(i) + 1));
    await act(async () => void (await new Promise((r) => setTimeout(r, 100))));
  }
  expect(calls).toEqual([
    { action: 'scene', name: 'Full Screen Speaker' },
    { action: 'scene', name: 'Presenter View' },
    { action: 'mute', name: null },
    { action: 'camera', name: null },
  ]);
  expect(sends.length).toBe(0);
});

it('the answer shows on the key as a short reason that clears, and a miss does not glow', async () => {
  mocks.set('wall2_stagepop_studio', () => ({ ok: false, reason: 'not found' }));
  await open();
  fireEvent.click(tiles()[1], { detail: 1 });
  await waitFor(() => expect(tiles()[1].getAttribute('data-note')).toBe('miss'));
  expect(tiles()[1].querySelector('.oa2-sklbl')!.textContent).toBe('Not found');
  expect(tiles()[1].getAttribute('data-last')).toBeNull();
  expect(screen.getAllByText('StreamYard has no scene by that name').length).toBeGreaterThan(0);
  await waitFor(() => expect(tiles()[1].getAttribute('data-note')).toBeNull(), { timeout: 4000 });
  expect(tiles()[1].querySelector('.oa2-sklbl')!.textContent).toBe('Presenter');
});

it('a good answer glows the key, and every reason has a short text that fits a key', async () => {
  mocks.set('wall2_stagepop_studio', () => ({ ok: true, reason: 'ok' }));
  await open();
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(tiles()[4].getAttribute('data-last')).toBe('true'));
  for (const r of ['ok', 'not found', 'studio not open', 'not connected', 'no answer', 'refused', 'failed'] as const) {
    const t = studioAnswerText({ ok: r === 'ok', reason: r });
    expect(measureLabel(t.short)).toBeLessThanOrEqual(LABEL_MAX_PX);
    expect(t.full.length).toBeGreaterThan(0);
  }
});

it('a miss says which step failed, in words that fit the key and the heading, and the heading drops the right text', async () => {
  mocks.set('wall2_stagepop_studio', () => ({ ok: false, reason: 'not found', why: 'no leaf match', n: 4 }));
  await open();
  fireEvent.click(tiles()[3], { detail: 1 });
  await waitFor(() => expect(tiles()[3].querySelector('.oa2-sklbl')!.textContent).toBe('No match'));
  const brief = document.querySelector('.oa2-studiokeys .oa2-brief')!;
  expect(brief.textContent).toBe('None of the 4 scenes has that exact name');
  expect(document.querySelector('.oa2-studiokeys .oa2-hd-r')).toBeNull();
  const whys = ['tabs', 'no scenes', 'several', 'not usable', 'too many leaves', 'no card', 'no leaf match', 'no button', 'unreadable', undefined] as const;
  for (const action of ['scene', 'mute', 'camera'] as const) {
    for (const why of whys) {
      for (const n of [undefined, 0, 2, 99]) {
        const t = studioAnswerText({ ok: false, reason: 'not found', why, n }, action);
        expect(measureLabel(t.short)).toBeLessThanOrEqual(LABEL_MAX_PX);
        expect(t.full.length).toBeLessThanOrEqual(STUDIO_FULL_MAX);
      }
    }
  }
  expect(studioAnswerText({ ok: false, reason: 'not found', why: 'tabs', n: 2 }, 'scene').full).toBe('2 StreamYard studio tabs open; close one');
  expect(studioAnswerText({ ok: false, reason: 'not found', why: 'several', n: 2 }, 'scene').full).toBe('2 StreamYard scenes have that name');
  expect(studioAnswerText({ ok: false, reason: 'not found', why: 'no scenes' }, 'scene').full).toBe('Open the Scenes panel in StreamYard');
  expect(studioAnswerText({ ok: false, reason: 'failed', why: 'error' }, 'mute').short).toBe('Page error');
  // Every other heading line fits too: each reason alone, and a sent scene with its full name.
  for (const r of ['ok', 'already', 'busy', 'not found', 'studio not open', 'not connected', 'no answer', 'refused', 'failed'] as const) {
    expect(studioAnswerText({ ok: r === 'ok' || r === 'already', reason: r }, 'scene').full.length).toBeLessThanOrEqual(STUDIO_FULL_MAX);
  }
  for (const a of ['scene2', 'scene3', 'scene4', 'mute', 'camera'] as const) {
    expect(`${SLOT_INFO[a].full}: ${studioAnswerText({ ok: true, reason: 'ok' }).full}`.length).toBeLessThanOrEqual(STUDIO_FULL_MAX);
  }
});

it('already muted and busy show short texts that fit a key', async () => {
  mocks.set('wall2_stagepop_studio', () => ({ ok: true, reason: 'already' }));
  await open();
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Already muted'));
  expect(tiles()[4].getAttribute('data-note')).toBe('ok');
  expect(studioAnswerText({ ok: true, reason: 'already' }, 'camera').short).toBe('Already off');
  for (const t of [studioAnswerText({ ok: true, reason: 'already' }, 'mute'), studioAnswerText({ ok: true, reason: 'already' }, 'camera'), studioAnswerText({ ok: false, reason: 'busy' })]) {
    expect(measureLabel(t.short)).toBeLessThanOrEqual(LABEL_MAX_PX);
  }
});

const face = (i: number) => tiles()[i].getAttribute('aria-label');

it('the mic key turns into Unmute mic when the add-on says the mic is off, and back when it says on', async () => {
  let reply: { ok: boolean; reason: string; state?: string } = { ok: true, reason: 'ok', state: 'off' };
  mocks.set('wall2_stagepop_studio', () => reply);
  await open();
  expect(face(4)).toBe('Mute mic');
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(face(4)).toBe('Unmute mic'));
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Mic muted'));
  expect(document.querySelector('.oa2-studiokeys .oa2-brief')!.textContent).toContain('The mic is muted');
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Unmute mic'), { timeout: 4000 });
  reply = { ok: true, reason: 'ok', state: 'on' };
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(face(4)).toBe('Mute mic'));
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Mic live'));
  expect(document.querySelector('.oa2-studiokeys .oa2-brief')!.textContent).toContain('The mic is live');
});

it('an answer with no state leaves the key face alone, and an old already answer means off', async () => {
  let reply: { ok: boolean; reason: string } = { ok: true, reason: 'ok' };
  mocks.set('wall2_stagepop_studio', () => reply);
  await open();
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Sent'));
  expect(face(4)).toBe('Mute mic');
  reply = { ok: true, reason: 'already' };
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Mute mic'), { timeout: 4000 });
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Already muted'));
  expect(face(4)).toBe('Unmute mic');
  // A later answer without a state keeps it.
  reply = { ok: true, reason: 'ok' };
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Unmute mic'), { timeout: 4000 });
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Sent'));
  expect(face(4)).toBe('Unmute mic');
});

it('the camera key turns into Camera on when the camera is off, and a not found miss keeps that face', async () => {
  let reply: { ok: boolean; reason: string; state?: string } = { ok: true, reason: 'ok', state: 'off' };
  mocks.set('wall2_stagepop_studio', () => reply);
  await open();
  expect(face(5)).toBe('Camera off');
  fireEvent.click(tiles()[5], { detail: 1 });
  await waitFor(() => expect(face(5)).toBe('Camera on'));
  await waitFor(() => expect(tiles()[5].querySelector('.oa2-sklbl')!.textContent).toBe('Camera off'));
  expect(document.querySelector('.oa2-studiokeys .oa2-brief')!.textContent).toContain('The camera is off');
  await waitFor(() => expect(tiles()[5].querySelector('.oa2-sklbl')!.textContent).toBe('Camera on'), { timeout: 4000 });
  reply = { ok: false, reason: 'not found', state: 'on' };
  fireEvent.click(tiles()[5], { detail: 1 });
  await waitFor(() => expect(tiles()[5].querySelector('.oa2-sklbl')!.textContent).toBe('Not found'));
  expect(face(5)).toBe('Camera on');
});

it('the mic and camera state survives an unmount and a remount', async () => {
  mocks.set('wall2_stagepop_studio', () => ({ ok: true, reason: 'ok', state: 'off' }));
  await open();
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(face(4)).toBe('Unmute mic'));
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Unmute mic'), { timeout: 4000 });
  fireEvent.click(tiles()[5], { detail: 1 });
  await waitFor(() => expect(face(5)).toBe('Camera on'));
  cleanup();
  await open();
  expect(face(4)).toBe('Unmute mic');
  expect(face(5)).toBe('Camera on');
});

it('busy and not connected keep a known state, failed and no answer reset it', async () => {
  let reply: { ok: boolean; reason: string; state?: string } = { ok: true, reason: 'ok', state: 'off' };
  mocks.set('wall2_stagepop_studio', () => reply);
  await open();
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(face(4)).toBe('Unmute mic'));
  for (const reason of ['busy', 'not connected']) {
    await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Unmute mic'), { timeout: 4000 });
    reply = { ok: false, reason };
    fireEvent.click(tiles()[4], { detail: 1 });
    await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).not.toBe('Unmute mic'));
    expect(face(4)).toBe('Unmute mic');
  }
  for (const reason of ['failed', 'no answer']) {
    act(() => useStudio.getState().setDevice('mute', 'off'));
    await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Unmute mic'), { timeout: 4000 });
    reply = { ok: false, reason };
    fireEvent.click(tiles()[4], { detail: 1 });
    await waitFor(() => expect(face(4)).toBe('Mute mic'));
  }
});

it('a scene press leaves the mic and camera faces alone, and a mic miss leaves the camera state alone', async () => {
  let reply: { ok: boolean; reason: string; state?: string } = { ok: true, reason: 'ok', state: 'off' };
  mocks.set('wall2_stagepop_studio', () => reply);
  await open();
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(face(4)).toBe('Unmute mic'));
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Unmute mic'), { timeout: 4000 });
  fireEvent.click(tiles()[5], { detail: 1 });
  await waitFor(() => expect(face(5)).toBe('Camera on'));
  await waitFor(() => expect(tiles()[5].querySelector('.oa2-sklbl')!.textContent).toBe('Camera on'), { timeout: 4000 });
  fireEvent.click(tiles()[1], { detail: 1 });
  await waitFor(() => expect(tiles()[1].querySelector('.oa2-sklbl')!.textContent).not.toBe('Presenter View'));
  expect(face(4)).toBe('Unmute mic');
  expect(face(5)).toBe('Camera on');
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Unmute mic'), { timeout: 4000 });
  reply = { ok: false, reason: 'failed' };
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(face(4)).toBe('Mute mic'));
  expect(face(5)).toBe('Camera on');
});

it('a failed mic answer returns the key to its default face', async () => {
  let reply: { ok: boolean; reason: string; state?: string } = { ok: true, reason: 'ok', state: 'off' };
  mocks.set('wall2_stagepop_studio', () => reply);
  await open();
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(face(4)).toBe('Unmute mic'));
  await waitFor(() => expect(tiles()[4].querySelector('.oa2-sklbl')!.textContent).toBe('Unmute mic'), { timeout: 4000 });
  reply = { ok: false, reason: 'failed' };
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(face(4)).toBe('Mute mic'));
});

it('toggle faces and their answer texts fit a key and the heading', () => {
  for (const [a, s, l] of [['mute', null, 'Mute mic'], ['mute', 'on', 'Mute mic'], ['mute', 'off', 'Unmute mic'], ['camera', null, 'Camera off'], ['camera', 'on', 'Camera off'], ['camera', 'off', 'Camera on']] as const) {
    expect(toggleLabel(a, s)).toBe(l);
    expect(wrapLabel(l, LABEL_MAX_PX, measureLabel)).toEqual([l]);
  }
  expect(toggleLabel('share', 'off')).toBeNull();
  expect(studioAnswerText({ ok: true, reason: 'ok', state: 'off' }, 'mute')).toEqual({ short: 'Mic muted', full: 'The mic is muted' });
  expect(studioAnswerText({ ok: true, reason: 'ok', state: 'on' }, 'mute')).toEqual({ short: 'Mic live', full: 'The mic is live' });
  expect(studioAnswerText({ ok: true, reason: 'ok', state: 'off' }, 'camera')).toEqual({ short: 'Camera off', full: 'The camera is off' });
  expect(studioAnswerText({ ok: true, reason: 'ok', state: 'on' }, 'camera')).toEqual({ short: 'Camera on', full: 'The camera is on' });
  for (const action of ['mute', 'camera'] as const) {
    for (const state of ['on', 'off'] as const) {
      const t = studioAnswerText({ ok: true, reason: 'ok', state }, action);
      expect(measureLabel(t.short)).toBeLessThanOrEqual(LABEL_MAX_PX);
      expect(`${SLOT_INFO[action].full}: ${t.full}`.length).toBeLessThanOrEqual(STUDIO_FULL_MAX);
    }
  }
});

it('Go live keeps its two clicks and does not use the add-on', async () => {
  const calls: unknown[] = [];
  mocks.set('wall2_stagepop_studio', (args) => (calls.push(args), { ok: true, reason: 'ok' }));
  await open();
  fireEvent.click(tiles()[7], { detail: 1 });
  await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
  expect(sends.length).toBe(0);
  fireEvent.click(tiles()[7], { detail: 1 });
  await waitFor(() => expect(sends).toEqual([{ key: 'golive', confirm: true }]));
  expect(calls.length).toBe(0);
});

it('only the key sent last glows, and a wall action counts', async () => {
  localStorage.setItem(SLOTS_KEY, JSON.stringify(withSlots(['two', 'share'])));
  await open();
  expect(document.querySelectorAll('[data-last]').length).toBe(0);
  fireEvent.click(tiles()[0], { detail: 1 });
  await waitFor(() => expect(tiles()[0].getAttribute('data-last')).toBe('true'));
  await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
  fireEvent.click(tiles()[1], { detail: 1 });
  await waitFor(() => expect(tiles()[1].getAttribute('data-last')).toBe('true'));
  expect(document.querySelectorAll('[data-last]').length).toBe(1);
  expect(tiles()[0].hasAttribute('data-last')).toBe(false);
});

/** The declarations of the first rule in `css` whose selector is exactly `sel`. */
const ruleOf = (css: string, sel: string): string => {
  const i = css.indexOf(`${sel} {`);
  return i < 0 ? '' : css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
};
/** Classes and attributes in a selector: the middle number of its specificity. */
const weight = (sel: string): number => (sel.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []).length;

it('rule A: studio keys carry a skind, never a data-kind, and every kind rule outweighs the base key colour', async () => {
  await open();
  expect(tiles().some((k) => k.hasAttribute('data-kind'))).toBe(false);
  cleanup();
  const all = Object.values(PICKER_ORDER).flat();
  for (let at = 0; at < all.length; at += 8) {
    localStorage.setItem(SLOTS_KEY, JSON.stringify(DEFAULT_SLOTS.map((d, i) => (all[at + i] ? { a: all[at + i] } : d))));
    render(both());
    expect(tiles().length).toBe(8);
    expect(tiles().some((k) => k.hasAttribute('data-kind'))).toBe(false);
    cleanup();
  }
  expect(workCss.includes("key-tile[data-kind=")).toBe(true);
  expect(ruleOf(onair2Css, '.oa2 .oa2-studiokeys .deck-tile.key-tile.off')).toBe('');
  const sel = '.oa2 .oa2-studiokeys .deck-tile.key-tile';
  const base = /--g: ([\d, ]+);/.exec(ruleOf(workCss, '.key-tile,\n.fy-plate'))?.[1];
  expect(base).toBeTruthy();
  // Keys of no kind keep the base colour.
  expect(ruleOf(onair2Css, sel)).toContain(`--g: ${base};`);
  for (const k of ['scene', 'mic', 'camera', 'mark', 'golive']) {
    const kind = `${sel}[data-skind='${k}']`;
    for (const m of workCss.matchAll(/(\.key-tile\[data-kind=[^{]+)\{/g)) expect(weight(kind)).toBeGreaterThan(weight(m[1].trim().split(',')[0]));
  }
  expect(onair2Css).toContain(`${sel}[data-last='true']`);
  expect(onair2Css).toContain(`${sel}[data-armed='true']`);
});

it('centring: the key centres its icon and label with equal room above and below', () => {
  const rule = ruleOf(onair2Css, '.oa2 .oa2-studiokeys .deck-tile.key-tile');
  expect(rule).toContain('align-content: center');
  expect(rule).not.toContain('align-content: start');
  expect(rule).toContain('padding: 0 8px');
  expect(rule).toContain('height: 76px');
  expect(rule).toContain('font-size: 16px');
  // The armed state only recolours the key, so it stays centred.
  expect(ruleOf(onair2Css, `.oa2 .oa2-studiokeys .deck-tile.key-tile[data-armed='true']`)).not.toContain('padding');
});

it('kind: each default key carries its colour kind, and End show keeps the Go live kind', async () => {
  await open();
  const kinds = tiles().map((k) => k.getAttribute('data-skind'));
  expect(kinds).toEqual(['scene', 'scene', 'scene', 'scene', 'mic', 'camera', 'mark', 'golive']);
  cleanup();
  // While live, the Go live slot draws End show, and it keeps the Go live kind.
  liveStatus();
  render(both());
  const t = tiles();
  expect(t[7].getAttribute('data-key')).toBe('end');
  expect(t[7].getAttribute('data-skind')).toBe('golive');
});

it('kind colours: the stylesheet gives each kind its colour', () => {
  const sel = '.oa2 .oa2-studiokeys .deck-tile.key-tile';
  const want: Record<string, string> = { scene: '53, 230, 234', mic: '154, 123, 255', camera: '154, 123, 255', mark: '255, 61, 154', golive: '255, 82, 82' };
  for (const [k, rgb] of Object.entries(want)) expect(ruleOf(onair2Css, `${sel}[data-skind='${k}']`)).toContain(`--g: ${rgb};`);
});

it('rule B: a long label wraps whole at a word onto a second line, with no letter cut and no ellipsis', async () => {
  localStorage.setItem(SLOTS_KEY, JSON.stringify(DEFAULT_SLOTS.map((d, i) => (i === 4 ? { a: 'scene2', l: 'Camera Two Close' } : i === 0 ? { a: 'scene3', l: 'Two words' } : d))));
  await open();
  for (const [i, k] of tiles().entries()) {
    const lbl = k.querySelector('.deck-lbl')!;
    const lines = [...lbl.querySelectorAll('.oa2-skline')].map((l) => l.textContent ?? '');
    expect(lines.length).toBeGreaterThanOrEqual(1);
    expect(lines.length).toBeLessThanOrEqual(2);
    for (const l of lines) {
      expect(measureLabel(l)).toBeLessThanOrEqual(labelMaxPx(i));
      expect(l.includes('\u2026')).toBe(false);
    }
    expect(k.getAttribute('aria-label')).toContain(lbl.textContent ?? '');
  }
  // The wrapped label has every word of the typed label, in order, and the name holds it whole.
  expect([...tiles()[4].querySelectorAll('.oa2-skline')].map((l) => l.textContent)).toEqual(['Camera Two', 'Close']);
  expect(tiles()[4].querySelector('.deck-lbl')?.textContent).toBe('Camera Two Close');
  expect(tiles()[4].getAttribute('aria-label')).toBe('Camera Two Close, Presenter View');
  expect([...tiles()[0].querySelectorAll('.oa2-skline')].map((l) => l.textContent)).toEqual(['Two words']);
  expect(wrapLabel('Alpha Beta Gamma Delta', LABEL_MAX_PX, measureLabel)).toEqual(['Alpha Beta', 'Gamma Delta']);
  expect(wrapLabel('Alpha Beta Gamma Delta Epsilon Zeta', LABEL_MAX_PX, measureLabel)).toBeNull();
  expect(wrapLabel('Wwwwwwwwwwwwwwwwwwwwwww', LABEL_MAX_PX, measureLabel)).toBeNull();
  expect(wrapLabel('', LABEL_MAX_PX, measureLabel)).toEqual([]);
  // Every key has the same limit (eight equal keys).
  expect(labelMaxPx(0)).toBe(labelMaxPx(7));
});

it('the label editor refuses a label that cannot fit whole, with a note, and keeps the last good label', async () => {
  await open();
  rightClick(tiles()[1]);
  const field = screen.getByLabelText('Label') as HTMLInputElement;
  fireEvent.change(field, { target: { value: 'Host' } });
  expect(screen.queryByText('Too long for the key')).toBeNull();
  fireEvent.change(field, { target: { value: 'ABCDEFGHIJKLMNOP' } });
  expect(screen.getByText('Too long for the key')).toBeTruthy();
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(tiles()[1].querySelector('.deck-lbl')?.textContent).toBe('Host');
  expect(JSON.parse(localStorage.getItem(SLOTS_KEY) ?? '')[1]).toEqual({ a: 'scene2', l: 'Host' });
  // A label that wraps onto two lines is accepted.
  fireEvent.change(field, { target: { value: 'Camera Two Close' } });
  expect(screen.queryByText('Too long for the key')).toBeNull();
  expect(tiles()[1].querySelector('.deck-lbl')?.textContent).toBe('Camera Two Close');
});

it('a stored label that cannot fit whole shows the key default name, with the typed label in the tooltip', async () => {
  localStorage.setItem(SLOTS_KEY, JSON.stringify(DEFAULT_SLOTS.map((d, i) => (i === 1 ? { a: 'scene2', l: 'ABCDEFGHIJKLMNOP' } : d))));
  await open();
  render(<HoverTipLayer />);
  expect(tiles()[1].querySelector('.deck-lbl')?.textContent).toBe('Presenter');
  expect(tiles()[1].getAttribute('aria-label')).toBe('Presenter View');
  fireEvent.focus(tiles()[1]);
  await waitFor(() => expect(document.body.textContent).toContain('ABCDEFGHIJKLMNOP'));
  expect(document.body.textContent).toContain('too long for the key');
});

it('rule B: the label style is one 16 px centred block that never clips', () => {
  const rule = ruleOf(onair2Css, '.oa2 .oa2-studiokeys .deck-tile.key-tile .deck-lbl.oa2-sklbl');
  expect(rule).toContain('white-space: nowrap');
  expect(rule).toContain('font-size: 16px');
  expect(rule).toContain('text-align: center');
  expect(rule).toContain('overflow: visible');
  expect(rule).not.toContain('overflow: hidden');
});

it('Snip and Hide screen send their library keys, and glow only once the send went through', async () => {
  const lib: string[] = [];
  let fail = false;
  mocks.set('wall2_keys_send_library', (args) => {
    lib.push(String(args?.id));
    if (fail) throw 'failed';
    return null;
  });
  localStorage.setItem(SLOTS_KEY, JSON.stringify(withSlots(['snip', 'hide'])));
  await open();
  await waitFor(() => expect(document.querySelector('.oa2-studiokeys')).not.toBeNull());
  fail = true;
  fireEvent.click(tiles()[0], { detail: 1 });
  await waitFor(() => expect(lib).toEqual(['snip']));
  await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
  expect(document.querySelector('[data-last]')).toBeNull();
  fail = false;
  fireEvent.click(tiles()[1], { detail: 1 });
  await waitFor(() => expect(lib).toEqual(['snip', 'strip-dark']));
  await waitFor(() => expect(tiles()[1].getAttribute('data-last')).toBe('true'));
  expect(document.querySelectorAll('[data-last]').length).toBe(1);
});

it('two keys with the same action: only the one pressed glows', async () => {
  localStorage.setItem(SLOTS_KEY, JSON.stringify(withSlots(['two', 'two'])));
  await open();
  fireEvent.click(tiles()[1], { detail: 1 });
  await waitFor(() => expect(tiles()[1].getAttribute('data-last')).toBe('true'));
  expect(tiles()[0].hasAttribute('data-last')).toBe(false);
});

it('a pending Go live confirm does not follow a reassignment to another key', async () => {
  await open();
  fireEvent.click(tiles()[7], { detail: 1 });
  expect(tiles()[7].getAttribute('data-armed')).toBe('true');
  rightClick(tiles()[1]);
  fireEvent.click(screen.getByRole('button', { name: 'Go live' }));
  expect(tiles()[1].getAttribute('data-key')).toBe('golive');
  expect(document.querySelector('[data-armed]')).toBeNull();
  fireEvent.click(tiles()[1], { detail: 1 });
  expect(sends.length).toBe(0);
  expect(tiles()[1].getAttribute('data-armed')).toBe('true');
});

const liveStatus = (): void => {
  useYtLive.setState({ status: { state: 'live', startedAt: NOW - 60_000, scheduledAt: null, viewers: 3, chat: false, readAt: NOW, stale: false, word: null, statusLeft: 1000, chatLeft: 1000, freshUsedUp: false } });
};

it('while live the Go live key is End show, glows per slot through the swap, and End show sends only while live', async () => {
  await open();
  fireEvent.click(tiles()[7], { detail: 1 });
  fireEvent.click(tiles()[7], { detail: 1 });
  await waitFor(() => expect(tiles()[7].getAttribute('data-last')).toBe('true'));
  act(() => liveStatus());
  expect(tiles()[7].getAttribute('data-key')).toBe('end');
  expect(tiles()[7].getAttribute('data-last')).toBe('true');
  fireEvent.click(tiles()[7], { detail: 1 });
  fireEvent.click(tiles()[7], { detail: 1 });
  await waitFor(() => expect(sends.map((x) => x.key)).toEqual(['golive', 'end']));
  // Back to not live: the key is Go live again, still the one that glows, and no End show is sent.
  act(() => useYtLive.setState({ status: null }));
  expect(tiles()[7].getAttribute('data-key')).toBe('golive');
  expect(tiles()[7].getAttribute('data-last')).toBe('true');
  fireEvent.click(tiles()[7], { detail: 1 });
  expect(sends.map((x) => x.key)).toEqual(['golive', 'end']);
});

it('a press still in flight does not light a key that was reassigned meanwhile', async () => {
  let release: (v: unknown) => void = () => {};
  mocks.set('wall2_studio_key', () => new Promise((r) => (release = r)));
  localStorage.setItem(SLOTS_KEY, JSON.stringify(withSlots(['two'])));
  await open();
  fireEvent.click(tiles()[0], { detail: 1 });
  rightClick(tiles()[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Share' }));
  expect(tiles()[0].getAttribute('data-key')).toBe('share');
  await act(async () => release({ sent: 'two', at: NOW }));
  expect(document.querySelector('[data-last]')).toBeNull();
});

it('two Go live keys: a confirm arms only the key pressed', async () => {
  localStorage.setItem(SLOTS_KEY, JSON.stringify(withSlots(['golive'])));
  await open();
  fireEvent.click(tiles()[0], { detail: 1 });
  expect(tiles()[0].getAttribute('data-armed')).toBe('true');
  expect(tiles()[7].hasAttribute('data-armed')).toBe(false);
  expect(tiles()[7].querySelector('.deck-lbl')?.textContent).toBe('Go live');
});

it('Snip through a slot also runs from the keyboard, as it is not a mouse-only key', async () => {
  const lib: string[] = [];
  mocks.set('wall2_keys_send_library', (args) => {
    lib.push(String(args?.id));
    return null;
  });
  localStorage.setItem(SLOTS_KEY, JSON.stringify(withSlots(['snip'])));
  await open();
  await waitFor(() => expect(document.querySelector('.oa2-studiokeys')).not.toBeNull());
  fireEvent.click(tiles()[0], { detail: 0 });
  await waitFor(() => expect(lib).toEqual(['snip']));
});

it('Escape closes the picker and returns the focus to the key', async () => {
  await open();
  const key = tiles()[4];
  key.focus();
  fireEvent.keyDown(key, { key: 'ContextMenu' });
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(tiles()[4]));
});

it('End show is not in the picker, and a stored End show becomes Go live', async () => {
  localStorage.setItem(SLOTS_KEY, JSON.stringify(DEFAULT_SLOTS.map((d, i) => (i === 0 ? { a: 'end' } : d))));
  await open();
  expect(tiles()[0].getAttribute('data-key')).toBe('golive');
  rightClick(tiles()[1]);
  expect(screen.queryByRole('button', { name: 'End show' })).toBeNull();
});

it('the picker opens from the keyboard, takes the focus, completes a pick, and returns the focus to the key', async () => {
  for (const press of [{ key: 'ContextMenu' }, { key: 'F10', shiftKey: true }]) {
    localStorage.clear();
    await open();
    const key = tiles()[7];
    key.focus();
    fireEvent.keyDown(key, press);
    const dlg = screen.getByRole('dialog');
    expect(dlg.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    const row = document.activeElement as HTMLElement;
    expect(row.classList.contains('pk-row')).toBe(true);
    // Enter on a button is a click.
    fireEvent.click(row);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tiles()[7].getAttribute('data-key')).not.toBe('golive');
    await waitFor(() => expect(document.activeElement).toBe(tiles()[7]));
    cleanup();
  }
});

it('Mark a moment is busy while it writes', async () => {
  let release: (v: unknown) => void = () => {};
  mocks.set('wall2_onair_mark', () => new Promise((r) => (release = r)));
  await open();
  fireEvent.click(tiles()[6], { detail: 1 });
  await waitFor(() => expect(tiles()[6].getAttribute('aria-busy')).toBe('true'));
  await act(async () => release({ ok: true }));
});

it('a fresh install has Full Screen Speaker first, and it goes by its full name', () => {
  expect(parseSlots(null).map((s) => s.a)).toEqual(['scene1', 'scene2', 'scene3', 'scene4', 'mute', 'camera', 'mark', 'golive']);
  expect(SLOT_INFO.scene1).toMatchObject({ label: 'Full speaker', full: 'Full Screen Speaker', group: 'streamyard', scene: true, kind: 'scene' });
  expect(DEFAULT_SLOTS.length).toBe(SLOT_COUNT);
});

it('the slots are saved on a change and read back; bad stored data and a bad label are cleaned', () => {
  expect(parseSlots(null).map((s) => s.a)).toEqual(DEFAULT_SLOTS.map((s) => s.a));
  const slots = DEFAULT_SLOTS.map((d, i) => (i === 0 ? { a: 'scene2' as const, l: 'Host' } : { ...d }));
  saveSlots(slots);
  expect(JSON.parse(localStorage.getItem(SLOTS_KEY) ?? '')).toEqual(slots);
  expect(loadSlots()).toEqual(slots);
  // A label on a key that is not a scene is dropped; a long one is cut to 16 characters.
  const raw = JSON.stringify(DEFAULT_SLOTS.map((d, i) => (i === 0 ? { a: 'scene2', l: '  ' + 'x'.repeat(40) } : i === 4 ? { a: 'mute', l: 'Quiet' } : d)));
  const out = parseSlots(raw);
  expect(out[0]).toEqual({ a: 'scene2', l: 'x'.repeat(16) });
  expect(out[4]).toEqual({ a: 'mute' });
  // A label that is not a string throws the whole value away; a label of only spaces is dropped.
  expect(parseSlots(JSON.stringify(DEFAULT_SLOTS.map((d, i) => (i === 0 ? { a: 'scene2', l: 7 } : d)))).map((x) => x.l)).toEqual(Array(8).fill(undefined));
  expect(parseSlots(JSON.stringify(DEFAULT_SLOTS.map((d, i) => (i === 0 ? { a: 'scene2', l: '   ' } : d))))[0]).toEqual({ a: 'scene2' });
  expect(parseSlots(JSON.stringify(DEFAULT_SLOTS.map((d, i) => (i === 5 ? { a: 'snip', l: 'Shot' } : d))))[5]).toEqual({ a: 'snip' });
  for (const bad of ['{', 'null', '{}', JSON.stringify(DEFAULT_SLOTS.slice(0, 6)), JSON.stringify([...DEFAULT_SLOTS.slice(0, 7), { a: 'mute', l: 4 }])]) expect(parseSlots(bad).map((s) => s.a)).toEqual(DEFAULT_SLOTS.map((s) => s.a));
});

it('Find window is prominent for no window or several, quiet while a window is in use or minimized, and the status says which window is in use', async () => {
  const find = () => [...document.querySelectorAll('.oa2-hd button')].filter((b) => b.textContent?.includes('Find window'));
  const read = () =>
    act(async () => {
      await useStudio.getState().read();
    });
  state = 'none';
  await open();
  expect(find().length).toBe(2);
  expect(find().every((b) => b.classList.contains('cy'))).toBe(true);
  expect(screen.getByText('Studio window: no StreamYard window found')).toBeTruthy();
  state = 'several';
  await read();
  expect(find().every((b) => b.classList.contains('cy'))).toBe(true);
  expect(screen.getByText('Studio window: more than one StreamYard window found')).toBeTruthy();
  state = 'picked';
  await read();
  expect(find().length).toBe(2);
  expect(find().some((b) => b.classList.contains('cy'))).toBe(false);
  expect(screen.getByText('Studio window in use: StreamYard in Firefox')).toBeTruthy();
  state = 'minimized';
  await read();
  expect(find().length).toBe(2);
  expect(find().some((b) => b.classList.contains('cy'))).toBe(false);
  studio = false;
  state = 'picked';
  await read();
  expect(screen.getByText('Studio window in use: Firefox window you picked')).toBeTruthy();
});

it('one click on a quiet Find window starts a new pick', async () => {
  let started = 0;
  mocks.set('wall2_studio_pick_start', () => {
    started += 1;
    return { state: 'waiting' };
  });
  await open();
  const btn = [...document.querySelectorAll('.oa2-studiokeys .oa2-hd button')].find((b) => b.textContent?.includes('Find window')) as HTMLElement;
  fireEvent.click(btn);
  await waitFor(() => expect(started).toBe(1));
});

it('the studio keys are 76 px tall, the least a key may be, and the two rows still fit the 192 px box under the heading', () => {
  const key = ruleOf(onair2Css, '.oa2 .oa2-studiokeys .deck-tile.key-tile');
  expect(/(^|[\s;])height: 76px;/.test(key)).toBe(true);
  const grid = ruleOf(onair2Css, '.oa2-skgrid');
  expect(/grid-template-rows: repeat\(2, 76px\)/.test(grid)).toBe(true);
  // The grid follows the heading row (26 px at least, taller when the result line takes two lines) with a margin between.
  const top = 26 + Number(/margin-top: (\d+)px;/.exec(grid)?.[1]);
  const gap = Number(/gap: (\d+)px/.exec(grid)?.[1]);
  expect(top + 76 + gap + 76).toBeLessThanOrEqual(192);
  expect(top).toBeGreaterThanOrEqual(26);
  expect(/min-height: 192px/.test(ruleOf(onair2Css, '.oa2-studiokeys'))).toBe(true);
});

it('the scene on stage stays lit while a later key is the last action, and the lit state moves to a newer scene', async () => {
  mocks.set('wall2_stagepop_studio', () => ({ ok: true, reason: 'ok' }));
  await open();
  fireEvent.click(tiles()[1], { detail: 1 });
  await waitFor(() => expect(tiles()[1].getAttribute('data-stage')).toBe('true'));
  expect(tiles()[1].getAttribute('data-last')).toBe('true');
  fireEvent.click(tiles()[4], { detail: 1 });
  await waitFor(() => expect(tiles()[4].getAttribute('data-last')).toBe('true'));
  expect(tiles()[1].getAttribute('data-stage')).toBe('true');
  expect(tiles()[1].hasAttribute('data-last')).toBe(false);
  expect(tiles()[4].hasAttribute('data-stage')).toBe(false);
  fireEvent.click(tiles()[2], { detail: 1 });
  await waitFor(() => expect(tiles()[2].getAttribute('data-stage')).toBe('true'));
  expect(tiles()[1].hasAttribute('data-stage')).toBe(false);
  expect(document.querySelectorAll('[data-stage]').length).toBe(1);
  const sel = '.oa2 .oa2-studiokeys .deck-tile.key-tile';
  expect(onair2Css).toContain(`${sel}[data-stage='true']`);
});

it('a seven key layout from before Full Screen Speaker gains it first and keeps every saved key and label in order', () => {
  const names = (raw: unknown[]) => parseSlots(JSON.stringify(raw));
  const old = [{ a: 'scene2', l: 'Mine' }, { a: 'scene3' }, { a: 'scene4', l: 'Wide' }, { a: 'snip' }, { a: 'camera' }, { a: 'mark' }, { a: 'end' }];
  expect(names(old)).toEqual([{ a: 'scene1' }, { a: 'scene2', l: 'Mine' }, { a: 'scene3' }, { a: 'scene4', l: 'Wide' }, { a: 'snip' }, { a: 'camera' }, { a: 'mark' }, { a: 'golive' }]);
  // The stored seven default layout becomes the eight defaults.
  expect(names(DEFAULT_SLOTS.slice(1)).map((s) => s.a)).toEqual(DEFAULT_SLOTS.map((s) => s.a));
  // Duplicates of other keys are saved keys too: nothing is dropped.
  const dup = [{ a: 'mute' }, { a: 'mute' }, { a: 'mute' }, { a: 'mute' }, { a: 'mute' }, { a: 'mute' }, { a: 'mute' }];
  expect(names(dup).map((s) => s.a)).toEqual(['scene1', ...dup.map((d) => d.a)]);
});

it('a seven key layout that already holds Full Screen Speaker keeps it in place and fills the eighth slot with a missing default', () => {
  const names = (raw: unknown[]) => parseSlots(JSON.stringify(raw));
  const has = [{ a: 'scene2' }, { a: 'scene1', l: 'Wide shot' }, { a: 'scene3' }, { a: 'scene4' }, { a: 'mute' }, { a: 'camera' }, { a: 'golive' }];
  // The first default key it lacks is Mark a moment; the saved order and label are untouched.
  expect(names(has)).toEqual([...has, { a: 'mark' }]);
  // Eight defaults and seven slots: one default is always missing, and the first missing one is added.
  const all = [{ a: 'scene1' }, { a: 'scene2' }, { a: 'scene3' }, { a: 'scene4' }, { a: 'mute' }, { a: 'camera' }, { a: 'mark' }];
  expect(names(all)).toEqual([...all, { a: 'golive' }]);
});

it('an eight key layout is kept as stored, and a value of any other length is thrown away', () => {
  const swapped = [{ a: 'snip' }, { a: 'scene2' }, { a: 'scene3' }, { a: 'scene4' }, { a: 'mute' }, { a: 'camera' }, { a: 'mark' }, { a: 'golive' }];
  expect(parseSlots(JSON.stringify(swapped))).toEqual(swapped);
  for (const n of [0, 5, 6, 9]) expect(parseSlots(JSON.stringify(Array(n).fill({ a: 'scene2' }))).map((s) => s.a)).toEqual(DEFAULT_SLOTS.map((s) => s.a));
});
