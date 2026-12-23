import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { useSignalStore } from '../../signals/store';
import { useToolsStore } from '../../tools/store';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { readYoutubeStatus, resetYoutubeStatus } from '../ytmusic/status';
import { MAX_VIDEOS, resetChannelBrowse, uploadsList, useChannelBrowse, type ChannelData, type ChanVideo, type VideoPages } from './channelBrowse';
import { coverLine, matchLine } from './ChannelVideos';
import { resetChannelOf } from './channelOf';
import { CHANNEL_VIEW_KEY, channelVideos, matchVideos, parseChannelView, resetChannelView, sortVideos } from './channelView';
import { resetListView, useListView } from './listViewStore';
import { SAVED_KEY } from './saved';
import { closeWatchSearch, openChannelPage, useWatchSearch } from './searchStore';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 30_000 });

const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CH_B = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const NOW = Date.UTC(2026, 10, 12, 6, 30);
const DAY = 86_400;
const LIST = 'PLchannellist0001';
const LIST_B = 'PLchannellist0002';
const vid = (n: number) => `upl${String(n).padStart(8, '0')}`;
const day = (n: number) => new Date(NOW - n * DAY * 1000).toISOString().slice(0, 10);

let total = 0;
let signedIn = true;
let reads: { list: string; token: string | null }[] = [];
/** Answers a page of 50; a test may put its own in front. */
let onItems: ((list: string, start: number) => unknown) | null = null;
const row = (n: number, extra = {}) => ({ id: vid(n), title: `Video ${n}`, channel: 'Lofi Harbor', channelId: CH, seconds: 60 + ((n * 37) % 500), views: (n * 7919) % 10_000, published: day(n), playable: 'yes', thumb: null, ...extra });
const pageOf = (list: string, start: number) => {
  const all = list === LIST ? 60 : list === LIST_B ? 3 : total;
  const from = list === LIST ? 1000 : list === LIST_B ? 2000 : 0;
  const end = Math.min(all, start + 50);
  return { items: Array.from({ length: Math.max(0, end - start) }, (_, i) => row(from + start + i)), next: end < all ? `p${end}` : null };
};
const uploadsReads = () => reads.filter((r) => r.list === uploadsList(CH));

const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
};
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const key = async (el: Element, k: string) => {
  await act(async () => void fireEvent.keyDown(el, { key: k }));
  await flush();
};
const $ = (s: string) => document.querySelector<HTMLElement>(s);
const texts = (s: string) => [...document.querySelectorAll(s)].map((e) => e.textContent);
const card = () => $('.w-card .wcp');
const panel = () => $('.lib .chp');
const box = () => $('.chp .lib-filter') as HTMLInputElement;
const type = async (text: string) => {
  await act(async () => void fireEvent.change(box(), { target: { value: text } }));
  await flush();
};
/** Scroll to `left` px over the foot of a list of rows of 80 px. */
const scrollTo = async (sel: string, left: number) => {
  const el = $(sel)!;
  Object.defineProperty(el, 'scrollHeight', { get: () => el.querySelectorAll('.wcp-item').length * 80, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true });
  el.scrollTop = el.scrollHeight - 400 - left;
  await act(async () => void fireEvent.scroll(el));
  await flush();
};
const openCard = async (id = CH) => {
  render(
    <>
      <WatchCard />
      <HoverTipLayer />
    </>,
  );
  await flush();
  act(() => void openChannelPage({ id, name: 'Lofi Harbor' }, 'nowplaying'));
  await flush();
};
const openPanel = async () => {
  await openCard();
  await click($('.w-card .w-openlib'));
};
const pickSort = async (where: string, label: string) => {
  await click($(`${where} .w-sortchip`));
  await click([...document.querySelectorAll('[role="option"], [role="menuitemradio"]')].find((o) => o.textContent!.includes(label)));
};
const rail = (name: string) => [...document.querySelectorAll('.chp .lib-r')].find((r) => r.textContent!.startsWith(name));

