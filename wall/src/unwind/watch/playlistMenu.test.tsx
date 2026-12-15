import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtChannel, YtFoundPlaylist, YtMixedSearch, YtVideo } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { useToolsStore } from '../../tools/store';
import { resetYoutubeStatus } from '../ytmusic/status';
import { resetChannelOf } from './channelOf';
import { usePins } from './pins';
import { ADD_ERRORS, MAX_SAVED, SAVED_KEY } from './saved';
import { savePlaylist } from './searchPin';
import { closeWatchSearch, loadSort, loadView, useWatchSearch } from './searchStore';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const ART = 'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg';
const vid = (n: number): YtVideo => ({ id: String(n).padStart(11, 'v'), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 100 * n, thumb: null, playable: 'yes', views: 1000 });
const list = (n: number, extra: Partial<YtFoundPlaylist> = {}): YtFoundPlaylist => ({ id: `PLfoundplaylist${n}`, title: `List ${n}`, count: 10 + n, thumb: null, channel: `Maker ${n}`, channelId: CH, ...extra });
const CHANNEL: YtChannel = { id: CH, title: 'Lofi Harbor', pic: null, subscribers: 1_200_000, videos: 340 };
const answer = (): YtMixedSearch => ({ channel: CHANNEL, playlists: [list(1, { thumb: ART }), list(2)], videos: [vid(1), vid(2)], searchesLeft: 19 });
const KEY1 = 'playlist:PLfoundplaylist1';

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};
const settle = async (n = 4) => {
  for (let i = 0; i < n; i++) await flush();
};
const click = async (el: Element) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const key = async (el: Element, k: string) => {
  await act(async () => {
    fireEvent.keyDown(el, { key: k });
  });
  await flush();
};
const search = async () => {
  render(
    <>
      <WatchCard />
      <HoverTipLayer />
    </>,
  );
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Search or paste a link'), { target: { value: 'lofi beats' } });
  });
  await click(document.querySelector('.w-add')!);
};
const plus = (n = 0) => document.querySelectorAll<HTMLElement>('.wsp-add')[n]!;
const menu = () => document.querySelector<HTMLElement>('.wpm');
const rows = () => [...menu()!.querySelectorAll<HTMLElement>('.wpm-row')];
const note = (n: number) => rows()[n]!.querySelector('.wpm-text span')!.textContent;
const tiles = () => [...menu()!.querySelectorAll<HTMLElement>('.w-pin-tile')];
const saved = () => useWatchStore.getState().saved;
const places = () => usePins.getState().places;
const makeMixed = () => vi.fn((_args?: unknown): YtMixedSearch => answer());
let mixed: ReturnType<typeof makeMixed>;

beforeEach(() => {
  // YouTube Music's shelf asks beside every search: an empty answer keeps these tests on the Data API results.
  mocks.set('wall2_ytmusic_search', () => ({ items: [], state: 'ok', left: 57 }));
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]));
  resetWatch();
  usePins.setState({ places: [null, null, null] });
  closeWatchSearch();
  useWatchSearch.setState({ view: loadView(), sort: loadSort() });
  resetYoutubeStatus();
  useToolsStore.setState({ open: false });
  useSignalStore.setState({ call: null });
  mixed = makeMixed();
  mocks.set('wall2_youtube_search_mixed', mixed);
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 19 }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
  resetTip();
  localStorage.clear();
  closeWatchSearch();
});

