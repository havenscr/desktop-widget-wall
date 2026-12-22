// @ts-ignore node's own file call; the stylesheet rules are read as text.
import { readFileSync } from 'node:fs';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { summary } from '../../agents/fixtures';
import { resetAgents } from '../../agents/useAgents';
import { mocks } from '../../bridge/tauri';
import { useFocusStore } from '../../focus/store';
import { useFixedClock, usePacificTime } from '../../ribbon/testZone';
import { DrawerScrim, resetScrim } from '../../ribbon/DrawerScrim';
import { Frame } from '../../screens/Frame';
import { resetWatch } from '../watch/store';
import { useWatchRest } from '../watch/rest';
import { useWorkLayerStore } from './layerStore';
import { LAYER_CLOSE_MS, SUPPRESS_SELECTOR } from './useWorkLayer';

usePacificTime();
const t = (hm: string) => Date.parse(`2026-11-11T${hm}:00-08:00`);
useFixedClock(t('10:24'));
const iso = (hm: string) => new Date(t(hm)).toISOString();

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const layerEl = () => document.querySelector<HTMLElement>('.u-work')!;
const main = () => document.querySelector<HTMLElement>('.main')!;
const css = (f: string) => (readFileSync(new URL(f, import.meta.url), 'utf8') as string).replace(/\r\n/g, '\n');
const SHEET = '../../styles/unwind-work.css';

// A 680 tall frame at the top of the page.
function sizeFrame() {
  Object.defineProperty(main(), 'offsetHeight', { configurable: true, value: 680 });
  main().getBoundingClientRect = () => ({ top: 0, bottom: 680, left: 0, right: 2416, width: 2416, height: 680, x: 0, y: 0, toJSON: () => ({}) });
}

beforeEach(() => {
  resetWatch();
  resetAgents();
  resetScrim();
  useWatchRest.setState({ rest: false, cardHeld: false, wall: false });
  useWorkLayerStore.setState({ shown: false, held: false, panel: false });
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: ['a', 'b', 'c', 'd'].map((k) => ({ key: `d-${k}`, accountId: 'work', title: `Meeting ${k}`, start: iso('13:00'), end: iso('14:00'), canJoin: false, canOpen: true, isLive: false })),
  }));
  mocks.set('wall2_omni_summary', () => summary({ day: [] }));
});
afterEach(() => {
  mocks.clear();
  resetAgents();
  resetScrim();
  useFocusStore.setState({ sessions: [] });
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(t('10:24'));
});
afterEach(() => vi.useRealTimers());

describe('one hover shows everything', () => {
  it('a pointer anywhere on the wall shows the layer and the lifted row at once, moving changes nothing, and leaving hides it after 1.5 s', async () => {
    render(<Frame place="unwind">x</Frame>);
    await flush();
    sizeFrame();
    fireEvent.pointerEnter(main());
    await flush(50);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    expect(useWatchRest.getState().wall).toBe(true);
    expect(main().hasAttribute('data-work-shown')).toBe(true);
    for (const y of [20, 400, 660, 300]) {
      fireEvent.pointerMove(main(), { clientY: y });
      await flush(50);
      expect(useWorkLayerStore.getState().shown).toBe(true);
      expect(main().hasAttribute('data-work-shown')).toBe(true);
    }
    fireEvent.pointerLeave(main());
    await flush(LAYER_CLOSE_MS - 100);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    expect(useWatchRest.getState().wall).toBe(true);
    await flush(200);
    expect(useWorkLayerStore.getState().shown).toBe(false);
    expect(useWatchRest.getState().wall).toBe(false);
    expect(main().hasAttribute('data-work-shown')).toBe(false);
  });
  it('keyboard focus alone shows the layer, and leaving the keyboard hides it after the hold', async () => {
    render(
      <Frame place="unwind">
        <button className="kb-probe">go</button>
      </Frame>,
    );
    await flush();
    expect(useWorkLayerStore.getState().shown).toBe(false);
    const btn = document.querySelector<HTMLButtonElement>('.kb-probe')!;
    const spy = vi.spyOn(btn, 'matches').mockImplementation((sel: string) => sel === ':focus-visible');
    act(() => btn.focus());
    await flush(50);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    expect(useWatchRest.getState().wall).toBe(true);
    act(() => btn.blur());
    await flush(LAYER_CLOSE_MS - 100);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    await flush(200);
    expect(useWorkLayerStore.getState().shown).toBe(false);
    spy.mockRestore();
  });
  it('a held panel keeps the layer up after the pointer leaves', async () => {
    render(<Frame place="unwind">x</Frame>);
    await flush();
    fireEvent.pointerEnter(main());
    await flush(50);
    act(() => useWorkLayerStore.setState({ panel: true }));
    fireEvent.pointerLeave(main());
    await flush(LAYER_CLOSE_MS + 700);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    expect(main().hasAttribute('data-work-shown')).toBe(true);
  });
});