let feeds: ReturnType<typeof vi.fn>;
let info: ReturnType<typeof vi.fn>;
let lists: ReturnType<typeof vi.fn>;
let mixed: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]));
  resetWatch();
  resetChannelBrowse();
  resetChannelView();
  resetListView();
  resetChannelOf();
  closeWatchSearch();
  resetYoutubeStatus();
  useToolsStore.setState({ open: false });
  useSignalStore.setState({ call: null });
  total = 120;
  signedIn = true;
  reads = [];
  onItems = null;
  feeds = vi.fn((a: { ids: string[] }) => [{ id: a.ids[0], name: 'Feed name', stale: false, uploads: Array.from({ length: Math.min(15, total) }, (_, i) => ({ id: vid(i), title: `Video ${i}`, at: Math.floor(NOW / 1000) - i * DAY })) }]);
  info = vi.fn((a: { id: string }) => ({ id: a.id, title: 'Lofi Harbor', pic: null, subscribers: 1_200_000, videos: total }));
  lists = vi.fn(() => ({ items: [{ id: LIST, title: 'Harbor nights', count: 60, thumb: null }, { id: LIST_B, title: 'Ferry rides', count: 3, thumb: null }], total: 2 }));
  mixed = vi.fn(() => ({ channel: null, playlists: [], videos: [], searchesLeft: 19 }));
  mocks.set('wall2_youtube_channel_feeds', feeds as never);
  mocks.set('wall2_youtube_channel_info', info as never);
  mocks.set('wall2_youtube_channel_playlists', lists as never);
  mocks.set('wall2_youtube_search_mixed', mixed as never);
  mocks.set('wall2_ytmusic_search', () => ({ items: [], state: 'ok', left: 57 }));
  mocks.set('wall2_youtube_videos', () => []);
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn, reason: null, searchesLeft: signedIn ? 19 : null }));
  mocks.set('wall2_youtube_items', (a?: unknown) => {
    const { playlistId, pageToken } = a as { playlistId: string; pageToken: string | null };
    reads.push({ list: playlistId, token: pageToken ?? null });
    const start = pageToken ? Number(pageToken.slice(1)) : 0;
    return (onItems?.(playlistId, start) ?? pageOf(playlistId, start)) as never;
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
  resetTip();
  localStorage.clear();
  closeWatchSearch();
});

