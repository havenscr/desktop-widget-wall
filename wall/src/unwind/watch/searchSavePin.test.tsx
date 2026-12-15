import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtVideo } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetYoutubeStatus } from '../ytmusic/status';
import { LibraryMenuLayer } from './LibraryMenu';
import { WatchCard } from './WatchCard';
import { useToolsStore } from '../../tools/store';
import { closeLibraryMenu } from './libraryMenuModel';
import { usePins } from './pins';
import { closeWatchSearch, loadSort, loadView, useWatchSearch } from './searchStore';
import { MAX_SAVED, SAVED_KEY } from './saved';
import { resetWatch, useWatchStore } from './store';
import { asMixed } from './testMixed';

vi.setConfig({ testTimeout: 20_000 });

const vid = (n: number): YtVideo => ({ id: String(n).padStart(11, 'v'), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 100 * n, thumb: null, playable: 'yes', views: 1000 * (5 - n) });
const FOUND = [vid(1), vid(2), vid(3), vid(4)];
const KEY2 = `video:${vid(2).id}`;
const NIGHT = 'video:Ab3dEfGh1jK';

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};
const click = async (el: Element) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const place = () =>
  render(
    <>
      <WatchCard />
      <LibraryMenuLayer />
      <HoverTipLayer />
    </>,
  );
const openSearch = async () => {
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Search or paste a link'), { target: { value: 'night' } });
  });
  await click(document.querySelector('.w-add')!);
};
const plus = (n: number) => document.querySelectorAll<HTMLElement>('.ws-add')[n]!;
const tiles = () => [...document.querySelectorAll<HTMLElement>('.w-pin-tile')];
const rowOf = (n: number) => document.querySelectorAll<HTMLElement>('button.ws-play')[n]!;
const saved = () => useWatchStore.getState().saved;

beforeEach(() => {
  // YouTube Music's shelf asks beside every search: an empty answer keeps these tests on the Data API results.
  mocks.set('wall2_ytmusic_search', () => ({ items: [], state: 'ok', left: 57 }));
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Synth Night' }]));
  resetWatch();
  usePins.setState({ places: [null, null, null] });
  closeWatchSearch();
  closeLibraryMenu();
  useWatchSearch.setState({ view: loadView(), sort: loadSort() });
  resetYoutubeStatus();
  useToolsStore.setState({ open: false });
  useSignalStore.setState({ call: null });
  mocks.set('wall2_youtube_search_mixed', asMixed(() => ({ items: FOUND, next: null })));
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 87 }));
});
const labels = () => [...screen.getByRole('menu', { name: /Options for/ }).querySelectorAll('[role="menuitem"]')].map((b) => b.textContent);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
  resetTip();
  localStorage.clear();
  closeWatchSearch();
  closeLibraryMenu();
});

