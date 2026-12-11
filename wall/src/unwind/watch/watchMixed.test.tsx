import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { youtube, type YtChannel, type YtFoundPlaylist, type YtMixedSearch, type YtVideo } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetYoutubeStatus } from '../ytmusic/status';
import { useToolsStore } from '../../tools/store';
import { WatchCard } from './WatchCard';
import { channelFacts } from './WatchSearch';
import { closeWatchSearch, keepMixed, loadSort, loadView, useWatchSearch } from './searchStore';
import { MAX_SAVED, SAVED_KEY } from './saved';
import { useSearchHistory } from './searchHistory';
import { resetWatch, useWatchStore } from './store';

vi.setConfig({ testTimeout: 20_000 });

const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const vid = (n: number): YtVideo => ({ id: String(n).padStart(11, 'v'), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 100 * n, thumb: null, playable: 'yes', views: 1000 });
const list = (n: number, extra: Partial<YtFoundPlaylist> = {}): YtFoundPlaylist => ({ id: `PLfoundplaylist${n}`, title: `List ${n}`, count: 10 + n, thumb: null, channel: `Maker ${n}`, channelId: CH, ...extra });
const CHANNEL: YtChannel = { id: CH, title: 'Lofi Harbor', pic: null, subscribers: 1_200_000, videos: 340 };
const answer = (extra: Partial<YtMixedSearch> = {}): YtMixedSearch => ({ channel: CHANNEL, playlists: [list(1), list(2), list(3), list(4)], videos: [vid(1), vid(2), vid(3)], searchesLeft: 19, ...extra });

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};
const click = async (el: Element) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const makeMixed = () => vi.fn((_args?: unknown): YtMixedSearch => answer());
let mixed: ReturnType<typeof makeMixed>;
const search = async (words = 'lofi beats') => {
  render(
    <>
      <WatchCard />
      <HoverTipLayer />
    </>,
  );
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Search or paste a link'), { target: { value: words } });
  });
  await click(document.querySelector('.w-add')!);
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]));
  resetWatch();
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

describe('the mixed answer as the results keep it', () => {
  it('keeps good ids and drops what could not be played, followed or opened', () => {
    const kept = keepMixed({
      channel: { ...CHANNEL, pic: 'https://evil.example/p.jpg' },
      playlists: [list(1, { id: 'PLshort' }), list(2, { count: 0 }), list(3), list(3), list(4, { channelId: 'UCbad' }), list(5), list(6), list(7)],
      videos: [vid(1), { ...vid(2), id: 'bad id' }, vid(3)],
      searchesLeft: 3,
    });
    expect(kept.channel).toEqual({ ...CHANNEL, pic: null });
    expect(kept.playlists.map((p) => p.id)).toEqual(['PLfoundplaylist3', 'PLfoundplaylist4', 'PLfoundplaylist5', 'PLfoundplaylist6']);
    expect(kept.playlists[1]!.channelId).toBeNull();
    expect(kept.videos.map((v) => v.id)).toEqual([vid(1).id, vid(3).id]);
    expect(keepMixed({ ...answer(), channel: { ...CHANNEL, id: 'UCaaaa/../aaaaaaaaaaaaaaa' } }).channel).toBeNull();
    expect(keepMixed({ ...answer(), channel: { ...CHANNEL, title: '   ' } }).channel).toBeNull();
    expect(keepMixed(null)).toEqual({ videos: [], channel: null, playlists: [] });
  });

  it('writes the channel line, leaving out a hidden count', () => {
    expect(channelFacts(CHANNEL)).toBe('Channel · 1.2M subscribers · 340 videos');
    expect(channelFacts({ subscribers: null, videos: 1 })).toBe('Channel · 1 video');
    expect(channelFacts({ subscribers: 1, videos: null })).toBe('Channel · 1 subscriber');
  });

  it('sends the words to the mixed search command only', async () => {
    await youtube.searchMixed('lofi beats');
    expect(mixed).toHaveBeenCalledWith({ query: 'lofi beats' });
  });
});