describe('1 and 2: everything the channel put up, and honest counts', () => {
  it('shows the feed at once, then the first 50 take over in the same place', async () => {
    let answer: (v: unknown) => void = () => undefined;
    onItems = () => new Promise((r) => (answer = r));
    await openCard();
    expect(texts('.wcp-title')).toHaveLength(15);
    const first = $('.wcp-item');
    $('.wcp-scroll')!.scrollTop = 90;
    await act(async () => answer(pageOf(uploadsList(CH), 0)));
    await flush();
    expect(texts('.wcp-title')).toHaveLength(50);
    expect($('.wcp-item')).toBe(first);
    expect($('.wcp-scroll')!.scrollTop).toBe(90);
    expect(uploadsReads()).toEqual([{ list: uploadsList(CH), token: null }]);
  });

  it('reads the next page only near the last rows, and never a video twice', async () => {
    onItems = (l, start) => (start === 50 ? { items: [row(49), row(50), row(51)], next: null } : pageOf(l, start));
    await openCard();
    await scrollTo('.wcp-scroll', 3000);
    expect(uploadsReads()).toHaveLength(1);
    await scrollTo('.wcp-scroll', 10);
    expect(uploadsReads()).toHaveLength(2);
    expect(texts('.wcp-title')).toHaveLength(52);
    expect(new Set(texts('.wcp-title')).size).toBe(52);
  });

  it('leaves out private and removed videos, and marks the ones YouTube keeps to itself', async () => {
    total = 3;
    onItems = () => ({ items: [row(0), row(1, { playable: 'private' }), row(2, { playable: 'removed' }), row(3, { playable: 'embed' })], next: null });
    await openCard();
    expect(texts('.wcp-title')).toEqual(['Video 0', 'Video 3']);
    await click(document.querySelectorAll('.wcp-play')[1]);
    expect(useWatchStore.getState().playing).toBeNull();
  });

  it('a page that fails keeps what is shown, and Retry at the end reads that page', async () => {
    let bad = true;
    onItems = (_l, start) => {
      if (start === 50 && bad) throw new Error('down');
      return null;
    };
    await openCard();
    await scrollTo('.wcp-scroll', 10);
    expect(texts('.wcp-title')).toHaveLength(50);
    expect($('.wcp-end')!.textContent).toContain('Could not read more videos.');
    await scrollTo('.wcp-scroll', 10);
    expect(uploadsReads()).toHaveLength(2);
    bad = false;
    await click($('.wcp-end button'));
    expect(texts('.wcp-title')).toHaveLength(100);
    expect(uploadsReads().at(-1)!.token).toBe('p50');
    expect($('.wcp-end')).toBeNull();
  });

  it('a first page that fails leaves the feed, and Retry under it brings the older videos', async () => {
    let bad = true;
    onItems = () => {
      if (bad) throw new Error('down');
      return null;
    };
    await openCard();
    expect(texts('.wcp-title')).toHaveLength(15);
    expect($('#wcp-tab-uploads')!.textContent).toBe('Uploads 15');
    bad = false;
    await click($('.wcp-end button'));
    expect(texts('.wcp-title')).toHaveLength(50);
    expect($('.wcp-end')).toBeNull();
  });

  it('offers no Retry where it cannot help: a sign-in that ended, and a wall that is signed out', async () => {
    onItems = () => {
      throw new Error('sign in again');
    };
    await openCard();
    expect(texts('.wcp-title')).toHaveLength(15);
    expect($('.wcp-end, .yt-state')).toBeNull();
    signedIn = false;
    await act(async () => void (await readYoutubeStatus()));
    expect(texts('.wcp-title')).toHaveLength(15);
    expect($('.wcp-end, .yt-state')).toBeNull();
  });

  it('reads on by itself when a page at the foot of the list adds nothing to see', async () => {
    total = 200;
    onItems = (l, start) => (start === 50 ? { items: Array.from({ length: 50 }, (_, i) => row(50 + i, { playable: 'private' })), next: 'p100' } : pageOf(l, start));
    await openCard();
    await scrollTo('.wcp-scroll', 10);
    expect(uploadsReads().map((r) => r.token)).toEqual([null, 'p50', 'p100']);
    expect(texts('.wcp-title')).toHaveLength(100);
  });

  it('a private video the feed still names stays out, also when a whole page is private', async () => {
    onItems = (l, start) => (start === 0 ? { ...pageOf(l, 0), items: [row(0, { playable: 'private' }), row(1), row(2)] } : null);
    await openCard();
    expect(texts('.wcp-title')).toEqual(['Video 1', 'Video 2']);
    cleanup();
    closeWatchSearch();
    resetChannelBrowse();
    onItems = () => ({ items: Array.from({ length: 50 }, (_, i) => row(i, { playable: 'removed' })), next: null });
    await openCard();
    expect(texts('.wcp-title')).toEqual([]);
  });

  it('a first page with nothing to see and a second that fails still offers Retry, in the card and the panel', async () => {
    let bad = true;
    onItems = (_l, start) => {
      if (start === 0) return { items: Array.from({ length: 50 }, (_, i) => row(i, { playable: 'private' })), next: 'p50' };
      if (bad) throw new Error('down');
      return null;
    };
    await openPanel();
    await pickSort('.chp', 'Oldest');
    expect(texts('.wcp-title')).toEqual([]);
    expect($('.w-card .wcp-end button')).not.toBeNull();
    bad = false;
    await click($('.chp .wcp-end button'));
    expect(texts('.chp .wcp-title').length).toBeGreaterThan(0);
    expect($('.wcp-end')).toBeNull();
  });

  it('a dead page token: what is shown stays with its line, then Retry puts the list read afresh in its place, in order', async () => {
    total = 340;
    let dead = true;
    let answer: (v: unknown) => void = () => undefined;
    onItems = (_l, start) => {
      if (start === 200 && dead) throw new Error('invalid');
      return start === 0 && !dead ? new Promise((r) => (answer = r)) : null;
    };
    await openCard();
    await pickSort('.wcp', 'Oldest');
    await flush(20);
    expect($('.wcp-line')!.textContent).toBe('Only 200 of 340 read');
    dead = false;
    await click($('.wcp-end button'));
    expect(uploadsReads().at(-1)!.token).toBeNull();
    expect(texts('.wcp-title')).toHaveLength(200);
    expect($('.wcp-line')!.textContent).toBe('Reading 200 of 340');
    await pickSort('.wcp', 'Newest');
    // A video went up meanwhile, and Video 20 is gone.
    const first = pageOf(uploadsList(CH), 0);
    await act(async () => answer({ ...first, items: [row(900), ...first.items.filter((v) => v.id !== vid(20))] }));
    await flush();
    expect(texts('.wcp-title')).toEqual(['Video 900', ...Array.from({ length: 50 }, (_, i) => `Video ${i}`).filter((t) => t !== 'Video 20')]);
  });

  it('counts the channel\u2019s own total while more can load, and what shows when signed out', async () => {
    await openCard();
    expect($('#wcp-tab-uploads')!.textContent).toBe('Uploads 120');
    cleanup();
    closeWatchSearch();
    resetChannelBrowse();
    resetYoutubeStatus();
    signedIn = false;
    reads = [];
    await openCard();
    expect($('#wcp-tab-uploads')!.textContent).toBe('Uploads 15');
    expect(reads).toEqual([]);
  });
});

