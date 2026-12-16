import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../spotify/model';
import { PINS_KEY, resetPins, usePins } from './pins';
import { SAVED_KEY, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const V = 'Ab3dEfGh1jK';
const ITEMS: SavedItem[] = [
  { kind: 'video', id: V, label: 'Night drive mix' },
  { kind: 'live', id: 'Lofi_Live01', label: 'Lofi radio' },
  { kind: 'playlist', id: 'PLmock000000004', label: 'Rain playlist' },
  { kind: 'twitch', id: 'pixel_harbor', label: 'pixel_harbor' },
  { kind: 'own', id: 'ownlist00001', label: 'Mine' },
  { kind: 'channel', id: 'UC' + 'a'.repeat(22), label: 'A channel' },
];

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const card = () => document.querySelector<HTMLElement>('.w-card')!;
const row = (label: string) => [...document.querySelectorAll<HTMLElement>('.w-list .w-row')].find((r) => r.textContent?.includes(label))!;
const menu = () => document.querySelector<HTMLElement>('.w-rowmenu');
const names = () => screen.getAllByRole('menuitem').map((i) => i.textContent);
async function openOn(label: string) {
  fireEvent.contextMenu(row(label));
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify(ITEMS));
  resetWatch();
  resetPins();
  useWatchStore.getState().setTab('watch');
});
afterEach(() => {
  vi.useRealTimers();
  resetTip();
  mocks.clear();
  localStorage.clear();
});

describe('Pin to the left in the Watch list row menu', () => {
  it('shows for a video, live stream, playlist and Twitch channel, after the other items; never for an own playlist or a channel', async () => {
    render(<WatchCard />);
    for (const label of ['Night drive mix', 'Lofi radio', 'Rain playlist', 'pixel_harbor']) {
      await openOn(label);
      expect(names().at(-1), label).toBe('Pin to the left');
      // A playlist's menu starts with Songs.
      expect(names()[label === 'Rain playlist' ? 3 : 2], label).toBe('Tags');
      fireEvent.keyDown(document, { key: 'Escape' });
      await flush();
    }
    for (const label of ['Mine', 'A channel']) {
      await openOn(label);
      expect(names(), label).not.toContain('Pin to the left');
      expect(menu()!.querySelector('.u-lib-sep'), label).toBeNull();
      fireEvent.keyDown(document, { key: 'Escape' });
      await flush();
    }
  });

  it('opens the three places with their names, art and Empty; a click replaces that place, closes and returns focus to the row', async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify([null, 'live:Lofi_Live01', null]));
    resetPins();
    render(<WatchCard />);
    await openOn('Night drive mix');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to the left' }));
    await flush();
    expect(menu()!.classList.contains('u-lib-chooser')).toBe(true);
    expect(menu()!.classList.contains('u-lib-menu')).toBe(false);
    expect(menu()!.textContent).toContain('Pin Night drive mix in place of');
    expect(names()).toEqual(['Pin 1Empty', 'Pin 2Lofi radio', 'Pin 3Empty']);
    expect(menu()!.querySelectorAll('.u-lib-empty')).toHaveLength(2);
    expect(menu()!.querySelectorAll('.u-pin-art')).toHaveLength(1);
    // Focus moved to the first place.
    expect(document.activeElement).toBe(screen.getAllByRole('menuitem')[0]);
    fireEvent.click(screen.getAllByRole('menuitem')[1]!);
    await flush();
    expect(JSON.parse(localStorage.getItem(PINS_KEY)!)).toEqual([null, `video:${V}`, null]);
    expect(usePins.getState().places[1]).toBe(`video:${V}`);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(row('Night drive mix').querySelector('.w-play'));
  });

  it('an item already pinned shows the row disabled, naming its place, with the remove tip; a library pin of it counts', async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify([null, null, 'twitch:pixel_harbor']));
    resetPins();
    render(
      <>
        <WatchCard />
        <HoverTipLayer />
      </>,
    );
    await openOn('pixel_harbor');
    const pinned = screen.getByRole('menuitem', { name: 'Pinned in Pin 3' });
    expect(pinned.getAttribute('aria-disabled')).toBe('true');
    expect(pinned.querySelector('.u-lib-chev')).toBeNull();
    fireEvent.click(pinned);
    await flush();
    expect(menu()!.classList.contains('u-lib-chooser')).toBe(false);
    fireEvent.focus(pinned);
    await flush(1000);
    expect(document.body.textContent).toContain('Right-click it on the left to remove it.');
    fireEvent.keyDown(document, { key: 'Escape' });
    await flush();
    // A video pinned from search, as a library object, is the same item.
    act(() => usePins.getState().pinLibrary(0, { kind: 'video', id: V, name: 'From search' }));
    await openOn('Night drive mix');
    expect(screen.getByRole('menuitem', { name: 'Pinned in Pin 1' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('ArrowRight on the Pin row opens the places, ArrowLeft goes back to the Pin row, Escape closes', async () => {
    render(<WatchCard />);
    const play = row('Lofi radio').querySelector<HTMLElement>('.w-play')!;
    play.focus();
    fireEvent.keyDown(play, { key: 'F10', shiftKey: true });
    await flush();
    const pinRow = screen.getByRole('menuitem', { name: 'Pin to the left' });
    pinRow.focus();
    fireEvent.keyDown(pinRow, { key: 'ArrowRight' });
    await flush();
    expect(menu()!.classList.contains('u-lib-chooser')).toBe(true);
    expect(document.activeElement?.textContent).toBe('Pin 1Empty');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    await flush();
    expect(menu()!.classList.contains('u-lib-chooser')).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Pin to the left' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await flush();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await flush();
    expect(menu()).toBeNull();
    expect(JSON.parse(localStorage.getItem(PINS_KEY) ?? '[null,null,null]')).toEqual([null, null, null]);
    expect(document.activeElement).toBe(row('Lofi radio').querySelector('.w-play'));
  });

  it('the grown card stays grown while the places are open; the item removed elsewhere closes the menu', async () => {
    render(<WatchCard />);
    fireEvent.pointerEnter(card());
    await flush(TALL_OPEN_MS);
    expect(card().classList.contains('grown')).toBe(true);
    await openOn('Rain playlist');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to the left' }));
    await flush();
    expect(menu()!.classList.contains('u-lib-chooser')).toBe(true);
    fireEvent.pointerLeave(card());
    await flush(TALL_CLOSE_MS + 50);
    expect(card().classList.contains('grown')).toBe(true);
    act(() => useWatchStore.setState((s) => ({ saved: s.saved.filter((i) => i.id !== 'PLmock000000004') })));
    await flush();
    expect(menu()).toBeNull();
  });
});
