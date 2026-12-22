import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtFoundPlaylist, YtMixedSearch, YtVideo } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { TALL_OPEN_MS } from '../spotify/model';
import { resetYoutubeStatus } from '../ytmusic/status';
import { useYtmSearch } from '../ytmusic/ytmSearchStore';
import { resetHistory, type HistoryEntry } from './history';
import { LibraryMenuLayer } from './LibraryMenu';
import { closeLibraryMenu } from './libraryMenuModel';
import { resetListView } from './listViewStore';
import { resetOwnLists } from './ownLists';
import { SAVED_KEY, type SavedItem } from './saved';
import { useSearchHistory } from './searchHistory';
import { closeWatchSearch, useWatchSearch } from './searchStore';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const SAVED: SavedItem[] = Array.from({ length: 6 }, (_, i): SavedItem => ({ kind: 'video', id: `Abcdefghi0${i}`, label: `Night set ${i}`, seconds: 60 * (i + 1), tags: i < 2 ? ['lofi'] : [] }));
const vid = (n: number): YtVideo => ({ id: String(n).padStart(11, 'v'), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 100 * n, thumb: null, playable: 'yes', views: 1000 * n }) as YtVideo;
const LIST: YtFoundPlaylist = { id: 'PLfoundplaylist1', title: 'List 1', count: 11, thumb: null, channel: 'Maker 1', channelId: CH };
const SONG = { id: 'PLytmusicplaylist1', title: 'Evening songs', kind: 'playlist', by: 'YouTube Music', count: 40, year: null, thumb: null };
const ANSWER: YtMixedSearch = { channel: null, playlists: [LIST], videos: [vid(1), vid(2), vid(3)], searchesLeft: 19 };
const played = (): HistoryEntry[] => [0, 1, 2].map((n) => ({ kind: 'video', id: vid(n + 1).id, label: `Played ${n}`, playedAt: Date.now() - n * 60_000 }));
const LINK = 'https://www.youtube.com/watch?v=Newvideo001';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const lib = () => document.querySelector<HTMLElement>('.lib');
const $ = (s: string) => lib()!.querySelector<HTMLElement>(s);
const field = () => $('.lib-filter') as HTMLInputElement;
const cardBox = () => document.querySelector<HTMLInputElement>('.w-card input[aria-label="Search or paste a link"]')!;
const type = async (el: HTMLInputElement, text: string) => {
  await act(async () => void fireEvent.change(el, { target: { value: text } }));
  await flush();
};
const send = async (el: HTMLInputElement) => {
  await act(async () => void fireEvent.submit(el.closest('form')!));
  await flush();
};
const show = async () => {
  render(
    <>
      <WatchCard />
      <HoverTipLayer />
      <LibraryMenuLayer />
    </>,
  );
  await act(async () => void fireEvent.pointerEnter(document.querySelector('.w-card')!));
  await flush(TALL_OPEN_MS + 50);
};
const openLib = () => click(document.querySelector('.w-openlib'));
const inLib = async (words?: string) => {
  await show();
  await openLib();
  if (!words) return;
  await type(field(), words);
  await send(field());
};
const pills = () => [...lib()!.querySelectorAll('.lib-pill')].map((p) => p.textContent);
const saved = (id: string) => useWatchStore.getState().saved.some((i) => i.id === id);

let resolve: (c: unknown) => void;
let refuse: (e: unknown) => void;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify(SAVED));
  resetWatch();
  resetListView();
  closeWatchSearch();
  resetYoutubeStatus();
  useYtmSearch.setState({ health: null, healthAt: 0, results: {} });
  resetHistory([]);
  useSearchHistory.setState({ items: [] });
  useWatchSearch.setState({ sort: 'best' });
  useSignalStore.setState({ call: null });
  useWatchStore.getState().setTab('watch');
  mocks.set('wall2_youtube_search_mixed', () => ANSWER);
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 19 }));
  mocks.set('wall2_ytmusic_search', () => ({ items: [SONG], state: 'ok', left: 57 }));
  mocks.set('wall2_youtube_channel_resolve', () => new Promise((yes, no) => ((resolve = yes), (refuse = no))));
});
afterEach(() => {
  closeLibraryMenu();
  cleanup();
  closeWatchSearch();
  resetOwnLists();
  vi.useRealTimers();
  mocks.clear();
  resetTip();
  localStorage.clear();
  resetListView();
});