describe('signing out and in with a channel open', () => {
  const sign = async (to: boolean) => {
    signedIn = to;
    await act(async () => void (await readYoutubeStatus()));
    await flush();
  };

  it('signing out drops what the sign-in read and keeps the feed; signing in reads it all afresh', async () => {
    await openPanel();
    await click(rail('Harbor nights'));
    await sign(false);
    expect(texts('.w-card .wcp-title')).toHaveLength(15);
    expect(useChannelBrowse.getState().channels[CH]).toMatchObject({ videos: {}, lists: { state: 'loading' } });
    total = 30;
    await sign(true);
    expect(uploadsReads()).toHaveLength(2);
    expect(lists).toHaveBeenCalledTimes(2);
    expect(reads.filter((r) => r.list === LIST)).toHaveLength(2);
    expect(texts('.w-card .wcp-title')).toHaveLength(30);
  });

  it('an answer still out at the sign-out goes nowhere, also after a new sign-in', async () => {
    const answers: ((v: unknown) => void)[] = [];
    onItems = () => new Promise((r) => answers.push(r));
    await openCard();
    await sign(false);
    await sign(true);
    expect(answers).toHaveLength(2);
    await act(async () => answers[0]!({ items: [row(900)], next: null }));
    await flush();
    expect(texts('.wcp-title')).toHaveLength(15);
    await act(async () => answers[1]!(pageOf(uploadsList(CH), 0)));
    await flush();
    expect(texts('.wcp-title')).toHaveLength(50);
  });

  it('uploads that failed for want of a sign-in are read once it is back', async () => {
    onItems = () => {
      if (uploadsReads().length > 1) return null;
      signedIn = false;
      throw new Error('sign in again');
    };
    await openCard();
    expect(texts('.wcp-title')).toHaveLength(15);
    await sign(true);
    expect(texts('.wcp-title')).toHaveLength(50);
  });

  it('asks whether YouTube is signed in once as Tools closes', async () => {
    signedIn = false;
    await openCard();
    const status = vi.fn(() => ({ setup: true, signedIn: true, reason: null, searchesLeft: 19 }));
    mocks.set('wall2_youtube_status', status as never);
    act(() => useToolsStore.setState({ open: true }));
    await flush();
    expect(status).not.toHaveBeenCalled();
    act(() => useToolsStore.setState({ open: false }));
    await flush();
    expect(status).toHaveBeenCalledTimes(1);
    expect(texts('.wcp-title')).toHaveLength(50);
  });
});

describe('3: the orders', () => {
  const v = (id: string, at: number | null, seconds: number | null, views: number | null): ChanVideo => ({ id, title: id, at, seconds, views, off: null });
  const set = [v('a', 30, 5, null), v('b', 20, null, 9), v('c', null, 50, 90), v('d', 10, 7, 9)];
  it('puts what is not known last, and keeps the newest first in a tie', () => {
    const ids = (s: Parameters<typeof sortVideos>[1]) => sortVideos(set, s).map((x) => x.id).join('');
    expect([ids('newest'), ids('oldest'), ids('views'), ids('longest')]).toEqual(['abcd', 'dbac', 'cbda', 'cdab']);
  });

  it('another order reads the rest with a quiet line, and stops back on Newest', async () => {
    let answer: (v: unknown) => void = () => undefined;
    onItems = (_l, start) => (start === 0 ? null : new Promise((r) => (answer = r)));
    total = 240;
    await openCard();
    expect($('.wcp-line')).toBeNull();
    await pickSort('.wcp', 'Oldest');
    expect($('.wcp-line')!.textContent).toBe('Reading 50 of 240');
    await pickSort('.wcp', 'Newest');
    await act(async () => answer(pageOf(uploadsList(CH), 50)));
    await flush();
    expect(uploadsReads()).toHaveLength(2);
    expect($('.wcp-line')).toBeNull();
  });

  it('stops with the page: closing it asks for nothing more', async () => {
    let answer: (v: unknown) => void = () => undefined;
    onItems = (_l, start) => (start === 0 ? null : new Promise((r) => (answer = r)));
    await openCard();
    await pickSort('.wcp', 'Longest');
    await click($('.wcp-back'));
    await act(async () => answer(pageOf(uploadsList(CH), 50)));
    await flush();
    expect(uploadsReads()).toHaveLength(2);
    expect(useChannelBrowse.getState().channels).toEqual({});
  });

  it('sorts all of it once it is read, and says so past 500', async () => {
    total = 640;
    await openCard();
    await pickSort('.wcp', 'Most watched');
    await flush(40);
    expect(uploadsReads()).toHaveLength(MAX_VIDEOS / 50);
    expect($('.wcp-line')!.textContent).toBe('Of the newest 500');
    const views = Array.from({ length: 500 }, (_, n) => (n * 7919) % 10_000);
    expect(texts('.wcp-title')[0]).toBe(`Video ${views.indexOf(Math.max(...views))}`);
    expect(texts('.wcp-title')).toHaveLength(500);
    await scrollTo('.wcp-scroll', 0);
    expect(uploadsReads()).toHaveLength(10);
  });

  it('signed out, Most watched is not offered and a kept one falls back to Newest', async () => {
    signedIn = false;
    localStorage.setItem(CHANNEL_VIEW_KEY, JSON.stringify({ sort: 'views', mode: 'large' }));
    resetChannelView();
    await openCard();
    expect($('.wcp .w-sortchip')!.textContent).toContain('Newest');
    await click($('.wcp .w-sortchip'));
    expect(texts('[role="option"], [role="menuitemradio"]').join()).not.toContain('Most watched');
  });
});