describe('the mixed results', () => {
  it('shows the words, the channel card, two playlists and the videos, with the sort on the VIDEOS row', async () => {
    await search();
    expect(mixed).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Results for “lofi beats”')).toBeTruthy();
    expect(document.querySelector('.wsc-name')?.textContent).toBe('Lofi Harbor');
    expect(document.querySelector('.wsc-facts')?.textContent?.replace(/\u00a0/g, ' ')).toBe('Channel · 1.2M subscribers · 340 videos');
    expect(document.querySelector('.wsc .w-chinit')?.textContent).toBe('LH');
    expect([...document.querySelectorAll('.wsp-title')].map((e) => e.textContent)).toEqual(['List 1', 'List 2']);
    expect(document.querySelector('.wsp-count')?.textContent).toBe('11videos');
    expect(document.querySelectorAll('.ws-item')).toHaveLength(3);
    const head = document.querySelector('.ws-head')!;
    expect(head.querySelector('.ws-h')?.textContent).toBe('Videos');
    expect(head.querySelector('.mu-sort')).toBeTruthy();
    expect(head.querySelector('.ws-seg')).toBeTruthy();
    expect(document.querySelector('.ws-bar .mu-sort')).toBeNull();
    expect(document.querySelectorAll('button button')).toHaveLength(0);
  });

  it('Follow saves the channel with its name, reads Following, and a second tap stops following', async () => {
    await search();
    const follow = () => document.querySelector('.wsc-follow') as HTMLButtonElement;
    expect(follow().textContent).toBe('Follow');
    expect(follow().getAttribute('aria-pressed')).toBe('false');
    await click(follow());
    expect(useWatchStore.getState().saved.find((i) => i.kind === 'channel')).toMatchObject({ kind: 'channel', id: CH, label: 'Lofi Harbor' });
    expect(follow().textContent).toBe('Following');
    expect(follow().getAttribute('aria-pressed')).toBe('true');
    expect(follow().getAttribute('aria-label')).toBe('Following Lofi Harbor');
    await click(follow());
    expect(useWatchStore.getState().saved.some((i) => i.kind === 'channel')).toBe(false);
    expect(follow().textContent).toBe('Follow');
  });

  it('says why when the list is full and Follow cannot save', async () => {
    const full = Array.from({ length: MAX_SAVED }, (_, i) => ({ kind: 'video', id: `vid${String(i).padStart(8, '0')}`, label: `V ${i}` }));
    localStorage.setItem(SAVED_KEY, JSON.stringify(full));
    resetWatch();
    await search();
    await click(document.querySelector('.wsc-follow')!);
    expect(screen.getByRole('alert').textContent).toBe(`The list is full (${MAX_SAVED}). Remove one first.`);
    expect(document.querySelector('.wsc-follow')?.textContent).toBe('Follow');
  });

  it('a playlist tile plays the playlist on the wall', async () => {
    await search();
    await click(document.querySelectorAll('.wsp-play')[1]!);
    expect(useWatchStore.getState().playing).toMatchObject({ kind: 'playlist', id: 'PLfoundplaylist2', label: 'List 2' });
    expect(document.querySelectorAll('.wsp-item')[1]!.classList.contains('on')).toBe(true);
  });

  it('a playlist waits while a call is on', async () => {
    useSignalStore.setState({ call: { id: 'c' } as never });
    await search();
    const tile = document.querySelectorAll('.wsp-play')[0]!;
    expect(tile.getAttribute('aria-disabled')).toBe('true');
    await click(tile);
    expect(useWatchStore.getState().playing).toBeNull();
  });

  it('hides a section with nothing found', async () => {
    mixed.mockImplementation(() => answer({ channel: null, playlists: [] }));
    await search();
    expect(document.querySelector('.wsc')).toBeNull();
    expect(document.querySelector('.wsp-grid')).toBeNull();
    expect(screen.queryByText('Playlists')).toBeNull();
    expect(document.querySelectorAll('.ws-item')).toHaveLength(3);
  });

  it('keeps the channel and playlists when no video plays here, and says so in the VIDEOS section', async () => {
    mixed.mockImplementation(() => answer({ videos: [] }));
    await search();
    expect(document.querySelector('.wsc')).toBeTruthy();
    expect(document.querySelectorAll('.wsp-item')).toHaveLength(2);
    expect(screen.getByText('No videos that play here. Try other words.')).toBeTruthy();
  });

  it('counts the channel and the playlists in the Searched history, so a channel-only answer is not 0 results', async () => {
    mixed.mockImplementation(() => answer({ videos: [], playlists: [list(1)] }));
    await search('only a channel');
    expect(useSearchHistory.getState().items[0]).toMatchObject({ results: 2 });
  });

  it('says nothing was found when every section is empty', async () => {
    mixed.mockImplementation(() => answer({ channel: null, playlists: [], videos: [] }));
    await search();
    expect(screen.getByText('Nothing found. Try other words.')).toBeTruthy();
    expect(document.querySelector('.ws-head')).toBeNull();
  });

  it('goes through the controls in order: Follow, the playlists, the sort and view, then each video and its plus', async () => {
    await search();
    const order = [...document.querySelectorAll<HTMLElement>('.ws-scroll button')].map((b) => (b.closest('.ws-seg') ? 'view' : b.className.split(' ')[0]));
    expect(order.slice(0, 7)).toEqual(['wsc-follow', 'wsp-play', 'wsp-play', 'mu-sort', 'view', 'view', 'ws-play']);
    expect(order[7]).toBe('ws-add');
  });
});