describe('A: a name still being looked up', () => {
  const answer = async () => {
    await act(async () => resolve({ id: CH, title: 'Mira Vale', pic: null }));
    await flush();
  };
  for (const where of ['the Library', 'the card'] as const) {
    const start = async () => {
      if (where === 'the Library') await inLib();
      else await show();
      const box = where === 'the Library' ? field : cardBox;
      await type(box(), 'youtube.com/@mira.vale');
      await send(box());
      return box;
    };
    it(`leaves a newer search and its words alone, and still saves the channel, in ${where}`, async () => {
      const box = await start();
      await type(box(), 'night');
      await send(box());
      await answer();
      expect(saved(CH)).toBe(true);
      expect(box().value).toBe('night');
      expect(useWatchSearch.getState()).toMatchObject({ open: true, query: 'night' });
    });
    it(`takes an older refusal away when the name is tried again, in ${where}`, async () => {
      const box = await start();
      await act(async () => refuse('not-found'));
      await flush();
      expect(document.querySelectorAll('.w-err').length).toBeGreaterThan(0);
      await send(box());
      await type(box(), 'nig');
      await answer();
      expect(document.querySelectorAll('.w-err')).toHaveLength(0);
    });
    it(`leaves words typed since alone, and a refusal then says nothing, in ${where}`, async () => {
      const box = await start();
      await type(box(), 'nig');
      await act(async () => refuse('not-found'));
      await flush();
      expect(box().value).toBe('nig');
      expect(document.querySelector('.w-err')).toBeNull();
    });
    it(`empties the box when nothing happened since, in ${where}`, async () => {
      const box = await start();
      await answer();
      expect(saved(CH)).toBe(true);
      expect(box().value).toBe('');
    });
  }
});

describe('B: the focus never falls out of the Library', () => {
  it('B: a focused control that leaves the page gives the focus to the panel, which still hears Escape', async () => {
    await inLib();
    const row = $('.lib-grid .w-play')!;
    act(() => row.focus());
    await act(async () => useWatchStore.getState().remove(`video:${SAVED.find((i) => row.getAttribute('aria-label')!.includes(i.label))!.id}`));
    await flush(100);
    expect(lib()!.contains(document.activeElement)).toBe(true);
    expect($('.lib-hist')).toBeNull();
    await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
    await flush();
    expect(lib()).toBeNull();
  });

  it('B1: Retry gives the focus to the search box, the history shut', async () => {
    mocks.set('wall2_youtube_search_mixed', () => Promise.reject('network'));
    await inLib('night');
    const retry = $('.yt-state .sp-btn')!;
    act(() => retry.focus());
    mocks.set('wall2_youtube_search_mixed', () => ANSWER);
    await click(retry);
    expect(document.activeElement).toBe(field());
    expect($('.lib-hist')).toBeNull();
    expect($('.lib-found')).not.toBeNull();
  });

  for (const [what, name] of [['a video', 'Save or pin Clip 3'], ['a playlist', 'Save or pin the playlist List 1']] as const)
    it(`B2: a scroll that shuts the menu of ${what} gives the focus to its plus, without scrolling`, async () => {
      await inLib('night');
      const plus = within(lib()!).getByLabelText(name);
      await click(plus);
      expect(document.activeElement!.closest('.w-pop')).not.toBeNull();
      const focus = vi.spyOn(plus, 'focus');
      await act(async () => void fireEvent.scroll($('.lib-grid')!));
      await flush();
      expect($('.w-pop')).toBeNull();
      expect(document.activeElement).toBe(plus);
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    });

  for (const where of ['the Library', 'the card'] as const)
    it(`B3: Remove from history gives the focus to the next row, else the one above, else the Played tab, in ${where}`, async () => {
      resetHistory(played());
      if (where === 'the Library') await inLib();
      else await show();
      await click(where === 'the Library' ? field() : cardBox());
      await click(document.getElementById('wh-tab-played'));
      const rows = () => [...document.querySelectorAll<HTMLElement>('.wh button.wh-play')];
      const remove = async (i: number) => {
        act(() => rows()[i]!.focus());
        await act(async () => void fireEvent.contextMenu(rows()[i]!));
        await click(within(screen.getByRole('menu')).getByText('Remove from history'));
        await flush(100);
      };
      expect(rows()).toHaveLength(3);
      await remove(1);
      expect(rows()).toHaveLength(2);
      expect(document.activeElement).toBe(rows()[1]);
      await remove(1);
      expect(document.activeElement).toBe(rows()[0]);
      await remove(0);
      expect(document.activeElement).toBe(document.getElementById('wh-tab-played'));
    });
});