describe('4 and 5: the views', () => {
  it('starts large, keeps the view and order under one key of its own, and never changes the list', async () => {
    const before = useListView.getState().hover;
    await openCard();
    expect($('.wcp-list')!.className).toBe('wcp-list m-large');
    await click($('.w-card .w-modecell:nth-child(2)'));
    expect($('.wcp-list')!.className).toBe('wcp-list m-small');
    await pickSort('.wcp', 'Oldest');
    expect(JSON.parse(localStorage.getItem(CHANNEL_VIEW_KEY)!)).toMatchObject({ sort: 'oldest', mode: 'small' });
    expect(useListView.getState().hover).toBe(before);
    expect(parseChannelView('{"sort":"x","mode":7}')).toMatchObject({ sort: 'newest', mode: 'large' });
    expect(parseChannelView('not json')).toMatchObject({ sort: 'newest', mode: 'large' });
  });

  it('a small row has the age, the views and the length at its end; a large tile of the card the age alone, of the panel both', async () => {
    await openCard();
    expect($('.wcp-item:nth-child(3) .wcp-meta')!.textContent).toBe('2 days ago');
    await click($('.w-card .w-modecell:nth-child(2)'));
    expect($('.wcp-item:nth-child(3) .wcp-meta')!.textContent).toBe('2 days ago · 5.8K views');
    expect($('.wcp-item:nth-child(3) .wcp-play')!.lastElementChild!.className).toBe('wcp-len');
    await click($('.w-card .w-modecell:nth-child(3)'));
    await click($('.w-card .w-openlib'));
    expect($('.chp .wcp-item:nth-child(3) .wcp-meta')!.textContent).toBe('2 days ago · 5.8K views');
  });

  it('a tap plays and marks the video; in a call it waits', async () => {
    await openCard();
    await click($('.wcp-play'));
    expect(useWatchStore.getState().playing).toMatchObject({ kind: 'video', id: vid(0) });
    expect($('.wcp-item')!.classList.contains('on')).toBe(true);
    act(() => useSignalStore.setState({ call: {} as never }));
    await click(document.querySelectorAll('.wcp-play')[1]);
    expect(useWatchStore.getState().playing).toMatchObject({ id: vid(0) });
  });
});

describe('6, 7 and 8: one read for both places, and the way there and back', () => {
  it('has the switch and the expand button in the head and the order at the end of the tabs row, which Playlists drops', async () => {
    await openCard();
    expect([...$('.w-card .u-card-head')!.children].map((e) => e.className.split(' ')[0])).toEqual(['u-k', 'w-modes', 'w-openlib']);
    expect($('.wcp-bar')!.lastElementChild!.querySelector('.w-sortchip') ?? $('.wcp-bar > .w-sortchip')).not.toBeNull();
    await click($('#wcp-tab-playlists'));
    expect($('.wcp .w-sortchip')).toBeNull();
    await click($('.w-card .w-modecell:nth-child(1)'));
    expect($('.wcp-list')!.className).toBe('wcp-list lists m-list');
  });

  it('opens the panel on the same channel, order and view, reads nothing again there or back, and leaves the card as it was', async () => {
    await openCard();
    await click($('.w-card .w-modecell:nth-child(2)'));
    $('.wcp-scroll')!.scrollTop = 120;
    const before = [reads.length, feeds.mock.calls.length, info.mock.calls.length, lists.mock.calls.length];
    await click($('.w-card .w-openlib'));
    expect(panel()!.getAttribute('aria-label')).toBe('Channel Lofi Harbor');
    expect($('.chp .wcp-list')!.className).toBe('wcp-list m-small');
    await click($('.lib-close'));
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    expect($('.lib')).toBeNull();
    expect(card()).not.toBeNull();
    expect($('.wcp-scroll')!.scrollTop).toBe(120);
    expect(document.activeElement).toBe($('.w-card .w-openlib'));
    expect([reads.length, feeds.mock.calls.length, info.mock.calls.length, lists.mock.calls.length]).toEqual(before);
  });

  it('under the Library the card reads nothing on, and goes on once it is in front again', async () => {
    await openPanel();
    await click(rail('Ferry rides'));
    await pickSort('.chp', 'Oldest');
    await flush(20);
    expect(uploadsReads()).toHaveLength(1);
    await click($('.chp-back'));
    await flush(20);
    expect(uploadsReads()).toHaveLength(1);
    await click($('.lib-close'));
    await flush(20);
    expect(uploadsReads()).toHaveLength(3);
  });

  it.each(['.w-modecell', '.w-openlib'])('Escape on the card head (%s) leaves the channel', async (control) => {
    await openCard();
    await key($(`.w-card .u-card-head ${control}`)!, 'Escape');
    expect(card()).toBeNull();
  });

  it('from the Playlists tab it opens on the first playlist', async () => {
    await openCard();
    await click($('#wcp-tab-playlists'));
    await click($('.w-card .w-openlib'));
    expect($('.chp .lib-r.on')!.textContent).toContain('Harbor nights');
  });

  it('drops an answer for a channel that was left', async () => {
    let answer: (v: unknown) => void = () => undefined;
    onItems = (l) => (l === uploadsList(CH) ? new Promise((r) => (answer = r)) : null);
    await openCard();
    act(() => void openChannelPage({ id: CH_B, name: 'Other' }, 'nowplaying'));
    await flush();
    await act(async () => answer({ items: [row(900)], next: null }));
    await flush();
    expect(Object.keys(useChannelBrowse.getState().channels)).toEqual([CH_B]);
    expect(texts('.wcp-title')).not.toContain('Video 900');
  });
});