describe('the plus on a found playlist tile', () => {
  it('is named for the playlist and opens a menu of Save, Pin and Open with the focus on Save', async () => {
    await search();
    expect(plus().getAttribute('aria-label')).toBe('Save or pin the playlist List 1');
    expect(plus().getAttribute('aria-haspopup')).toBe('menu');
    expect(plus().getAttribute('aria-expanded')).toBe('false');
    // The plus sits beside the tile's play button, never inside it.
    expect(plus().closest('button')).toBe(plus());
    expect(plus().parentElement!.closest('button')).toBeNull();
    await click(plus());
    expect(screen.getByRole('menu', { name: 'Save or pin the playlist List 1' })).toBe(menu());
    expect(plus().getAttribute('aria-expanded')).toBe('true');
    expect(rows().map((r) => r.querySelector('b')!.textContent)).toEqual(['Save to Watch list', 'Pin under the clock', 'Open in Firefox']);
    expect(note(0)).toBe('The whole playlist, one row. Keeps up when the channel adds videos.');
    expect(document.activeElement).toBe(rows()[0]);
    expect(menu()!.querySelector('button button')).toBeNull();
  });

  it('saves the playlist as one row with its title, shows the check, and a second tap takes it out', async () => {
    await search();
    await click(plus());
    await click(rows()[0]!);
    expect(saved().find((i) => i.kind === 'playlist')).toMatchObject({ kind: 'playlist', id: 'PLfoundplaylist1', label: 'List 1' });
    expect(saved()).toHaveLength(2);
    expect(rows()[0]!.classList.contains('has')).toBe(true);
    expect(rows()[0]!.querySelector('.w-pop-check')).toBeTruthy();
    expect(note(0)).toBe('In the Watch list. Tap again to take it out.');
    // The menu stays open after Save, and no quota was spent: the one search is the only YouTube call.
    expect(menu()).toBeTruthy();
    expect(mixed).toHaveBeenCalledTimes(1);
    await click(rows()[0]!);
    expect(saved().some((i) => i.kind === 'playlist')).toBe(false);
    expect(rows()[0]!.querySelector('.w-pop-check')).toBeNull();
  });

  it('never saves the same playlist twice: a saved one opens checked, and saving it again is refused', async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'playlist', id: 'PLfoundplaylist1', label: 'Mine' }]));
    resetWatch();
    await search();
    await click(plus());
    expect(note(0)).toBe('In the Watch list. Tap again to take it out.');
    expect(savePlaylist('PLfoundplaylist1', 'List 1')).toBe(ADD_ERRORS.dup);
    expect(saved()).toEqual([expect.objectContaining({ kind: 'playlist', id: 'PLfoundplaylist1', label: 'Mine' })]);
  });

  it('pins it to the first empty place, keeps it in the Watch list, and stays open on the check', async () => {
    usePins.setState({ places: ['video:Ab3dEfGh1jK', null, null] });
    await search();
    await click(plus());
    expect(note(1)).toBe('One tap to play it from any screen.');
    await click(rows()[1]!);
    expect(places()).toEqual(['video:Ab3dEfGh1jK', KEY1, null]);
    expect(saved().some((i) => i.kind === 'playlist' && i.id === 'PLfoundplaylist1')).toBe(true);
    expect(menu()).toBeTruthy();
    expect(note(1)).toBe('In Pin 2. Tap again to unpin.');
    expect(rows()[1]!.querySelector('.w-pop-check')).toBeTruthy();
    // A tap unpins it (the saved row stays).
    await click(rows()[1]!);
    expect(places()).toEqual(['video:Ab3dEfGh1jK', null, null]);
    expect(saved().some((i) => i.kind === 'playlist')).toBe(true);
  });

  it('with all three pins taken it asks which to replace; Escape backs out of the choice, then a tile replaces that pin', async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify([
      { kind: 'video', id: 'Ab3dEfGh1jK', label: 'One' },
      { kind: 'video', id: 'Bb3dEfGh1jK', label: 'Two' },
      { kind: 'video', id: 'Cb3dEfGh1jK', label: 'Three' },
    ]));
    resetWatch();
    usePins.setState({ places: ['video:Ab3dEfGh1jK', 'video:Bb3dEfGh1jK', 'video:Cb3dEfGh1jK'] });
    await search();
    await click(plus());
    await click(rows()[1]!);
    expect(tiles().map((t) => t.getAttribute('aria-label'))).toHaveLength(3);
    expect(note(1)).toBe('All three pins are taken. Pick one to replace.');
    expect(document.activeElement).toBe(tiles()[0]);
    await key(menu()!, 'Escape');
    expect(menu()).toBeTruthy();
    expect(tiles()).toHaveLength(0);
    expect(document.activeElement).toBe(rows()[1]);
    await click(rows()[1]!);
    await click(tiles()[1]!);
    expect(places()).toEqual(['video:Ab3dEfGh1jK', KEY1, 'video:Cb3dEfGh1jK']);
    // The pick closes the chooser and the menu stays on the check, with the focus back on the Pin row.
    expect(tiles()).toHaveLength(0);
    expect(note(1)).toBe('In Pin 2. Tap again to unpin.');
    expect(document.activeElement).toBe(rows()[1]);
  });

  it('unsaving a pinned playlist takes its pin too, and a pin key left without its saved item is not a pin', async () => {
    await search();
    await click(plus());
    await click(rows()[1]!);
    expect(places()[0]).toBe(KEY1);
    await click(rows()[0]!);
    expect(saved().some((i) => i.kind === 'playlist')).toBe(false);
    expect(places()).toEqual([null, null, null]);
    expect(note(1)).toBe('One tap to play it from any screen.');
    // A key left behind by an unsave elsewhere draws nothing: the menu says not pinned, and one tap pins it there again.
    await click(rows()[1]!);
    act(() => useWatchStore.getState().unsave(KEY1));
    expect(places()[0]).toBe(KEY1);
    await key(menu()!, 'Escape');
    await click(plus());
    expect(note(1)).toBe('One tap to play it from any screen.');
    expect(rows()[1]!.querySelector('.w-pop-check')).toBeNull();
    await click(rows()[1]!);
    expect(places()[0]).toBe(KEY1);
    expect(saved().some((i) => i.kind === 'playlist' && i.id === 'PLfoundplaylist1')).toBe(true);
    expect(note(1)).toBe('In Pin 1. Tap again to unpin.');
  });

  it('names the saved playlist with its found title as a found name, leaving an open name field alone; a typed name wins', async () => {
    useWatchStore.getState().setEditing('video:Ab3dEfGh1jK');
    await search();
    await click(plus());
    await click(rows()[0]!);
    const item = saved().find((i) => i.kind === 'playlist')!;
    expect(item.label).toBe('List 1');
    expect(item.named).toBeUndefined();
    expect(useWatchStore.getState().editing).toBe('video:Ab3dEfGh1jK');
    act(() => useWatchStore.getState().rename(KEY1, 'Mine'));
    act(() => useWatchStore.getState().fillPlaylistName(KEY1, 'List 1 again'));
    expect(saved().find((i) => i.kind === 'playlist')!.label).toBe('Mine');
  });

  it('closes when a new search answers, so the same playlist coming back never reopens it', async () => {
    await search();
    await click(plus());
    expect(menu()).toBeTruthy();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Search or paste a link'), { target: { value: 'lofi beats two' } });
    });
    await click(document.querySelector('.w-add')!);
    await settle();
    expect(mixed).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.wsp-add')).toBeTruthy();
    expect(menu()).toBeNull();
  });

  it('a full Watch list pins it as a library playlist pin with its cover anyway and says Pinned only.', async () => {
    const many = Array.from({ length: MAX_SAVED }, (_, n) => ({ kind: 'video', id: `full${String(n).padStart(7, '0')}`, label: `Saved ${n}` }));
    localStorage.setItem(SAVED_KEY, JSON.stringify(many));
    resetWatch();
    await search();
    await click(plus());
    await click(rows()[1]!);
    expect(places()[0]).toEqual({ kind: 'playlist', id: 'PLfoundplaylist1', name: 'List 1', art: ART });
    expect(saved()).toHaveLength(MAX_SAVED);
    // The pin went through: a status line, not an error, and the menu stays on its check as after any pin.
    const status = menu()!.querySelector('.wpm-note')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe(`${ADD_ERRORS.full} Pinned only.`);
    expect(menu()!.querySelector('[role="alert"]')).toBeNull();
    expect(note(1)).toBe('In Pin 1. Tap again to unpin.');
    // Save says the list is full and changes nothing.
    await click(rows()[0]!);
    expect(screen.getByRole('alert').textContent).toBe(ADD_ERRORS.full);
    expect(saved()).toHaveLength(MAX_SAVED);
  });

  it('opens the playlist page in Firefox and closes; a failure keeps the menu open with a line', async () => {
    const open = vi.fn((_args?: unknown) => null);
    mocks.set('wall2_watch_open', open);
    await search();
    await click(plus(1));
    await click(rows()[2]!);
    expect(open).toHaveBeenCalledWith({ kind: 'playlist', id: 'PLfoundplaylist2' });
    expect(menu()).toBeNull();
    mocks.set('wall2_watch_open', () => {
      throw new Error('no browser');
    });
    await click(plus(1));
    await click(rows()[2]!);
    expect(menu()).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Could not open the browser');
  });

  it('moves with the arrow keys, and Escape closes it with the focus back on the plus and the results still open', async () => {
    await search();
    await click(plus());
    await key(menu()!, 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    await key(menu()!, 'ArrowUp');
    await key(menu()!, 'ArrowUp');
    expect(document.activeElement).toBe(rows()[2]);
    await key(menu()!, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());
    expect(document.querySelector('.ws')).toBeTruthy();
    expect(plus().getAttribute('aria-expanded')).toBe('false');
  });
});

