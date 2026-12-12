// @ts-ignore node's own file call; the stylesheet rules are read as text.
import { readFileSync } from 'node:fs';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../spotify/model';
import { SAVED_KEY, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const ITEMS: SavedItem[] = Array.from({ length: 12 }, (_, i) => ({ kind: 'twitch', id: `channel_${i}`, label: `Channel ${i}` }) as SavedItem);
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const card = () => document.querySelector<HTMLElement>('.w-card')!;
const css = (f: string) => (readFileSync(new URL(f, import.meta.url), 'utf8') as string).replace(/\r\n/g, '\n');

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify(ITEMS));
  resetWatch();
  useWatchStore.getState().setTab('watch');
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  localStorage.clear();
});

describe('the Watch list card grows while pointed at', () => {
  it('grows after the Listen wait, and shrinks the Listen moment after the pointer leaves', async () => {
    render(<WatchCard />);
    expect(card().classList.contains('grown')).toBe(false);
    fireEvent.pointerEnter(card());
    await flush(TALL_OPEN_MS - 50);
    expect(card().classList.contains('grown')).toBe(false);
    await flush(50);
    expect(card().classList.contains('grown')).toBe(true);
    fireEvent.pointerLeave(card());
    await flush(TALL_CLOSE_MS - 50);
    expect(card().classList.contains('grown')).toBe(true);
    await flush(50);
    expect(card().classList.contains('grown')).toBe(false);
  });

  it('a pass through the card that is shorter than the wait never grows it', async () => {
    render(<WatchCard />);
    fireEvent.pointerEnter(card());
    await flush(200);
    fireEvent.pointerLeave(card());
    await flush(TALL_OPEN_MS * 2);
    expect(card().classList.contains('grown')).toBe(false);
  });

  it('stays at its size when the list is empty', async () => {
    localStorage.setItem(SAVED_KEY, '[]');
    resetWatch();
    render(<WatchCard />);
    fireEvent.pointerEnter(card());
    await flush(TALL_OPEN_MS + 50);
    expect(card().classList.contains('grown')).toBe(false);
  });

  it('arms the wait when the card becomes enabled with the pointer already inside', async () => {
    localStorage.setItem(SAVED_KEY, '[]');
    resetWatch();
    render(<WatchCard />);
    fireEvent.pointerEnter(card());
    await flush(TALL_OPEN_MS + 50);
    expect(card().classList.contains('grown')).toBe(false);
    act(() => useWatchStore.getState().addRef({ kind: 'twitch', id: 'late_one' }, false));
    await flush(TALL_OPEN_MS + 50);
    expect(card().classList.contains('grown')).toBe(true);
  });

  it('an open row menu holds the grown card; its item removed elsewhere closes the menu and lets the card shrink', async () => {
    render(<WatchCard />);
    fireEvent.pointerEnter(card());
    await flush(TALL_OPEN_MS);
    expect(card().classList.contains('grown')).toBe(true);
    fireEvent.contextMenu(document.querySelector('.w-list li:nth-child(2) .w-row')!);
    await flush();
    expect(document.querySelector('.w-rowmenu')).not.toBeNull();
    fireEvent.pointerLeave(card());
    await flush(TALL_CLOSE_MS + 50);
    // Held: the pointer is away, but the menu is open.
    expect(card().classList.contains('grown')).toBe(true);
    // Another card (or a sync) removes the item the menu is for.
    act(() => useWatchStore.setState((s) => ({ saved: s.saved.filter((i) => i.id !== 'channel_1') })));
    await flush();
    expect(document.querySelector('.w-rowmenu')).toBeNull();
    // The menu had the focus, which now sits in the card (a row or the search box); once it leaves, the hold is gone.
    (document.activeElement as HTMLElement).blur();
    await flush(TALL_CLOSE_MS + 50);
    expect(card().classList.contains('grown')).toBe(false);
  });

  it('the item under a menu opened from the keyboard vanishing leaves the focus on the row in its place, or the search box when none is left', async () => {
    render(<WatchCard />);
    fireEvent.pointerEnter(card());
    await flush(TALL_OPEN_MS);
    const row = document.querySelector<HTMLElement>('.w-list li:nth-child(2) .w-row')!;
    row.querySelector<HTMLElement>('.w-play')!.focus();
    fireEvent.keyDown(row.querySelector<HTMLElement>('.w-play')!, { key: 'F10', shiftKey: true });
    await flush();
    const menu = document.querySelector<HTMLElement>('.w-rowmenu')!;
    expect(menu).not.toBeNull();
    menu.querySelector<HTMLElement>('button')!.focus();
    act(() => useWatchStore.setState((s) => ({ saved: s.saved.filter((i) => i.id !== 'channel_1') })));
    await flush();
    expect(document.querySelector('.w-rowmenu')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(card().contains(document.activeElement)).toBe(true);
    // The list empty: the search box.
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'F10', shiftKey: true });
    await flush();
    document.querySelector<HTMLElement>('.w-rowmenu button')?.focus();
    act(() => useWatchStore.setState({ saved: [] }));
    await flush();
    expect(card().contains(document.activeElement) && document.activeElement !== document.body).toBe(true);
  });

  it('the item vanishing while the focus is still on its row (the menu open, nothing moved into it) leaves the focus in the card; focus elsewhere is left alone', async () => {
    render(<WatchCard />);
    fireEvent.pointerEnter(card());
    await flush(TALL_OPEN_MS);
    const play = document.querySelector<HTMLElement>('.w-list li:nth-child(2) .w-row .w-play')!;
    play.focus();
    fireEvent.contextMenu(play.closest('.w-row')!);
    await flush();
    expect(document.querySelector('.w-rowmenu')).not.toBeNull();
    // The menu takes the focus to its first item when it opens; the focus goes back to the row (a click on it, a Shift+Tab).
    play.focus();
    expect(document.activeElement).toBe(play);
    act(() => useWatchStore.setState((s) => ({ saved: s.saved.filter((i) => i.id !== 'channel_1') })));
    await flush();
    expect(document.querySelector('.w-rowmenu')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(card().contains(document.activeElement)).toBe(true);
  });

  it('the item vanishing while the focus is outside the card leaves the focus alone', async () => {
    render(<WatchCard />);
    const outside = document.body.appendChild(document.createElement('button'));
    fireEvent.pointerEnter(card());
    await flush(TALL_OPEN_MS);
    fireEvent.contextMenu(document.querySelector('.w-list li:nth-child(2) .w-row')!);
    await flush();
    outside.focus();
    act(() => useWatchStore.setState((s) => ({ saved: s.saved.filter((i) => i.id !== 'channel_1') })));
    await flush();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('the style grows the card to the editor height with Listen\'s open and close timing, inside the 720 px strip', () => {
    const s = css('../../styles/ownlists.css');
    const rule = s.slice(s.indexOf('.w-card.grown {'));
    expect(rule).toContain('height: 630px;');
    expect(rule).toContain('transition-duration: 250ms, 240ms, 240ms, 240ms;');
    expect(s).toContain('.w-card:not(.own-tall) {\n  transition: opacity 250ms ease, height var(--w-collapse, 400ms) ease-out, padding-bottom var(--w-collapse, 400ms) ease-out, --w-foot-fill var(--w-collapse, 400ms) ease-out;');
    expect(s).toContain('.w-card.own-tall {\n  transition: padding-bottom 240ms ease-out, --w-foot-fill 240ms ease-out;');
  });
});