describe('9, 10 and 13: the panel\u2019s bar, its search, and Escape', () => {
  it('Back names what is under it: the Library, or the results', async () => {
    await openPanel();
    expect($('.chp-back')!.textContent).toBe('Library');
    expect($('.lib-close')).not.toBeNull();
    await click($('.chp-back'));
    expect(panel()).toBeNull();
    expect($('.lib')).not.toBeNull();
    expect(card()).not.toBeNull();
  });

  it('narrows while typing, reads the rest from the first letters, and spends no search', async () => {
    await openPanel();
    expect(box().placeholder).toBe('Search Lofi Harbor');
    expect(uploadsReads()).toHaveLength(1);
    await type('video 11');
    await flush(20);
    expect(uploadsReads()).toHaveLength(3);
    expect(texts('.chp .wcp-title')).toEqual(['Video 11', ...Array.from({ length: 10 }, (_, i) => `Video ${110 + i}`)]);
    await act(async () => void fireEvent.submit($('.chp .lib-field')!));
    await flush();
    expect(mixed).not.toHaveBeenCalled();
    await type('zebra');
    expect($('.chp-body')!.textContent).toBe('No video here has those words in its name.');
  });

  describe('the line over the videos while words narrow them', () => {
    const pages = (n: number, more: Partial<VideoPages> = {}) => ({ items: Array.from({ length: n }, (_, i) => ({ id: vid(i) })), next: null, pages: 1, loaded: true, loading: false, problem: null, ...more }) as unknown as VideoPages;
    const more = { next: 'p' };
    const capped = { next: 'p', pages: 10 };
    const failed = { next: 'p', problem: 'offline' } as unknown as Partial<VideoPages>;

    it.each([
      ['all of it', 26, 338, pages(338), 340, '26 of all 338 videos'],
      ['all of it, one match', 1, 338, pages(338), 340, '1 of all 338 videos'],
      ['all of it, no match', 0, 338, pages(338), 340, 'No match in all 338 videos'],
      ['a channel of one video', 1, 1, pages(1), 1, '1 of 1 video'],
      ['a channel of one video, no match', 0, 1, pages(1), 1, 'No match in 1 video'],
      ['still reading', 4, 150, pages(150, more), 340, '4 found, reading 150 of 340'],
      ['still reading, one match', 1, 150, pages(150, more), 340, '1 found, reading 150 of 340'],
      ['still reading, no match', 0, 150, pages(150, more), 340, 'No match yet, reading 150 of 340'],
      ['still reading, no total', 4, 150, pages(150, more), null, '4 found, reading 150'],
      ['a page that failed', 4, 150, pages(150, failed), 340, '4 found, only 150 of 340 read'],
      ['a page that failed, no match', 0, 150, pages(150, failed), 340, 'No match, only 150 of 340 read'],
      ['past 500', 26, 500, pages(500, capped), 640, '26 of the newest 500'],
      ['past 500, no match', 0, 500, pages(500, capped), 640, 'No match in the newest 500'],
      ['the uploads on their way', 2, 15, undefined, 340, '2 found, reading the rest'],
      ['nothing known yet', 0, 0, undefined, null, null],
    ] as const)('%s', (_, found, known, read, all, says) => {
      expect(matchLine(found, known, read, all)).toBe(says);
    });

    it('says first, not newest, over a playlist, and the newest 15 where only the feed can be read', () => {
      expect(matchLine(26, 500, pages(500, capped), 640, { first: true })).toBe('26 of the first 500');
      expect(matchLine(4, 15, undefined, null, { reading: false })).toBe('4 of the newest 15');
      expect(matchLine(0, 15, pages(0, { loaded: false, problem: 'offline' } as unknown as Partial<VideoPages>), 340)).toBe('No match in the newest 15');
    });

    it('leads with the matches over the channel\u2019s videos, and goes back to its own words when the box is emptied', async () => {
      await openPanel();
      await pickSort('.chp', 'Oldest');
      await flush(20);
      expect($('.chp > .wcp-line')!.textContent).toBe('All 120 videos');
      await type('video 11');
      expect($('.chp > .wcp-line')!.textContent).toBe('11 of all 120 videos');
      await type('video 119');
      expect($('.chp > .wcp-line')!.textContent).toBe('1 of all 120 videos');
      await type('zebra');
      expect($('.chp > .wcp-line')!.textContent).toBe('No match in all 120 videos');
      expect($('.chp-body')!.className).toContain('lined');
      await type('');
      expect($('.chp > .wcp-line')!.textContent).toBe('All 120 videos');
    });

    it('counts while the rest is read, and says how far it got when a page fails', async () => {
      await openPanel();
      let answer!: (v: unknown) => void;
      onItems = (_, start) => (start === 50 ? new Promise((r) => (answer = r)) : start === 100 ? Promise.reject(new Error('offline')) : null);
      await type('video 4');
      expect($('.chp > .wcp-line')!.textContent).toBe('14 found, reading 50 of 120');
      await act(async () => answer(pageOf(uploadsList(CH), 50)));
      await flush(20);
      expect($('.chp > .wcp-line')!.textContent).toBe('19 found, only 100 of 120 read');
      expect($('.chp-body')!.className).toContain('lined');
    });

    it('a channel read in one page and a wall that is signed out say it too', async () => {
      total = 22;
      await openPanel();
      expect($('.chp > .wcp-line')).toBeNull();
      await type('video 2');
      expect($('.chp > .wcp-line')!.textContent).toBe('4 of all 22 videos');
      cleanup();
      closeWatchSearch();
      resetChannelBrowse();
      resetYoutubeStatus();
      signedIn = false;
      await openPanel();
      await type('video 1');
      expect($('.chp > .wcp-line')!.textContent).toBe('6 of the newest 15');
    });

    it('over a picked playlist the words count that playlist, in the line that holds its name', async () => {
      await openPanel();
      await click(rail('Harbor nights'));
      expect($('.chp-lsub')!.textContent).toBe('60 videos');
      await type('video 105');
      await flush(20);
      expect($('.chp-lsub')!.textContent).toBe('10 of all 60 videos');
      await type('zebra');
      expect($('.chp-lsub')!.textContent).toBe('No match in all 60 videos');
      await click(rail('Ferry rides'));
      expect($('.chp-lsub')!.textContent).toBe('No match in all 3 videos');
      await type('2001');
      expect($('.chp-lsub')!.textContent).toBe('1 of all 3 videos');
      await type('');
      expect($('.chp-lsub')!.textContent).toBe('3 videos');
    });
  });

  it('Escape clears the words, then leaves the channel, then closes the panel; the card stays on the channel', async () => {
    await openPanel();
    await type('video 1');
    await key(box(), 'Escape');
    expect(box().value).toBe('');
    expect(panel()).not.toBeNull();
    await key(box(), 'Escape');
    expect(panel()).toBeNull();
    expect($('.lib')).not.toBeNull();
    await key($('.lib .lib-filter')!, 'Escape');
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    expect($('.lib')).toBeNull();
    expect(card()).not.toBeNull();
  });

  it.each(['.lib', '.lib-close'])('Escape clears the words first with the focus on %s too', async (at) => {
    await openPanel();
    await type('video 1');
    await key($(at)!, 'Escape');
    expect(box().value).toBe('');
    expect(document.activeElement).toBe(box());
    expect(panel()).not.toBeNull();
    await key($(at)!, 'Escape');
    expect(panel()).toBeNull();
    expect($('.lib')).not.toBeNull();
  });

  const enter = async (text: string) => {
    await type(text);
    await act(async () => void fireEvent.submit($('.chp .lib-field')!));
    await flush();
  };
  const savedIds = () => useWatchStore.getState().saved.map((i) => i.id);

  it('a link saved from the channel\u2019s box leaves the channel open in both places, and the offer gives the focus back to that box', async () => {
    await openPanel();
    await enter(`https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${LIST}`);
    expect(savedIds()).toContain('dQw4w9WgXcQ');
    expect(panel()).not.toBeNull();
    expect(card()).not.toBeNull();
    expect(box().value).toBe('');
    await click($('.chp .w-offer button'));
    expect(savedIds()).toContain(LIST);
    expect(document.activeElement).toBe(box());
  });

  it('so does an @name', async () => {
    mocks.set('wall2_youtube_channel_resolve', () => ({ id: CH_B, title: 'Ferry radio', pic: null }));
    await openPanel();
    await enter('youtube.com/@ferryradio');
    expect(savedIds()).toContain(CH_B);
    expect(panel()).not.toBeNull();
    expect(card()).not.toBeNull();
    expect(box().value).toBe('');
  });

  it('leaving puts the Library\u2019s own words back', async () => {
    render(<WatchCard />);
    await flush();
    await act(async () => void fireEvent.pointerEnter($('.w-card')!));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1500)));
    await click($('.w-openlib'));
    await act(async () => void fireEvent.change($('.lib .lib-filter')!, { target: { value: 'night' } }));
    act(() => useWatchSearch.setState({ libPage: { id: CH, name: 'Lofi Harbor', from: 'list' } as never }));
    await flush();
    expect(box().value).toBe('');
    await type('video');
    await click($('.chp-back'));
    expect(($('.lib .lib-filter') as HTMLInputElement).value).toBe('night');
  });

  it('matches every word in any order, without case or accents deciding', () => {
    const v = (title: string): ChanVideo => ({ id: title, title, at: null, seconds: null, views: null, off: null });
    expect(matchVideos([v('Night Ferry beats'), v('Ferry')], 'ferry night').map((x) => x.title)).toEqual(['Night Ferry beats']);
    expect(matchVideos([v('A'), v('B')], '  ')).toHaveLength(2);
  });
});

