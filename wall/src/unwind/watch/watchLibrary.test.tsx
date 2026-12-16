import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetOwnLists, useOwnLists } from './ownLists';
import { useWatchRest } from './rest';
import { TALL_OPEN_MS } from '../spotify/model';
import { LISTVIEW_KEY, resetListView, useListView } from './listViewStore';
import { playlistLine, railCounts, libraryItems } from './libraryModel';
import { COLUMN_STEP, columnFlow, visibleRange } from './WatchLibrary';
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
const rowNames = () => [...document.querySelectorAll('.lib-grid .w-play')].map((b) => b.getAttribute('aria-label')!.replace(/, tagged .*/, ''));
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
  resetOwnLists();
  useWatchRest.setState({ rest: false });
  vi.useRealTimers();
  vi.restoreAllMocks();
  useWatchSearch.setState({ open: false });
  mocks.clear();
  localStorage.clear();
  resetListView();
});

describe('the watch library', () => {
  it('has its open button at rest and grown, and opens a panel with the rail and every saved row', async () => {
    render(<WatchCard />);
    expect(openBtn()).not.toBeNull();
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

  it('shares the sort with the card and keeps its own view', async () => {
    render(<WatchCard />);
    await open();
    const before = rowNames();
    expect(before[0]).toBe('Night drive mix');
    fireEvent.click(lib()!.querySelector('.w-sortchip')!);
    fireEvent.click([...document.querySelectorAll('.lib [role="option"]')].find((o) => o.textContent?.startsWith('Name'))!);
    expect(rowNames()[0]).toBe('Lofi radio');
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).sort).toBe('name');
    expect(lib()!.querySelector('.lib-grid')!.className).toContain('m-large');
    fireEvent.click(lib()!.querySelector('.w-modes button[aria-label="List"]')!);
    expect(lib()!.querySelector('.lib-grid')!.className).toContain('m-list two');
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!)).toMatchObject({ rest: 'list', hover: 'small', library: 'list' });
  });

  it('fills two wide columns evenly, then three, and counts what shows in either', () => {
    expect(columnFlow(10, 13)).toEqual({ cols: 2, rows: 5 });
    expect(columnFlow(1, 13)).toEqual({ cols: 2, rows: 1 });
    expect(columnFlow(26, 13)).toEqual({ cols: 2, rows: 13 });
    expect(columnFlow(27, 13)).toEqual({ cols: 3, rows: 9 });
    expect(columnFlow(60, 13)).toEqual({ cols: 3, rows: 13 });
    expect(visibleRange(0, 5, 10, 2)).toEqual({ first: 1, last: 10 });
    expect(visibleRange(320, 13, 60)).toEqual({ first: 14, last: 52 });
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

const PL: SavedItem = { kind: 'own', id: 'pl0000000001', label: 'Friday mix' };
const withPlaylist = () => {
  localStorage.setItem(SAVED_KEY, JSON.stringify([...ITEMS, PL]));
  resetWatch();
  useWatchStore.getState().setTab('watch');
  // The same video twice, to check the rows do not share a key.
  useOwnLists.setState({
    lists: {
      pl0000000001: { items: [{ id: 'Abcdefghij1', title: 'Night drive mix', seconds: 125 }, { id: 'Abcdefghij3', title: 'Zebra beats', seconds: 300 }, { id: 'Abcdefghij1', title: 'Night drive mix', seconds: 125 }], shuffle: false, repeat: false },
    },
  });
};
const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.lib-grid .w-row')].find((r) => r.querySelector('.w-play')?.getAttribute('aria-label')?.replace(/, tagged .*/, '') === name)!;
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('.w-rowmenu [role="menuitem"]')].find((b) => b.textContent === text)!;
const rowMenuOn = async (name: string) => {
  fireEvent.contextMenu(row(name));
  await flush(0);
};

describe('a picked playlist', () => {
  it('shows its videos, title, length line and a count against its own total', async () => {
    withPlaylist();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<WatchCard />);
    await open();
    fireEvent.click(rail('own:pl0000000001'));
    expect(rowNames()).toEqual(['Night drive mix', 'Zebra beats', 'Night drive mix']);
    expect(lib()!.querySelector('.lib-ptitle')!.textContent).toBe('FRIDAY MIX');
    expect(lib()!.querySelector('.lib-psub')!.textContent).toBe('3 videos, 9 min in all');
    expect(lib()!.querySelector('.lib-count')!.textContent).toBe('3 of 3');
    fireEvent.change(lib()!.querySelector('.lib-filter')!, { target: { value: 'zebra' } });
    expect(lib()!.querySelector('.lib-count')!.textContent).toBe('1 of 3');
    expect(errors.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
  });

  it('keeps the rail row in view when it is picked', async () => {
    withPlaylist();
    render(<WatchCard />);
    await open();
    const scroll = vi.fn();
    rail('own:pl0000000001').scrollIntoView = scroll;
    fireEvent.click(rail('own:pl0000000001'));
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  });
});

describe('the row actions', () => {
  it('rename opens in the library only, on the right row, and leaves the card alone', async () => {
    render(<WatchCard />);
    await open();
    fireEvent.click(row('Zebra beats').querySelector('button[aria-label="Rename Zebra beats"]')!);
    expect(document.querySelectorAll('.w-name-in')).toHaveLength(1);
    expect(lib()!.querySelectorAll('.w-name-in')).toHaveLength(1);
    expect(useWatchStore.getState().editing).toBeNull();
    const input = lib()!.querySelector<HTMLInputElement>('.w-name-in')!;
    fireEvent.change(input, { target: { value: 'Zebra remix' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useWatchStore.getState().saved.map((i) => i.label)).toEqual(['Night drive mix', 'Zebra remix', 'Lofi radio', 'pixel_harbor']);
    expect(document.querySelectorAll('.w-name-in')).toHaveLength(0);
  });

  it('the tick list and the link field act on the row the menu was opened on, once', async () => {
    render(<WatchCard />);
    await open();
    await rowMenuOn('Lofi radio');
    fireEvent.click(menuItem('Tags'));
    await flush(0);
    fireEvent.click([...lib()!.querySelectorAll<HTMLElement>('.w-tick')].find((b) => b.textContent === 'Chill')!);
    expect(useWatchStore.getState().saved.filter((i) => i.tags?.includes('Chill')).map((i) => i.id)).toEqual(['Abcdefghij2']);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await flush(0);
    expect(document.querySelector('.w-tick')).toBeNull();
    await rowMenuOn('Zebra beats');
    fireEvent.click(menuItem('Edit link'));
    await flush(0);
    expect(document.querySelectorAll('.w-link-row')).toHaveLength(1);
    expect(lib()!.querySelector('li[data-key="video:Abcdefghij3"] .w-link-row')).not.toBeNull();
  });

  it('remove and add to a playlist are in the row menu too, and act on that row', async () => {
    withPlaylist();
    useOwnLists.setState({ lists: { pl0000000001: { items: [{ id: 'Abcdefghij1', title: 'Night drive mix', seconds: 125 }], shuffle: false, repeat: false } } });
    render(<WatchCard />);
    await open();
    await rowMenuOn('Zebra beats');
    expect(menuItem('Add to a playlist')).toBeTruthy();
    fireEvent.click(menuItem('Add to a playlist'));
    await flush(0);
    const pick = [...document.querySelectorAll<HTMLElement>('.lib [role="menuitem"]')].find((b) => b.textContent?.includes('Friday mix'))!;
    expect(pick).toBeTruthy();
    fireEvent.click(pick);
    await flush(0);
    expect(useOwnLists.getState().lists.pl0000000001!.items.map((v) => v.id)).toContain('Abcdefghij3');
    expect(useOwnLists.getState().lists.pl0000000001!.items).toHaveLength(2);
    await rowMenuOn('Lofi radio');
    expect(menuItem('Add to a playlist')).toBeUndefined();
    fireEvent.click(menuItem('Remove from the list'));
    await flush(0);
    expect(rowNames()).not.toContain('Lofi radio');
    expect(useWatchStore.getState().saved.map((i) => i.label)).not.toContain('Lofi radio');
    expect(useWatchStore.getState().saved).toHaveLength(ITEMS.length);
  });

  it('Escape with a row menu open closes only the menu; a second Escape closes the library', async () => {
    withPlaylist();
    render(<WatchCard />);
    await open();
    await rowMenuOn('Night drive mix');
    expect(document.querySelector('.w-rowmenu')).not.toBeNull();
    fireEvent.keyDown(row('Night drive mix').querySelector('.w-play')!, { key: 'Escape' });
    await flush(0);
    expect(document.querySelector('.w-rowmenu')).toBeNull();
    expect(lib()).not.toBeNull();
    fireEvent.keyDown(lib()!.querySelector('.lib-filter')!, { key: 'Escape' });
    expect(lib()).toBeNull();
  });

  it('a press elsewhere inside the library closes an open row menu', async () => {
    withPlaylist();
    render(<WatchCard />);
    await open();
    await rowMenuOn('Night drive mix');
    fireEvent.pointerDown(lib()!.querySelector('.lib-filter')!);
    await flush(0);
    expect(document.querySelector('.w-rowmenu')).toBeNull();
    expect(lib()).not.toBeNull();
  });

  it('after a remove the focus goes to the next row, and Escape then closes the library', async () => {
    render(<WatchCard />);
    await open();
    const names = rowNames();
    const x = row(names[0]!).querySelector<HTMLElement>(`button[aria-label="Remove ${names[0]}"]`)!;
    x.focus();
    fireEvent.click(x);
    await flush(0);
    expect(document.activeElement).toBe(row(names[1]!).querySelector('.w-play'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await flush(0);
    expect(lib()).toBeNull();
  });

  it('the hover buttons act on their own row', async () => {
    render(<WatchCard />);
    await open();
    fireEvent.click(row('Night drive mix').querySelector('button[aria-label="Remove Night drive mix"]')!);
    expect(rowNames()).not.toContain('Night drive mix');
    expect(useWatchStore.getState().saved.map((i) => i.label)).not.toContain('Night drive mix');
    expect(useWatchStore.getState().saved).toHaveLength(3);
  });
});

describe('keys and focus', () => {
  it('Tab and Shift+Tab wrap inside the panel, which is modal', async () => {
    render(<WatchCard />);
    await open();
    expect(lib()!.getAttribute('aria-modal')).toBe('true');
    const stops = [...lib()!.querySelectorAll<HTMLElement>('button, input')].filter((e) => !e.hasAttribute('disabled'));
    const first = stops[0]!;
    const last = stops[stops.length - 1]!;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    const mid = stops[2]!;
    mid.focus();
    expect(fireEvent.keyDown(mid, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(mid);
  });

  it('Escape with a field open closes only the field, and no window listener hears either Escape', async () => {
    render(<WatchCard />);
    await open();
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    fireEvent.click(row('Zebra beats').querySelector('button[aria-label="Rename Zebra beats"]')!);
    fireEvent.keyDown(lib()!.querySelector('.w-name-in')!, { key: 'Escape' });
    expect(lib()).not.toBeNull();
    expect(document.querySelectorAll('.w-name-in')).toHaveLength(0);
    fireEvent.keyDown(lib()!.querySelector('.lib-filter')!, { key: 'Escape' });
    await flush(0);
    expect(lib()).toBeNull();
    expect(heard).not.toHaveBeenCalled();
    window.removeEventListener('keydown', heard);
  });

  it('the page behind is held while it is open (overlay ownership) and let go on close', async () => {
    render(<WatchCard />);
    await open();
    expect(document.documentElement.hasAttribute('data-drawer-open')).toBe(true);
    fireEvent.keyDown(lib()!.querySelector('.lib-filter')!, { key: 'Escape' });
    await flush(0);
    expect(document.documentElement.hasAttribute('data-drawer-open')).toBe(false);
  });

  it('gives the focus back after the card shrank behind the panel', async () => {
    render(<WatchCard />);
    await open();
    useWatchRest.setState({ rest: true });
    fireEvent.keyDown(lib()!.querySelector('.lib-filter')!, { key: 'Escape' });
    await flush(300);
    expect(lib()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(card().contains(document.activeElement)).toBe(true);
  });
});

describe('the wheel', () => {
  const STEP = COLUMN_STEP[3];
  const many = (n: number): SavedItem[] => Array.from({ length: n }, (_, i) => ({ kind: 'video', id: `V${String(i).padStart(10, '0')}`, label: `Video ${i}` }));
  const wheelOn = async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify(many(60)));
    resetWatch();
    useWatchStore.getState().setTab('watch');
    useListView.getState().setLibrary('list');
    render(<WatchCard />);
    await open();
    const grid = lib()!.querySelector<HTMLUListElement>('.lib-grid')!;
    let left = 0;
    Object.defineProperty(grid, 'scrollLeft', { get: () => left, set: (v: number) => (left = v), configurable: true });
    const to = vi.fn((o: { left: number }) => (left = o.left));
    grid.scrollTo = to as unknown as typeof grid.scrollTo;
    return { grid, to, at: () => left };
  };

  it('steps exactly one column per notch, whatever its size, and stops at the ends', async () => {
    let t = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    const { grid, at } = await wheelOn();
    fireEvent.wheel(grid, { deltaY: 100 });
    expect(at()).toBe(STEP);
    t += 250;
    fireEvent.wheel(grid, { deltaY: 1, deltaMode: 1 });
    expect(at()).toBe(2 * STEP);
    t += 250;
    fireEvent.wheel(grid, { deltaY: 100 });
    t += 250;
    fireEvent.wheel(grid, { deltaY: 100 });
    // 60 items in columns of 13 make five columns, so the flow ends two steps in.
    expect(at()).toBe(2 * STEP);
    t += 250;
    fireEvent.wheel(grid, { deltaY: -100 });
    expect(at()).toBe(STEP);
    vi.restoreAllMocks();
  });

  it('a swipe of many small events moves one column, not to the end', async () => {
    let t = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    const { grid, at } = await wheelOn();
    for (let i = 0; i < 30; i++) {
      fireEvent.wheel(grid, { deltaY: 4 });
      t += 2;
    }
    expect(at()).toBeLessThanOrEqual(STEP);
    vi.restoreAllMocks();
  });

  it('a long fling moves one column; a pause lets the next step through', async () => {
    let t = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    const { grid, at } = await wheelOn();
    for (let i = 0; i < 60; i++) {
      fireEvent.wheel(grid, { deltaY: 40 });
      t += 16;
    }
    expect(at()).toBe(STEP);
    t += 400;
    fireEvent.wheel(grid, { deltaY: 100 });
    expect(at()).toBe(2 * STEP);
    vi.restoreAllMocks();
  });

  it('leaves a wheel a field inside a row already took', async () => {
    const { grid, to } = await wheelOn();
    const li = grid.querySelector('li')!;
    li.addEventListener('wheel', (e) => e.preventDefault());
    fireEvent.wheel(li, { deltaY: 100 });
    expect(to).not.toHaveBeenCalled();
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

describe('the saved date in the library', () => {
  it('is in the accessible name, spelled out, and is kept off a row with no date', async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ ...ITEMS[0], addedAt: Date.now() - 2 * 86_400_000 }, ITEMS[1]]));
    resetWatch();
    useWatchStore.getState().setTab('watch');
    render(<WatchCard />);
    act(() => useListView.getState().setLibrary('list'));
    await open();
    expect(rowNames()).toEqual(['Night drive mix, saved 2 days ago', 'Zebra beats']);
    expect(document.querySelector('.lib-grid .w-when')!.textContent).toBe('saved 2d ago');
  });
});