describe('the plus on a search row', () => {
  it('is named Save or pin, and its menu opens with the Pin to the left tiles, a separator, then Save to Watch list', async () => {
    place();
    await openSearch();
    expect(plus(1).getAttribute('aria-label')).toContain('Save or pin');
    await click(plus(1));
    const menu = screen.getByRole('menu');
    expect(menu.querySelector('.w-pop-k')?.textContent).toBe('Pin to the left');
    expect(tiles()).toHaveLength(3);
    expect(menu.querySelector('.w-pop-sep')).not.toBeNull();
    const rows = [...menu.querySelectorAll('.w-pop-row')].map((r) => r.textContent);
    expect(rows).toContain('Save to Watch list');
    expect(rows.join('|')).not.toContain('on its own');
    expect(rows[rows.length - 1]).toBe('New playlist');
  });

  it('tile states: a filled place, an empty place, and a place that already holds this video, each with its tip', async () => {
    usePins.setState({ places: [NIGHT, null, null] });
    place();
    await openSearch();
    await click(plus(1));
    let t = tiles();
    expect(t[0]!.getAttribute('aria-label')).toBe('Pin 1: replaces Synth Night');
    expect(t[0]!.querySelector('.u-pin-art')).not.toBeNull();
    expect(t[1]!.classList.contains('empty')).toBe(true);
    expect(t[1]!.querySelector('.w-pin-blank')).not.toBeNull();
    expect(t[1]!.getAttribute('aria-label')).toBe('Pin 2 is empty');
    expect(t.map((x) => x.textContent)).toEqual(['Pin 1', 'Pin 2', 'Pin 3']);
    // Pin it in place 3, open the menu again: that tile is the ring and check, and a click on it does nothing.
    await click(t[2]!);
    await click(plus(1));
    t = tiles();
    expect(t[2]!.classList.contains('here')).toBe(true);
    expect(t[2]!.getAttribute('aria-label')).toBe('Already in Pin 3');
    expect(t[2]!.querySelector('.w-pin-check')).not.toBeNull();
    const before = usePins.getState().places;
    await click(t[2]!);
    expect(usePins.getState().places).toBe(before);
    expect(screen.queryByRole('menu')).not.toBeNull();
  });

  it('a click on a tile pins the video there, saves it with its title, and closes the menu', async () => {
    place();
    await openSearch();
    await click(plus(1));
    await click(tiles()[1]!);
    expect(screen.queryByRole('menu')).toBeNull();
    const item = saved().find((i) => i.id === vid(2).id);
    expect(item?.label).toBe('Clip 2');
    expect(item?.seconds).toBe(200);
    expect(item?.views).toBe(3000);
    expect(usePins.getState().places[1]).toBe(KEY2);
  });

  it('a filled place is replaced at once, and the saved item it held stays in the list', async () => {
    usePins.setState({ places: [NIGHT, null, null] });
    place();
    await openSearch();
    await click(plus(1));
    await click(tiles()[0]!);
    expect(usePins.getState().places[0]).toBe(KEY2);
    expect(saved().some((i) => `video:${i.id}` === NIGHT)).toBe(true);
  });

  it('a video already saved is only pinned: the list does not grow', async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: vid(2).id, label: 'My own name' }]));
    resetWatch();
    place();
    await openSearch();
    await click(plus(1));
    await click(tiles()[2]!);
    expect(saved()).toHaveLength(1);
    expect(saved()[0]!.label).toBe('My own name');
    expect(usePins.getState().places[2]).toBe(KEY2);
  });

  it('a full list pins it as a library pin anyway and shows the full error with Pinned only.', async () => {
    const many = Array.from({ length: MAX_SAVED }, (_, n) => ({ kind: 'video', id: `full${String(n).padStart(7, '0')}`, label: `Saved ${n}` }));
    localStorage.setItem(SAVED_KEY, JSON.stringify(many));
    resetWatch();
    expect(saved()).toHaveLength(MAX_SAVED);
    place();
    await openSearch();
    await click(plus(1));
    await click(tiles()[0]!);
    const pin = usePins.getState().places[0];
    expect(pin).toMatchObject({ kind: 'video', id: vid(2).id, name: 'Clip 2' });
    expect(saved()).toHaveLength(MAX_SAVED);
    expect(screen.getByRole('alert').textContent).toBe('The list is full (200). Remove one first. Pinned only.');
    expect(screen.queryByRole('menu')).not.toBeNull();
  });

  it('the arrow keys move across the tiles and down into the rows, and back up to the tile left', async () => {
    place();
    await openSearch();
    await click(plus(1));
    const key = (k: string) => act(async () => void fireEvent.keyDown(document.activeElement!, { key: k }));
    expect(document.activeElement).toBe(tiles()[0]);
    await key('ArrowRight');
    expect(document.activeElement).toBe(tiles()[1]);
    await key('ArrowRight');
    await key('ArrowRight');
    expect(document.activeElement).toBe(tiles()[0]);
    await key('ArrowLeft');
    expect(document.activeElement).toBe(tiles()[2]);
    await key('ArrowDown');
    expect(document.activeElement?.classList.contains('w-pop-row')).toBe(true);
    await key('ArrowUp');
    expect(document.activeElement).toBe(tiles()[2]);
  });
});
describe('the right-click menu on a search row', () => {

  it('the ContextMenu key opens Play, Save to Watch list, Add to a playlist, Open on YouTube, then Pin to the left', async () => {
    place();
    await openSearch();
    await act(async () => void fireEvent.keyDown(rowOf(1), { key: 'ContextMenu' }));
    expect(labels()).toEqual(['Play', 'Save to Watch list', 'Add to a playlist', 'Open on YouTube', 'Pin to the left']);
  });

  it('right-click opens the same menu; Save toggles the video in the Watch list', async () => {
    place();
    await openSearch();
    await act(async () => void fireEvent.contextMenu(rowOf(1)));
    expect(labels()).toHaveLength(5);
    await click(within(screen.getByRole('menu')).getByText('Save to Watch list'));
    expect(saved().some((i) => i.id === vid(2).id)).toBe(true);
    await act(async () => void fireEvent.contextMenu(rowOf(1)));
    await click(within(screen.getByRole('menu')).getByText('Save to Watch list'));
    expect(saved().some((i) => i.id === vid(2).id)).toBe(false);
  });

  it('Add to a playlist hands over to the add menu, with the pin tiles', async () => {
    place();
    await openSearch();
    await act(async () => void fireEvent.contextMenu(rowOf(1)));
    await click(within(screen.getByRole('menu')).getByText('Add to a playlist'));
    expect(screen.getByRole('menu', { name: 'Add this video to a playlist' })).not.toBeNull();
    expect(tiles()).toHaveLength(3);
  });

  it('the chooser pins the video and saves it too', async () => {
    place();
    await openSearch();
    await act(async () => void fireEvent.contextMenu(rowOf(1)));
    await click(within(screen.getByRole('menu')).getByText('Pin to the left'));
    const chooser = [...screen.getByRole('menu').querySelectorAll('[role="menuitem"]')];
    expect(chooser).toHaveLength(3);
    await click(chooser[1]!);
    expect(usePins.getState().places[1]).toBe(KEY2);
    expect(saved().find((i) => i.id === vid(2).id)?.label).toBe('Clip 2');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Escape on the row while the menu is open leaves the search open; with no menu it closes the search', async () => {
    place();
    await openSearch();
    await act(async () => void fireEvent.contextMenu(rowOf(1)));
    expect(screen.queryByRole('menu')).not.toBeNull();
    await act(async () => void fireEvent.keyDown(rowOf(1), { key: 'Escape' }));
    expect(document.querySelector('.ws')).not.toBeNull();
    closeLibraryMenu();
    await act(async () => void fireEvent.keyDown(rowOf(1), { key: 'Escape' }));
    expect(document.querySelector('.ws')).toBeNull();
  });

  it('during a call a result that is not playing stays reachable: the ContextMenu key opens its menu, and a click does not play it', async () => {
    place();
    await openSearch();
    useSignalStore.setState({ call: {} as never });
    await flush();
    const row = rowOf(1);
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect((row as HTMLButtonElement).disabled).toBe(false);
    const playing = useWatchStore.getState().playing;
    await click(row);
    expect(useWatchStore.getState().playing).toBe(playing);
    await act(async () => void fireEvent.keyDown(row, { key: 'ContextMenu' }));
    expect(labels()).toHaveLength(5);
  });

  describe('a full Watch list', () => {
    const fill = () => {
      const many = Array.from({ length: MAX_SAVED }, (_, n) => ({ kind: 'video', id: `full${String(n).padStart(7, '0')}`, label: `Saved ${n}` }));
      localStorage.setItem(SAVED_KEY, JSON.stringify(many));
      resetWatch();
    };

    it('the Save to Watch list row is dimmed with the full-list tip and does nothing', async () => {
      fill();
      place();
      await openSearch();
      await act(async () => void fireEvent.contextMenu(rowOf(1)));
      const row = within(screen.getByRole('menu')).getByText('Save to Watch list').closest('button')!;
      expect(row.getAttribute('aria-disabled')).toBe('true');
      await click(row);
      expect(saved()).toHaveLength(MAX_SAVED);
      expect(screen.queryByRole('menu')).not.toBeNull();
    });

    it('the chooser pins it as a library pin and shows the error note', async () => {
      fill();
      place();
      await openSearch();
      await act(async () => void fireEvent.contextMenu(rowOf(1)));
      await click(within(screen.getByRole('menu')).getByText('Pin to the left'));
      await click([...screen.getByRole('menu').querySelectorAll('[role="menuitem"]')][0]!);
      expect(usePins.getState().places[0]).toMatchObject({ kind: 'video', id: vid(2).id, name: 'Clip 2' });
      expect(saved()).toHaveLength(MAX_SAVED);
      expect(screen.getByRole('status').textContent).toBe('The list is full (200). Remove one first. Pinned only.');
      expect(screen.queryByRole('menu')).not.toBeNull();
    });
  });

  describe('a video saved from a /live/ link', () => {
    const LIVE = `live:${vid(2).id}`;
    beforeEach(() => {
      localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'live', id: vid(2).id, label: 'Live one' }]));
      resetWatch();
    });

    it('a tile pins the live key and saves nothing new', async () => {
      place();
      await openSearch();
      await click(plus(1));
      await click(tiles()[0]!);
      expect(saved()).toHaveLength(1);
      expect(usePins.getState().places[0]).toBe(LIVE);
    });

    it('the right-click Save row shows it saved and a click takes the live item out', async () => {
      place();
      await openSearch();
      await act(async () => void fireEvent.contextMenu(rowOf(1)));
      await click(within(screen.getByRole('menu')).getByText('Save to Watch list'));
      expect(saved()).toHaveLength(0);
    });
  });
});
