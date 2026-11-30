import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { TALL_OPEN_MS } from '../spotify/model';
import { LISTVIEW_KEY, resetListView } from './listViewStore';
import { playlistLine, railCounts, libraryItems } from './libraryModel';
import { SAVED_KEY, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { useWatchSearch } from './searchStore';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const ITEMS: SavedItem[] = [
  { kind: 'video', id: 'Abcdefghij1', label: 'Night drive mix', seconds: 125, views: 12_400, tags: ['lofi'], lastPlayedAt: Date.parse('2026-11-01') },
  { kind: 'video', id: 'Abcdefghij3', label: 'Zebra beats', seconds: 300, views: 90, tags: ['focus'] },
  { kind: 'live', id: 'Abcdefghij2', label: 'Lofi radio' },
  { kind: 'twitch', id: 'pixel_harbor', label: 'pixel_harbor' },
];
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const card = () => document.querySelector<HTMLElement>('.w-card')!;
const lib = () => document.querySelector<HTMLElement>('.lib');
const openBtn = () => document.querySelector<HTMLButtonElement>('.w-openlib')!;
const rowNames = () => [...document.querySelectorAll('.lib-grid .w-play')].map((b) => b.getAttribute('aria-label'));
const rail = (pick: string) => document.querySelector<HTMLButtonElement>(`.lib-r[data-rail="${pick}"]`)!;
const open = async () => {
  fireEvent.pointerEnter(card());
  await flush(TALL_OPEN_MS + 50);
  fireEvent.click(openBtn());
  await flush(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify(ITEMS));
  resetWatch();
  resetListView();
  useWatchStore.getState().setTab('watch');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  useWatchSearch.setState({ open: false });
  mocks.clear();
  localStorage.clear();
  resetListView();
});

describe('the watch library', () => {
  it('has its open button in the grown card only, and opens a panel with the rail and every saved row', async () => {
    render(<WatchCard />);
    expect(openBtn()).toBeNull();
    await open();
    expect(lib()).not.toBeNull();
    expect(lib()!.querySelector('.lib-title')!.textContent).toBe('LIBRARY');
    expect(rowNames()).toHaveLength(4);
    expect(rail('all').textContent).toContain('4');
    expect(rail('recent').textContent).toContain('1');
    expect(rail('never').textContent).toContain('3');
  });

  it('narrows by the rail and by typed words', async () => {
    render(<WatchCard />);
    await open();
    fireEvent.click(rail('recent'));
    expect(rowNames()).toEqual(['Night drive mix']);
    fireEvent.click(rail('never'));
    expect(rowNames()).toHaveLength(3);
    fireEvent.click(rail('tag:focus'));
    expect(rowNames()).toEqual(['Zebra beats']);
    fireEvent.click(rail('all'));
    fireEvent.change(lib()!.querySelector('.lib-filter')!, { target: { value: 'radio' } });
    expect(rowNames()).toEqual(['Lofi radio']);
    expect(lib()!.querySelector('.lib-count')!.textContent).toBe('1 of 4');
  });

  it('shares the sort and the view with the card', async () => {
    render(<WatchCard />);
    await open();
    const before = rowNames();
    expect(before[0]).toBe('Night drive mix');
    fireEvent.click(lib()!.querySelector('.w-sortchip')!);
    fireEvent.click([...document.querySelectorAll('.lib [role="option"]')].find((o) => o.textContent?.startsWith('Name'))!);
    expect(rowNames()[0]).toBe('Lofi radio');
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).sort).toBe('name');
    fireEvent.click(lib()!.querySelector('.w-modes button[aria-label="Large pictures"]')!);
    expect(lib()!.querySelector('.lib-grid')!.className).toContain('m-large');
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).mode).toBe('large');
  });

  it('closes on Escape and on the close button, and the focus returns to the open button', async () => {
    render(<WatchCard />);
    await open();
    expect(document.activeElement).toBe(lib()!.querySelector('.lib-filter'));
    fireEvent.keyDown(lib()!.querySelector('.lib-filter')!, { key: 'Escape' });
    await flush(0);
    expect(lib()).toBeNull();
    expect(document.activeElement).toBe(openBtn());
    fireEvent.click(openBtn());
    await flush(0);
    expect(lib()).not.toBeNull();
    fireEvent.click(lib()!.querySelector('.lib-close')!);
    await flush(0);
    expect(lib()).toBeNull();
    expect(document.activeElement).toBe(openBtn());
  });
});

describe('the library model', () => {
  it('counts the rail and sums a playlist', () => {
    const c = railCounts(ITEMS, {});
    expect(c).toMatchObject({ all: 4, recent: 1, never: 3, live: 1, video: 2, twitch: 1 });
    expect(libraryItems(ITEMS, 'video', '', 'name').map((i) => i.label)).toEqual(['Night drive mix', 'Zebra beats']);
    expect(playlistLine([{ id: 'a', seconds: 3600 }, { id: 'b', seconds: 240 }])).toBe('2 videos, 1 h 4 min in all');
    expect(playlistLine([{ id: 'a' }])).toBe('1 video');
  });
});
