import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { youtube, type YtChannel, type YtFoundPlaylist, type YtMixedSearch, type YtVideo } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { HoverTipLayer, hideTip, resetTip, TIP_ANCHOR_CHECK_MS, TIP_DELAY_MS } from '../../ui/HoverTip';
import { resetYoutubeStatus } from '../ytmusic/status';
import { useToolsStore } from '../../tools/store';
import { resetChannelBrowse } from './channelBrowse';
import { WatchCard } from './WatchCard';
import { channelFacts } from './WatchSearch';
import { BUSY_RETRY_MS, keepLists, pageFacts, uploadAge } from './ChannelPage';
import { knownChannel, resetChannelOf } from './channelOf';
import { closeWatchSearch, keepMixed, loadSort, loadView, openChannelPage, useWatchSearch } from './searchStore';
import { useOwnLists } from './ownLists';
import { MAX_SAVED, SAVED_KEY } from './saved';
import { useSearchHistory } from './searchHistory';
import { resetWatch, useWatchStore } from './store';

vi.setConfig({ testTimeout: 20_000 });

const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CH_B = 'UCbbbbbbbbbbbbbbbbbbbbbb';
// Only the first video names its channel's id, so only its channel name is a button.
const vid = (n: number): YtVideo => ({ id: String(n).padStart(11, 'v'), title: `Clip ${n}`, channel: `Channel ${n}`, ...(n === 1 ? { channelId: CH_B } : {}), seconds: 100 * n, thumb: null, playable: 'yes', views: 1000 });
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
  // YouTube Music's shelf asks beside every search: an empty answer keeps these tests on the Data API results.
  mocks.set('wall2_ytmusic_search', () => ({ items: [], state: 'ok', left: 57 }));
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]));
  resetWatch();
  resetChannelBrowse();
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
  it('shows the words, the channel card, two playlists and the videos, with the sort, picture size and Library button in the card head', async () => {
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
    // The controls stay in view: in the card head, never in the scrolling results.
    expect(document.querySelectorAll('.w-card > .u-card-head .ws-tools :is(.mu-sort, .ws-seg button, .w-openlib)')).toHaveLength(4);
    expect(document.querySelector('.ws-scroll :is(.mu-sort, .ws-seg, .w-openlib)')).toBeNull();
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

  it('goes through the controls in order: Follow, the channel page, each playlist, its songs and its plus, then each video, its channel and its plus', async () => {
    await search();
    const order = [...document.querySelectorAll<HTMLElement>('.ws-scroll button')].map((b) => b.className.split(' ')[0]);
    expect(order.slice(0, 11)).toEqual(['wsc-follow', 'wsc-open', 'wsp-play', 'w-songsbtn', 'ws-add', 'wsp-play', 'w-songsbtn', 'ws-add', 'ws-play', 'ws-ch', 'ws-add']);
  });
});