describe('the row lifts with the layer', () => {
  it('the frame marks the lifted state while the layer shows and clears it when it closes', async () => {
    render(<Frame place="unwind">x</Frame>);
    await flush();
    sizeFrame();
    expect(main().hasAttribute('data-work-shown')).toBe(false);
    fireEvent.pointerEnter(main());
    await flush(50);
    expect(main().hasAttribute('data-work-shown')).toBe(true);
    fireEvent.pointerLeave(main());
    await flush(LAYER_CLOSE_MS + 50);
    expect(main().hasAttribute('data-work-shown')).toBe(false);
  });
  it('the stylesheet lifts the row 116 px by transform alone, 250 ms up and 400 ms down, and fades the day line', () => {
    const s = css(SHEET);
    const at = s.indexOf('translateY(-116px)');
    const up = s.slice(at, s.indexOf('}', at));
    expect(up).toContain('translateY(-116px)');
    expect(up).toMatch(/transition: transform 250ms ease/);
    const rest = s.slice(s.indexOf(".main[data-place='unwind'] .u-foot,\n.main[data-place='unwind'] .u-office-slot {"));
    expect(rest.slice(0, rest.indexOf('}'))).toMatch(/transition: transform 400ms ease/);
    expect(s).toMatch(/\.main\[data-work-shown\] \.rib-line \{\s*opacity: 0;\s*transition: opacity 250ms ease/);
    expect(s).toMatch(/\.rib-line \{[^}]*transition: opacity 400ms ease/);
  });
});

describe('the tall music card and the layer', () => {
  it('the tall card is in the suppression list in the script and the stylesheet, and no longer cuts the card to 506 px', () => {
    expect(SUPPRESS_SELECTOR).toContain('.sp-card.tall');
    expect(css(SHEET)).toMatch(/\.watt-menu,\s*\.sp-card\.tall,\s*\.sp-card\.ptr,\s*\.sp-card\.settle\s*\) > \.u-work/);
    expect(SUPPRESS_SELECTOR).toContain('.sp-card.ptr');
    expect(SUPPRESS_SELECTOR).toContain('.sp-card.settle');
    expect(SUPPRESS_SELECTOR).toContain('.w-card.songs');
    expect(SUPPRESS_SELECTOR).not.toContain('.wide');
    expect(css(SHEET)).not.toContain('height: 506px');
    expect(css('../../styles/unwind.css')).toMatch(/\.sp-card \{[^}]*transition: left 400ms ease-out, width 400ms ease-out, height 400ms ease-out/);
  });
  it('the layer is down the moment the card is tall and comes back when the card rests', async () => {
    render(<Frame place="unwind"><div className="sp-card" /></Frame>);
    await flush();
    sizeFrame();
    fireEvent.pointerEnter(main());
    await flush(100);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    const card = document.querySelector('.sp-card')!;
    card.classList.add('tall');
    await flush(50);
    expect(useWorkLayerStore.getState().shown).toBe(false);
    card.classList.remove('tall');
    await flush(50);
    expect(useWorkLayerStore.getState().shown).toBe(true);
  });
  it('the lifted rows drop in the stylesheet in the same frame as the card: the lift rule excludes the pointer-in, tall and settling card', () => {
    const s = css(SHEET);
    const lift = s.indexOf(".main[data-place='unwind'][data-work-shown]:not(:has(.sp-card.tall, .sp-card.ptr, .sp-card.settle)) .u-foot");
    expect(lift).toBeGreaterThan(-1);
    expect(s).toContain(".main[data-place='unwind'][data-work-shown]:not(:has(.sp-card.tall, .sp-card.ptr, .sp-card.settle)) .u-office-slot");
  });
  it('the pointer in the card keeps the layer down from the first moment, and moving it elsewhere raises it', async () => {
    render(<Frame place="unwind"><div className="sp-card" /></Frame>);
    await flush();
    sizeFrame();
    fireEvent.pointerEnter(main());
    await flush(100);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    const card = document.querySelector('.sp-card')!;
    card.classList.add('ptr');
    await flush(50);
    expect(useWorkLayerStore.getState().shown).toBe(false);
    card.classList.remove('ptr');
    await flush(50);
    expect(useWorkLayerStore.getState().shown).toBe(true);
  });
  it('a pointer that moves in while the card is tall never shows the layer', async () => {
    render(<Frame place="unwind"><div className="sp-card tall" /></Frame>);
    await flush();
    sizeFrame();
    fireEvent.pointerEnter(main());
    await flush(100);
    expect(useWorkLayerStore.getState().shown).toBe(false);
  });
});