describe('11 and 12: the left side', () => {
  it('holds the face, the name, the subscribers, Follow, Videos and the playlists with their counts', async () => {
    await openPanel();
    expect($('.chp-card .wcp-name')!.textContent).toBe('Lofi Harbor');
    expect($('.chp-card .wcp-facts')!.textContent).toBe('1.2M subscribers');
    expect($('.chp-card .wcp-follow')).not.toBeNull();
    expect(texts('.chp .lib-r')).toEqual(['Videos120', 'Harbor nights60', 'Ferry rides3']);
    expect($('.chp .lib-rlab')!.textContent).toBe('PLAYLISTS');
  });

  it('a picked playlist shows its videos with its name, Play all and the menu; its reads are made once', async () => {
    await openPanel();
    await click(rail('Harbor nights'));
    expect($('.chp .lib-r.on')!.textContent).toContain('Harbor nights');
    expect($('.chp-lname')!.textContent).toBe('Harbor nights');
    expect($('.chp-lsub')!.textContent).toBe('60 videos');
    expect(texts('.chp .wcp-title')[0]).toBe('Video 1000');
    expect($('.chp .w-sortchip')!.textContent).toContain('Playlist');
    await click(rail('Videos'));
    await click(rail('Harbor nights'));
    expect(reads.filter((r) => r.list === LIST)).toHaveLength(1);
    await click($('.chp-more'));
    expect($('.w-pop, .wpm, [role="menu"]')!.textContent).toContain('Save to Watch list');
    await key($('[role="menu"] button, .w-pop button')!, 'Escape');
    expect(panel()).not.toBeNull();
    await click($('.chp-play'));
    expect(useWatchStore.getState().playing).toMatchObject({ kind: 'playlist', id: LIST });
  });

  it('no playlists: no heading; signed out: one line', async () => {
    lists.mockReturnValue({ items: [], total: 0 });
    await openPanel();
    expect($('.chp .lib-rlab')).toBeNull();
    cleanup();
    closeWatchSearch();
    resetChannelBrowse();
    resetYoutubeStatus();
    signedIn = false;
    await openPanel();
    expect($('.chp .lib-rlab')).toBeNull();
    expect(texts('.chp-say')).toEqual(["Sign in to YouTube in Tools to see this channel's playlists."]);
  });
});