describe('the results and the history', () => {
  it('C: the YouTube Music pill waits for its section', async () => {
    let done: (a: unknown) => void = () => undefined;
    mocks.set('wall2_youtube_search_mixed', () => new Promise((yes) => (done = yes)));
    await inLib('night');
    expect($('[data-sec="ytm"]')).toBeNull();
    expect(pills()).toEqual([]);
    await act(async () => done(ANSWER));
    await flush();
    expect($('[data-sec="ytm"]')).not.toBeNull();
    expect(pills()).toContain('1 YouTube Music');
  });

  it('D: an offer under the box stays when the empty box opens the history', async () => {
    await inLib(`${LINK}&list=PLofferedplaylist1`);
    expect($('.w-offer')).not.toBeNull();
    await click(field());
    expect($('.lib-drop > .lib-slip .w-offer')).not.toBeNull();
    expect($('.lib-drop > .lib-slip + .lib-hist')).not.toBeNull();
  });

  it('E: the Library opened and closed without a search leaves unsent words in the card; its own search shows there', async () => {
    await show();
    await type(cardBox(), 'night');
    await send(cardBox());
    await type(cardBox(), 'harbor');
    await openLib();
    await click($('.lib-close'));
    expect(lib()).toBeNull();
    expect(cardBox().value).toBe('harbor');
    await openLib();
    await type(field(), 'clip');
    await send(field());
    await click($('.lib-close'));
    expect(cardBox().value).toBe('clip');
  });

  it('F: a link saved in the Library opens the Library\'s own name field, and none in the card', async () => {
    await inLib(LINK);
    expect(saved('Newvideo001')).toBe(true);
    expect(useWatchStore.getState().editing).toBeNull();
    const name = lib()!.contains(document.activeElement) ? (document.activeElement as HTMLInputElement) : null;
    expect(name?.closest('.lib-grid')).toBeTruthy();
    // The title YouTube gives meanwhile is kept when the field closes untouched.
    await act(async () => void useWatchStore.getState().fillLabel('video:Newvideo001', 'Harbor lights'));
    await act(async () => void fireEvent.keyDown(name!, { key: 'Enter' }));
    await flush();
    expect(useWatchStore.getState().saved.find((i) => i.id === 'Newvideo001')!.label).toBe('Harbor lights');
    await click($('.lib-close'));
    expect(document.querySelectorAll('.w-card .w-list input')).toHaveLength(0);
  });

  it('F: no name field opens for a row that is not on show; the card keeps its own', async () => {
    await inLib();
    await click($('.lib-r[data-rail="tag:lofi"]'));
    await type(field(), LINK);
    await send(field());
    expect(saved('Newvideo001')).toBe(true);
    expect(useWatchStore.getState().editing).toBeNull();
    expect($('.lib-grid input')).toBeNull();
    await click($('.lib-close'));
    await type(cardBox(), 'https://www.youtube.com/watch?v=Newvideo002');
    await send(cardBox());
    expect(useWatchStore.getState().editing).toBe('video:Newvideo002');
  });

  it('G: the history opens on Searched each time', async () => {
    resetHistory(played());
    await inLib();
    const tab = () => $('.lib-hist [role="tab"][aria-selected="true"]')!.id;
    await click(field());
    await click(document.getElementById('wh-tab-played'));
    expect(tab()).toBe('wh-tab-played');
    await type(field(), 'n');
    await type(field(), '');
    await click(field());
    expect(tab()).toBe('wh-tab-searched');
  });

  it('H: a new view or a new order of the list lights the first pill again', async () => {
    await inLib('night');
    const lit = () => $('.lib-pill.on')!.textContent;
    const press = () => click([...lib()!.querySelectorAll('.lib-pill')].at(-1));
    await press();
    expect(lit()).toBe('1 YouTube Music');
    await click($('.lib-mode button:nth-child(1)'));
    expect(lit()).toBe('3 videos');
    await press();
    expect(lit()).toBe('1 YouTube Music');
    await click($('.w-sortchip'));
    await click([...lib()!.querySelectorAll('[role="option"]')].find((o) => o.textContent?.startsWith('Name')));
    expect(lit()).toBe('3 videos');
  });
});