describe('the layer own panel and drawer', () => {
  it('only the Day drawer and Agents today are exempt, by class, in the script and in the stylesheet', () => {
    expect(SUPPRESS_SELECTOR).not.toContain('.u-work *');
    for (const sel of [SUPPRESS_SELECTOR, css(SHEET)]) {
      expect(sel).toContain(':not(.day-drawer)');
      expect(sel).toContain(':not(.agents-today)');
      expect(sel).toContain(':not(.u-keys *)');
      expect(sel).not.toContain(':not(.u-work *)');
    }
  });
  it('an unrelated dialog or menu inside the layer still takes it down; the layer own overlays do not', async () => {
    render(<Frame place="unwind">x</Frame>);
    await flush();
    sizeFrame();
    fireEvent.pointerEnter(main());
    await flush(100);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    for (const own of ['<div class="agents-today" role="dialog"><div role="dialog" class="at-cal"></div></div>', '<div class="day-drawer" role="dialog"><div role="menu"></div></div>']) {
      layerEl().insertAdjacentHTML('beforeend', own);
      await flush(50);
      expect(useWorkLayerStore.getState().shown).toBe(true);
      layerEl().lastElementChild!.remove();
      await flush(50);
    }
    for (const other of ['<div role="dialog"></div>', '<div role="menu"></div>']) {
      layerEl().insertAdjacentHTML('beforeend', other);
      await flush(50);
      expect(useWorkLayerStore.getState().shown).toBe(false);
      layerEl().lastElementChild!.remove();
      await flush(50);
      expect(useWorkLayerStore.getState().shown).toBe(true);
    }
  });
  it('a click on the sessions line opens Agents today, the layer is held up and stays after the pointer leaves', async () => {
    mocks.set('wall2_omni_summary', () => summary({ day: [{ lane: 'a1b2c3d4-0001', start: iso('09:42'), end: null, kind: 'run' }] }));
    render(<Frame place="unwind">x</Frame>);
    await flush();
    sizeFrame();
    fireEvent.pointerEnter(main());
    await flush(100);
    const cell = document.querySelector<HTMLElement>('.u-work .agent-row .ac, .u-work .ag-line')!;
    expect(cell).not.toBeNull();
    fireEvent.click(cell);
    await flush(50);
    expect(document.querySelector('.u-work .agents-today')).not.toBeNull();
    expect(useWorkLayerStore.getState().panel).toBe(true);
    expect(document.querySelector(SUPPRESS_SELECTOR)).toBeNull();
    fireEvent.pointerLeave(main());
    await flush(LAYER_CLOSE_MS + 600);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    expect(document.querySelector('.u-work .agents-today')).not.toBeNull();
    fireEvent.keyDown(document.querySelector('.agents-today')!, { key: 'Escape' });
    await flush(LAYER_CLOSE_MS + 600);
    expect(document.querySelector('.agents-today')).toBeNull();
    expect(useWorkLayerStore.getState().panel).toBe(false);
  });
  it('a click on the more chip opens the Day drawer and holds the layer', async () => {
    render(<Frame place="unwind">x</Frame>);
    await flush();
    sizeFrame();
    fireEvent.pointerEnter(main());
    await flush(100);
    const fold = document.querySelector<HTMLElement>('.u-work .ev.fold')!;
    expect(fold).not.toBeNull();
    fireEvent.click(fold);
    await flush(50);
    expect(document.querySelector('.u-work .day-drawer')).not.toBeNull();
    expect(useWorkLayerStore.getState().panel).toBe(true);
    fireEvent.pointerLeave(main());
    await flush(LAYER_CLOSE_MS + 600);
    expect(useWorkLayerStore.getState().shown).toBe(true);
  });
  it('the hold clears on an outside press, on leaving the place and on unmount', async () => {
    mocks.set('wall2_omni_summary', () => summary({ day: [{ lane: 'a1b2c3d4-0001', start: iso('09:42'), end: null, kind: 'run' }] }));
    const openPanel = async (ui: ReturnType<typeof render>) => {
      await flush();
      sizeFrame();
      fireEvent.pointerEnter(main());
      await flush(100);
      fireEvent.click(document.querySelector<HTMLElement>('.u-work .agent-row .ac, .u-work .ag-line')!);
      await flush(50);
      expect(useWorkLayerStore.getState().panel).toBe(true);
      return ui;
    };
    // An outside press: the scrim closes the panel.
    const a = render(
      <>
        <Frame place="unwind">x</Frame>
        <DrawerScrim />
      </>,
    );
    await openPanel(a);
    fireEvent.pointerDown(document.querySelector('.drawer-scrim')!);
    await flush(50);
    expect(document.querySelector('.agents-today')).toBeNull();
    expect(useWorkLayerStore.getState().panel).toBe(false);
    a.unmount();
    resetScrim();
    // Leaving the place.
    const b = render(<Frame place="unwind">x</Frame>);
    await openPanel(b);
    b.rerender(<Frame place="work">x</Frame>);
    await flush(50);
    expect(useWorkLayerStore.getState().panel).toBe(false);
    b.unmount();
    // Unmount.
    const c = render(<Frame place="unwind">x</Frame>);
    await openPanel(c);
    c.unmount();
    expect(useWorkLayerStore.getState().panel).toBe(false);
  });
  it('the keys row hold survives the timeline ribbon remounting and closing its panel', async () => {
    render(<Frame place="unwind">x</Frame>);
    await flush();
    sizeFrame();
    fireEvent.pointerEnter(main());
    await flush(100);
    act(() => useWorkLayerStore.setState({ held: true }));
    // The ribbon leaves (layer closes) and comes back: the keys hold is not written to.
    fireEvent.pointerLeave(main());
    await flush(LAYER_CLOSE_MS + 700);
    expect(useWorkLayerStore.getState().shown).toBe(true);
    expect(useWorkLayerStore.getState().held).toBe(true);
    fireEvent.click(document.querySelector<HTMLElement>('.u-work .ev.fold')!);
    await flush(50);
    expect(useWorkLayerStore.getState().panel).toBe(true);
    fireEvent.keyDown(document.querySelector('.day-drawer')!, { key: 'Escape' });
    await flush(LAYER_CLOSE_MS + 700);
    expect(useWorkLayerStore.getState().panel).toBe(false);
    expect(useWorkLayerStore.getState().held).toBe(true);
    expect(useWorkLayerStore.getState().shown).toBe(true);
  });
});