describe('the feed and the uploads playlist make one list', () => {
  const up = (n: number): ChanVideo => ({ id: vid(n), title: `Video ${n}`, at: 1000 - n, seconds: 60, views: 7, off: null });
  const withFeed = (...ns: number[]): ChannelData => ({ info: null, feed: { state: 'ok', value: { name: 'x', list: ns.map((n) => ({ id: vid(n), title: `Feed ${n}`, at: 5000 - n })) } }, known: { [vid(0)]: { seconds: 9 } }, lists: { state: 'loading' }, videos: {} });

  it('the feed\u2019s hour, the playlist\u2019s figures, each video once, and a newer one of the feed on top', () => {
    const all = channelVideos(withFeed(0, 1, 2), { items: [up(1), up(2), up(3)], gone: [] });
    expect(all.map((v) => [v.id, v.at, v.seconds, v.views])).toEqual([
      [vid(0), 5000, 9, null],
      [vid(1), 4999, 60, 7],
      [vid(2), 4998, 60, 7],
      [vid(3), 997, 60, 7],
    ]);
  });

  it('is never longer than 500, and the lines count the list that shows', () => {
    const full = Array.from({ length: 500 }, (_, i) => up(i + 1));
    const all = channelVideos(withFeed(0, 1), { items: full, gone: [] });
    expect(all).toHaveLength(500);
    expect(all[0]!.id).toBe(vid(0));
    const whole = (more: Partial<VideoPages>): VideoPages => ({ items: full.slice(0, 60), gone: [], next: null, pages: 2, loaded: true, loading: false, problem: null, restart: false, ...more });
    const known = channelVideos(withFeed(0, 1), whole({})).length;
    expect(coverLine(whole({}), true, known, 60)).toBe('All 61 videos');
    expect(coverLine(whole({ next: 'p' }), true, known, 340)).toBe('Reading 61 of 340');
    expect(matchLine(3, known, whole({ next: 'p', problem: 'down' }), 340)).toBe('3 found, only 61 of 340 read');
    // A whole list of 500 under a newer feed video: its oldest is not shown, so "all" would be wrong.
    expect(coverLine(whole({ items: full, pages: 10 }), true, all.length, 501)).toBe('Of the newest 500');
    expect(matchLine(3, all.length, whole({ items: full, pages: 10 }), 501)).toBe('3 of the newest 500');
  });
});