describe('the channel page', () => {
  const NOW = Date.UTC(2026, 10, 12, 6, 30);
  const uploadsOf = (id: string) => [{ id, name: 'Feed name', stale: false, uploads: [
    { id: 'upload00001', title: 'Rain on the harbor', at: Math.floor(NOW / 1000) - 2 * 86_400 },
    { id: 'upload00002', title: 'Paper lanterns', at: Math.floor(NOW / 1000) - 9 * 86_400 },
  ] }];
  let feeds: Mock<(args?: unknown) => unknown>;
  let info: Mock<(args?: unknown) => unknown>;
  let lists: Mock<(args?: unknown) => unknown>;
  beforeEach(() => {
    vi.setSystemTime(NOW);
    resetChannelOf();
    feeds = vi.fn((args?: unknown): unknown => uploadsOf((args as { ids: string[] }).ids[0]!));
    info = vi.fn((args?: unknown): unknown => ({ id: (args as { id: string }).id, title: 'Read name', pic: null, subscribers: 1_200_000, videos: 340 }));
    lists = vi.fn((_args?: unknown): unknown => ({ items: [{ id: 'PLchannellist0001', title: 'Harbor nights', count: 41, thumb: null }, { id: 'PLshort', title: 'Short id', count: 3, thumb: null }], total: 6 }));
    mocks.set('wall2_youtube_channel_feeds', feeds);
    mocks.set('wall2_youtube_channel_info', info);
    mocks.set('wall2_youtube_channel_playlists', lists);
    mocks.set('wall2_youtube_videos', (args?: unknown) => (args as { ids: string[] }).ids.map((id) => ({ id, title: 't', channel: 'c', channelId: CH, seconds: 7_090 })));
  });
  const page = () => document.querySelector('.wcp') as HTMLElement | null;
  const settle = async (n = 4) => {
    for (let i = 0; i < n; i++) await flush();
  };
  const openFromCard = async () => {
    await search();
    await click(document.querySelector('.wsc-open')!);
    await settle();
  };

  it('opens from the card chevron with Back, the counts, Follow and the two tabs, and no browser button', async () => {
    await openFromCard();
    expect(page()).toBeTruthy();
    expect(page()!.querySelector('.wcp-back')!.getAttribute('aria-label')).toBe('Back to the search results');
    // One head row: Back first, Follow last.
    const head = [...page()!.querySelector('.wcp-head')!.children];
    expect(head[0]!.className).toBe('wcp-back');
    expect(head.at(-1)!.classList.contains('wcp-follow')).toBe(true);
    expect(page()!.querySelector('.wcp-name')!.textContent).toBe('Read name');
    expect(page()!.querySelector('.wcp-facts')!.textContent).toBe('1.2M subscribers · 340 videos');
    expect(page()!.textContent).not.toContain('Firefox');
    // Playlists counts the rows it can show (one of the two plays), not the total YouTube says it has (6).
    expect([...page()!.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(['Uploads 2', 'Playlists 1']);
    expect(feeds).toHaveBeenCalledWith({ ids: [CH] });
    expect(info).toHaveBeenCalledWith({ id: CH });
    expect(lists).toHaveBeenCalledWith({ id: CH });
    // Lengths take one details read (signed in): a chip in the picture, the age under the name, both in the button's name.
    expect(page()!.querySelector('.wcp-pic .wcp-chip')!.textContent).toBe('1:58:10');
    expect(page()!.querySelector('.wcp-meta')!.textContent).toBe('2 days ago');
    expect(page()!.querySelector('.wcp-play')!.getAttribute('aria-label')).toBe('Play Rain on the harbor, 2 days ago · 1:58:10');
  });

  it('switches tabs by tap and by the arrow keys; Playlists lists the ones that play', async () => {
    await openFromCard();
    await click(page()!.querySelector('#wcp-tab-playlists')!);
    expect(page()!.querySelector('[role="tab"][aria-selected="true"]')!.id).toBe('wcp-tab-playlists');
    expect([...page()!.querySelectorAll('.wcp-title')].map((t) => t.textContent)).toEqual(['Harbor nights']);
    // The tile: the count in the cover's corner, and the songs button and the plus beside the play button, never inside it.
    const tile = page()!.querySelector('.wcp-item')!;
    expect(tile.querySelector('.wcp-pic .wcp-chip')!.textContent).toBe('41 videos');
    expect(tile.querySelector('.wcp-meta')).toBeNull();
    expect([...tile.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Play the playlist Harbor nights, 41 videos', 'Songs in Harbor nights', 'Save or pin the playlist Harbor nights']);
    expect(tile.querySelector('button button')).toBeNull();
    await act(async () => {
      fireEvent.keyDown(page()!.querySelector('#wcp-tab-playlists')!, { key: 'ArrowLeft' });
    });
    expect(document.activeElement!.id).toBe('wcp-tab-uploads');
    expect([...page()!.querySelectorAll('.wcp-title')].map((t) => t.textContent)).toEqual(['Rain on the harbor', 'Paper lanterns']);
  });

  it('Escape goes back to the results, scrolled where they were, with the focus on the opener', async () => {
    await search();
    const scroller = document.querySelector('.ws-scroll') as HTMLElement;
    scroller.scrollTop = 120;
    await click(document.querySelector('.ws-ch')!);
    await settle();
    expect(useWatchSearch.getState().page).toMatchObject({ id: CH_B, name: 'Channel 1', from: 'results' });
    await act(async () => {
      fireEvent.keyDown(page()!.querySelector('.wcp-tab.on')!, { key: 'Escape' });
    });
    expect(page()).toBeNull();
    expect(document.querySelector('.ws-n')!.textContent).toBe('Results for \u201clofi beats\u201d');
    expect((document.querySelector('.ws-scroll') as HTMLElement).scrollTop).toBe(120);
    expect(document.activeElement).toBe(document.querySelector('.ws-ch'));
    // Escape on the results closes them.
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    });
    expect(useWatchSearch.getState().open).toBe(false);
  });

  it('a channel name is a button beside the play button, never inside it, and only with a channel id', async () => {
    await search();
    expect(document.querySelectorAll('.ws-ch')).toHaveLength(1);
    expect(document.querySelector('button button')).toBeNull();
    const item = document.querySelector('.ws-ch')!.closest('.ws-item')!;
    expect(item.querySelector('.ws-play .ws-ch')).toBeNull();
    expect(document.querySelector('.ws-ch')!.getAttribute('aria-label')).toBe('Open the channel Channel 1');
    await click(document.querySelector('.wsc-open')!);
    await settle();
    expect(document.querySelector('button button')).toBeNull();
  });

  it('a busy feed read is asked once more, then the uploads show', async () => {
    let calls = 0;
    mocks.set('wall2_youtube_channel_feeds', (args?: unknown) => {
      calls += 1;
      if (calls === 1) throw new Error('busy');
      return uploadsOf((args as { ids: string[] }).ids[0]!);
    });
    await openFromCard();
    expect(page()!.textContent).toContain('Reading the uploads');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);
    });
    await settle();
    expect(calls).toBe(2);
    expect(page()!.querySelectorAll('.wcp-item')).toHaveLength(2);
  });

  it('a second busy answer shows the problem with Try again', async () => {
    mocks.set('wall2_youtube_channel_feeds', () => {
      throw new Error('busy');
    });
    await openFromCard();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);
    });
    await settle();
    expect(page()!.querySelector('.yt-state')).toBeTruthy();
  });

  it('a tap on an upload plays it and remembers its channel; a playlist row plays the playlist', async () => {
    await openFromCard();
    await click(page()!.querySelector('.wcp-play')!);
    expect(useWatchStore.getState().playing).toMatchObject({ kind: 'video', id: 'upload00001' });
    expect(knownChannel('upload00001')).toBe(CH);
    await click(page()!.querySelector('#wcp-tab-playlists')!);
    await click(page()!.querySelector('.wcp-play')!);
    expect(useWatchStore.getState().playing).toMatchObject({ kind: 'playlist', id: 'PLchannellist0001' });
  });

  it('signed out: uploads from the feed with the age only, no YouTube reads, and Playlists asks for a sign-in', async () => {
    mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: false, reason: null, searchesLeft: null }));
    render(<WatchCard />);
    await act(async () => {
      useWatchSearch.getState();
    });
    const { openChannelPage } = await import('./searchStore');
    act(() => void openChannelPage({ id: CH, name: 'Lofi Harbor' }, 'nowplaying'));
    await settle(6);
    expect(page()!.querySelector('.wcp-back')!.getAttribute('aria-label')).toBe('Back to the watch list. The video keeps playing.');
    expect(page()!.querySelector('.wcp-meta')!.textContent).toBe('2 days ago');
    expect(page()!.querySelector('.wcp-chip')).toBeNull();
    expect(info).not.toHaveBeenCalled();
    expect(lists).not.toHaveBeenCalled();
    await click(page()!.querySelector('#wcp-tab-playlists')!);
    expect(page()!.textContent).toContain('Sign in to YouTube');
  });

  it('Back leaves a page opened over the results for the results, the focus on the opener', async () => {
    await openFromCard();
    await click(page()!.querySelector('.wcp-back')!);
    await settle();
    expect(page()).toBeNull();
    expect(useWatchSearch.getState().open).toBe(true);
    expect(document.querySelector('.ws-n')!.textContent).toBe('Results for \u201clofi beats\u201d');
    expect(document.activeElement).toBe(document.querySelector('.wsc-open'));
  });

  it('Back leaves a page opened over the list for the list', async () => {
    render(<WatchCard />);
    await flush();
    act(() => void openChannelPage({ id: CH, name: 'Lofi Harbor' }, 'nowplaying'));
    await settle(6);
    await click(page()!.querySelector('.wcp-back')!);
    expect(page()).toBeNull();
    expect(useWatchSearch.getState().open).toBe(false);
    expect(document.querySelector('.ws')).toBeNull();
  });

  it('a cut name shows its full text in the hover tip, over what a tap does; a name shown whole does not', async () => {
    await openFromCard();
    const tile = page()!.querySelector('.wcp-play')!;
    const shown = async (el: Element) => {
      fireEvent.mouseEnter(el);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TIP_DELAY_MS);
      });
      const text = document.querySelector('.hover-tip')?.textContent ?? null;
      fireEvent.mouseLeave(el);
      act(() => hideTip(true));
      return text;
    };
    expect(await shown(tile)).toBe('Play on the wall');
    expect(await shown(page()!.querySelector('.wcp-name')!)).toBeNull();
    const tall = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(90);
    try {
      expect(await shown(tile)).toBe('Rain on the harborPlay on the wall');
      expect(await shown(page()!.querySelector('.wcp-name')!)).toBe('Read name');
    } finally {
      tall.mockRestore();
    }
  });

  it('an open tip with the old name closes when the channel is read and its name is another', async () => {
    let answerInfo: (c: YtChannel) => void = () => undefined;
    mocks.set('wall2_youtube_channel_info', () => new Promise<YtChannel>((res) => (answerInfo = res)));
    render(
      <>
        <WatchCard />
        <HoverTipLayer />
      </>,
    );
    await flush();
    act(() => void openChannelPage({ id: CH, name: 'The name known before' }, 'nowplaying'));
    await settle(6);
    const tall = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(90);
    try {
      fireEvent.mouseEnter(page()!.querySelector('.wcp-name')!);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TIP_DELAY_MS);
      });
      expect(document.querySelector('.hover-tip')?.textContent).toBe('The name known before');
      answerInfo({ ...CHANNEL, title: 'The name it has now' });
      await settle();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TIP_ANCHOR_CHECK_MS);
      });
      expect(page()!.querySelector('.wcp-name')!.textContent).toBe('The name it has now');
      expect(document.querySelector('.hover-tip')).toBeNull();
    } finally {
      tall.mockRestore();
    }
  });

  it('takes the focus as it opens, so Escape at once goes back, from the chevron and from a channel name', async () => {
    await openFromCard();
    expect(document.activeElement).toBe(page());
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    });
    expect(page()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('.wsc-open'));
    await click(document.querySelector('.ws-ch')!);
    await settle();
    expect(document.activeElement).toBe(page());
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    });
    expect(page()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('.ws-ch'));
  });

  it('from the now-playing line over an empty list: the tall card, not the empty one, and it never grows', async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify([]));
    resetWatch();
    render(<WatchCard />);
    await flush();
    expect(document.querySelector('.w-card')!.classList.contains('empty')).toBe(true);
    act(() => void openChannelPage({ id: CH, name: 'Lofi Harbor' }, 'nowplaying'));
    await settle();
    const card = document.querySelector('.w-card')!;
    expect(page()).toBeTruthy();
    expect(card.classList.contains('own-tall')).toBe(true);
    expect(card.classList.contains('empty')).toBe(false);
    await act(async () => {
      fireEvent.pointerEnter(card);
      fireEvent.pointerOver(card);
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(card.classList.contains('grown')).toBe(false);
  });

  it('the playlist editor starting closes the page, so it never shows up later', async () => {
    render(<WatchCard />);
    await flush();
    act(() => void openChannelPage({ id: CH, name: 'Lofi Harbor' }, 'nowplaying'));
    await settle();
    expect(page()).toBeTruthy();
    act(() => useOwnLists.setState({ open: 'PLownlist000001' }));
    await settle();
    expect(useWatchSearch.getState().page).toBeNull();
    act(() => useOwnLists.setState({ open: null }));
    await settle();
    expect(page()).toBeNull();
  });

  it('from the now-playing line over scrolled results: back to the same scroll with the focus on the line; a page over a page keeps the first way back', async () => {
    await search();
    const line = document.createElement('button');
    line.dataset.opener = 'nowplaying';
    document.body.appendChild(line);
    (document.querySelector('.ws-scroll') as HTMLElement).scrollTop = 120;
    act(() => void openChannelPage({ id: CH, name: 'Lofi Harbor' }, 'nowplaying'));
    await settle();
    expect(useWatchSearch.getState().back).toEqual({ top: 120, opener: 'nowplaying' });
    act(() => void openChannelPage({ id: CH_B, name: 'Channel 1' }, 'v:x'));
    await settle();
    expect(useWatchSearch.getState().back).toEqual({ top: 120, opener: 'nowplaying' });
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    });
    expect(page()).toBeNull();
    expect((document.querySelector('.ws-scroll') as HTMLElement).scrollTop).toBe(120);
    expect(document.activeElement).toBe(line);
    line.remove();
  });

  it('a failed channel read shows the page with the name it was opened with, no counts and no error', async () => {
    mocks.set('wall2_youtube_channel_info', () => {
      throw new Error('down');
    });
    mocks.set('wall2_youtube_items', () => ({ items: [], next: null }));
    render(<WatchCard />);
    await flush();
    act(() => void openChannelPage({ id: CH, name: 'Opened name' }, 'nowplaying'));
    await settle(6);
    expect(page()!.querySelector('.wcp-name')!.textContent).toBe('Opened name');
    expect(page()!.querySelector('.wcp-facts')).toBeNull();
    expect(page()!.querySelector('[role="alert"], .w-err, .yt-state')).toBeNull();
    expect(page()!.querySelectorAll('.wcp-item')).toHaveLength(2);
  });

  it('a bad channel id opens nothing', async () => {
    const { openChannelPage } = await import('./searchStore');
    expect(openChannelPage({ id: 'UCshort', name: 'x' })).toBe(false);
    expect(useWatchSearch.getState().page).toBeNull();
  });

  it('writes ages and facts, and keeps only playlists that play', () => {
    const at = Math.floor(NOW / 1000);
    expect([0, 1, 5, 7, 20, 40, 400].map((d) => uploadAge(at - d * 86_400, NOW))).toEqual(['today', '1 day ago', '5 days ago', '1 week ago', '2 weeks ago', '1 month ago', '1 year ago']);
    expect(pageFacts({ subscribers: null, videos: 1 })).toBe('1 video');
    expect(pageFacts({ subscribers: null, videos: null })).toBe('');
    const kept = keepLists({ items: [{ id: 'PLchannellist0001', title: 'A\u202eB', count: 2, thumb: null }, { id: 'PLchannellist0001', title: 'dup', count: 2 }, { id: 'PLchannellist0002', title: 'empty', count: 0 }, { id: 'PL x', title: 'bad', count: 1 }], total: 1 });
    expect(kept.items.map((p) => p.id)).toEqual(['PLchannellist0001']);
    expect(kept.total).toBe(1);
    expect(keepLists(null)).toEqual({ items: [], total: 0 });
  });
});