describe('the plus on a channel page playlist row', () => {
  beforeEach(() => {
    resetChannelOf();
    mocks.set('wall2_youtube_channel_feeds', (args?: unknown) => [{ id: (args as { ids: string[] }).ids[0], name: 'Lofi Harbor', stale: false, uploads: [] }]);
    mocks.set('wall2_youtube_channel_info', (args?: unknown) => ({ id: (args as { id: string }).id, title: 'Lofi Harbor', pic: null, subscribers: 1_200_000, videos: 340 }));
    mocks.set('wall2_youtube_channel_playlists', () => ({ items: [{ id: 'PLchannellist0001', title: 'Harbor nights', count: 41, thumb: null }, { id: 'PLchannellist0002', title: 'Ferry rides', count: 22, thumb: null }], total: 2 }));
  });
  const openLists = async () => {
    await search();
    await click(document.querySelector('.wsc-open')!);
    await settle();
    await click(document.querySelector('#wcp-tab-playlists')!);
    await settle();
  };
  const rowPlus = (n = 0) => document.querySelectorAll<HTMLElement>('.wcp-add')[n]!;

  it('opens the same menu, saves the row with its title, and Escape gives the focus back with the page still open', async () => {
    await openLists();
    expect(rowPlus().getAttribute('aria-label')).toBe('Save or pin the playlist Harbor nights');
    expect(rowPlus().parentElement!.closest('button')).toBeNull();
    await click(rowPlus());
    expect(screen.getByRole('menu', { name: 'Save or pin the playlist Harbor nights' })).toBe(menu());
    await click(rows()[0]!);
    expect(saved().find((i) => i.kind === 'playlist')).toMatchObject({ id: 'PLchannellist0001', label: 'Harbor nights' });
    await key(menu()!, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(rowPlus());
    expect(document.querySelector('.wcp')).toBeTruthy();
  });

  it('closes when the tab changes', async () => {
    await openLists();
    await click(rowPlus(1));
    expect(menu()).toBeTruthy();
    await click(document.querySelector('#wcp-tab-uploads')!);
    expect(menu()).toBeNull();
  });
});
