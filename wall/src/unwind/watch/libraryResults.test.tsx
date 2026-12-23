import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtChannel, YtFoundPlaylist, YtMixedSearch, YtVideo } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { TALL_OPEN_MS } from '../spotify/model';
import { useToolsStore } from '../../tools/store';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetYoutubeStatus } from '../ytmusic/status';
import { useYtmSearch } from '../ytmusic/ytmSearchStore';
import { resetHistory } from './history';
import { resetListView } from './listViewStore';
import { resetOwnLists } from './ownLists';
import { SAVED_KEY, type SavedItem } from './saved';
import { useSearchHistory } from './searchHistory';
import { closeWatchSearch, useWatchSearch } from './searchStore';
import { resetWatch, useWatchStore } from './store';
import { resetChannelBrowse } from './channelBrowse';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CH_B = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const SAVED: SavedItem[] = [
  ...Array.from({ length: 6 }, (_, i): SavedItem => ({ kind: 'video', id: `Abcdefghi0${i}`, label: `Night set ${i}`, seconds: 60 * (i + 1), tags: i < 2 ? ['lofi'] : [] })),
  { kind: 'live', id: 'Abcdefghij2', label: 'Harbor radio' },
];
const vid = (n: number, extra: Partial<YtVideo> = {}): YtVideo => ({ id: String(n).padStart(11, 'v'), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 100 * n, thumb: null, playable: 'yes', views: 1000 * n, ...extra });
const list = (n: number): YtFoundPlaylist => ({ id: `PLfoundplaylist${n}`, title: `List ${n}`, count: 10 + n, thumb: null, channel: `Maker ${n}`, channelId: CH });
const CHANNEL: YtChannel = { id: CH, title: 'Lofi Harbor', pic: null, subscribers: 1_200_000, videos: 340 };
const SONG = { id: 'PLytmusicplaylist1', title: 'Evening songs', kind: 'playlist', by: 'YouTube Music', count: 40, year: null, thumb: null };
const answer = (extra: Partial<YtMixedSearch> = {}): YtMixedSearch => ({ channel: CHANNEL, playlists: [list(1), list(2)], videos: [vid(1, { channelId: CH_B }), vid(2), vid(3)], searchesLeft: 19, ...extra });

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const key = async (el: Element, k: string) => {
  await act(async () => void fireEvent.keyDown(el, { key: k }));
  await flush();
};
const lib = () => document.querySelector<HTMLElement>('.lib');
const $ = (s: string) => lib()!.querySelector<HTMLElement>(s);
const $$ = (s: string) => [...lib()!.querySelectorAll<HTMLElement>(s)];
const field = () => $('.lib-filter') as HTMLInputElement;
const cardBox = () => document.querySelector<HTMLInputElement>('.w-card input[aria-label="Search or paste a link"]')!;
const write = async (text: string) => {
  await act(async () => void fireEvent.change(field(), { target: { value: text } }));
  await flush();
};
const enter = async () => {
  await act(async () => void fireEvent.submit($('.lib-field')!));
  await flush();
};
const openLib = async () => {
  await act(async () => void fireEvent.pointerEnter(document.querySelector('.w-card')!));
  await flush(TALL_OPEN_MS + 50);
  await click(document.querySelector('.w-openlib'));
};
const show = async () => {
  render(
    <>
      <WatchCard />
      <HoverTipLayer />
    </>,
  );
  await openLib();
};
const find = async (words = 'night') => {
  await show();
  await write(words);
  await enter();
};
const savedNames = () => $$('.lib-grid .w-item:not(.lib-found) .w-play').map((b) => b.getAttribute('aria-label')!.replace(/, .*/, ''));
const sections = () => $$('[data-sec] .lib-h').map((h) => h.textContent);
const pills = () => $$('.lib-pill').map((p) => p.textContent);

const makeMixed = () => vi.fn((_args?: unknown): unknown => answer());
let mixed: ReturnType<typeof makeMixed>;
let left = 19;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify(SAVED));
  resetWatch();
  resetChannelBrowse();
  resetListView();
  closeWatchSearch();
  resetYoutubeStatus();
  useYtmSearch.setState({ health: null, healthAt: 0, results: {} });
  resetHistory([]);
  useSearchHistory.setState({ items: [] });
  useWatchSearch.setState({ sort: 'best' });
  useToolsStore.setState({ open: false });
  useSignalStore.setState({ call: null });
  useWatchStore.getState().setTab('watch');
  left = 19;
  mixed = makeMixed();
  mocks.set('wall2_youtube_search_mixed', mixed);
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: left }));
  mocks.set('wall2_ytmusic_search', () => ({ items: [SONG], state: 'ok', left: 57 }));
  mocks.set('wall2_youtube_channel', () => ({ channel: { ...CHANNEL, id: CH_B, title: 'Channel 1' }, uploads: [vid(5)], next: null }));
});
afterEach(() => {
  cleanup();
  closeWatchSearch();
  resetOwnLists();
  vi.useRealTimers();
  mocks.clear();
  resetTip();
  localStorage.clear();
  resetListView();
});

describe('one button and one box', () => {
  it('the results have one button in the card head; it opens the Library on the same words and results with no new search', async () => {
    render(<WatchCard />);
    await act(async () => void fireEvent.change(cardBox(), { target: { value: 'night' } }));
    await click(document.querySelector('.w-add'));
    expect(document.querySelectorAll('.w-openlib')).toHaveLength(1);
    expect(document.querySelector('.ws-wide')).toBeNull();
    expect(mixed).toHaveBeenCalledTimes(1);
    await click(document.querySelector('.w-openlib'));
    expect(field().value).toBe('night');
    expect(sections()).toEqual(['Saved', 'On YouTube', 'Playlists', 'YouTube Music', 'Channel']);
    expect(mixed).toHaveBeenCalledTimes(1);
  });

  it('a kept wide setting is ignored: the results keep the card at its own width', async () => {
    localStorage.setItem('wall2-watch-search-wide', '1');
    render(<WatchCard />);
    await act(async () => void fireEvent.change(cardBox(), { target: { value: 'night' } }));
    await click(document.querySelector('.w-add'));
    expect(document.querySelector('.ws')).not.toBeNull();
    expect(document.querySelector('.w-card')!.classList.contains('wide')).toBe(false);
  });

  it('typing narrows the saved items and searches nothing; Enter and the row under them search the same words', async () => {
    await show();
    expect(field().placeholder).toBe('Search your list and YouTube');
    expect($('.lib-ask')).toBeNull();
    await write('radio');
    expect(savedNames()).toEqual(['Harbor radio']);
    expect($('.lib-ask')!.textContent).toBe('Search YouTube for radioENTER');
    expect(mixed).not.toHaveBeenCalled();
    await click($('.lib-ask'));
    expect(mixed).toHaveBeenLastCalledWith({ query: 'radio' });
    await write('night');
    await enter();
    expect(mixed).toHaveBeenLastCalledWith({ query: 'night' });
    expect(mixed).toHaveBeenCalledTimes(2);
  });
});

describe('the results in the Library', () => {
  it('shows a first row of saved matches with the count, all of them on request, then what YouTube found', async () => {
    await find();
    expect($('.lib-hn')!.textContent).toBe('6 match');
    expect(savedNames()).toHaveLength(4);
    await click($('.lib-all'));
    expect(savedNames()).toHaveLength(6);
    expect($$('.lib-found')).toHaveLength(6);
    expect($('.lib-left')!.textContent).toBe('19 left today');
  });

  it('leaves SAVED out when nothing saved matches', async () => {
    await find('zebra');
    expect(sections()[0]).toBe('On YouTube');
    expect(savedNames()).toEqual([]);
  });

  it('names a pill only for a section that is there, and a press moves to it', async () => {
    mixed.mockImplementation(() => answer({ playlists: [] }));
    await find();
    expect(pills()).toEqual(['3 videos', '1 YouTube Music', '1 channel']);
    const grid = $('.lib-grid')!;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = this.getAttribute('data-sec') === 'channel' ? 700 : 100;
      return { top, left: 0, right: 900, bottom: top + 500, width: 900, height: 500, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    Object.defineProperty(grid, 'offsetHeight', { configurable: true, value: 500 });
    await click($$('.lib-pill')[2]);
    expect(grid.scrollTop).toBe(600);
    expect($('.lib-pill.on')!.textContent).toBe('1 channel');
    vi.restoreAllMocks();
  });

  it('sorts the videos from the results row and the saved items from the head, each on its own', async () => {
    await find();
    await click($('.lib-yt .mu-sort'));
    await click(screen.getAllByRole('option').find((o) => o.textContent === 'Longest first'));
    const titles = () => $$('.lib-found[data-i] .w-play').map((b) => b.getAttribute('aria-label'));
    expect(titles()).toEqual(['Play Clip 3', 'Play Clip 2', 'Play Clip 1']);
    const saved = savedNames();
    await click($('.w-sortchip'));
    await click($$('[role="option"]').find((o) => o.textContent?.startsWith('Name')));
    expect(savedNames()).not.toEqual([]);
    expect(titles()).toEqual(['Play Clip 3', 'Play Clip 2', 'Play Clip 1']);
    expect(saved).toHaveLength(4);
    expect(mixed).toHaveBeenCalledTimes(1);
  });

  it('a found item plays, saves, follows and opens its songs from here', async () => {
    await find();
    await click(within(lib()!).getByLabelText('Play Clip 2'));
    expect(useWatchStore.getState().playing).toMatchObject({ kind: 'video', id: vid(2).id });
    expect($('.lib-found .w-row.on')).not.toBeNull();
    await click(within(lib()!).getByLabelText('Save or pin Clip 3'));
    expect($('[role="menu"], .w-pop')).not.toBeNull();
    await key(document.activeElement!, 'Escape');
    expect(lib()).not.toBeNull();
    await click($$('.lib-chan button').find((b) => b.textContent === 'Follow'));
    expect(useWatchStore.getState().saved.some((i) => i.kind === 'channel' && i.id === CH)).toBe(true);
  });

  it('other words take the old results away here and in the card; the emptied box shows the whole list', async () => {
    await find();
    await write('night s');
    expect($('.lib-found')).toBeNull();
    expect($('.lib-ask b')!.textContent).toBe('night s');
    expect(field().value).toBe('night s');
    expect(useWatchSearch.getState().open).toBe(false);
    await enter();
    expect($('.lib-found')).not.toBeNull();
    await write('');
    expect(useWatchSearch.getState().open).toBe(false);
    expect($('.lib-ask')).toBeNull();
    expect($$('.lib-grid .w-item')).toHaveLength(SAVED.length);
  });

  it('list and small views are two columns in one list that scrolls down', async () => {
    await find();
    for (const [name, cls] of [['List', 'm-list'], ['Small pictures', 'm-small']] as const) {
      await click($(`.w-modes button[aria-label="${name}"]`));
      expect([...$('.lib-grid')!.classList]).toEqual(expect.arrayContaining([cls, 'two', 'stack']));
      expect($('.lib-grid')!.style.gridTemplateRows).toBe('');
      expect($('.lib-foot')).toBeNull();
      expect($$('.lib-found')).toHaveLength(6);
    }
  });

  it('a rail pick narrows the saved items and leaves YouTube as it is', async () => {
    await find();
    await click($('.lib-r[data-rail="tag:lofi"]'));
    expect(savedNames()).toEqual(['Night set 0', 'Night set 1']);
    expect($('.lib-hn')!.textContent).toBe('2 match');
    expect($$('.lib-found')).toHaveLength(6);
    expect(mixed).toHaveBeenCalledTimes(1);
  });
});

describe('a link in the box', () => {
  it('is saved on Enter; it never narrows the list and is never searched', async () => {
    await show();
    await write('https://youtu.be/Ab3dEfGh1jQ');
    expect($$('.lib-grid .w-item')).toHaveLength(SAVED.length);
    expect($('.lib-ask')).toBeNull();
    await enter();
    expect(mixed).not.toHaveBeenCalled();
    expect(useWatchStore.getState().saved.some((i) => i.id === 'Ab3dEfGh1jQ')).toBe(true);
    expect(field().value).toBe('');
  });

  it('that cannot be saved says why under the box and stays in it', async () => {
    await show();
    await write('https://example.com/x');
    await enter();
    expect($('.lib-slip')!.textContent).toBe('That is not a YouTube or Twitch link.');
    expect(field().value).toBe('https://example.com/x');
    expect(mixed).not.toHaveBeenCalled();
  });
});

describe('the history under the box', () => {
  beforeEach(() => {
    const at = Date.now();
    useSearchHistory.setState({ items: [{ words: 'night drive', at, count: 20 }, { words: 'harbor jazz', at: at - 1000, count: 8 }] as never });
    resetHistory([{ kind: 'video', id: 'Abcdefghi00', label: 'Night set 0', playedAt: at }]);
  });

  it('stays shut when the Library opens with the focus in the box; a click or Down opens it on Searched', async () => {
    await show();
    expect(document.activeElement).toBe(field());
    expect($('.lib-hist')).toBeNull();
    await click(field());
    expect($('.wh-tab.on')!.textContent).toContain('Searched');
    await key(field(), 'Escape');
    expect($('.lib-hist')).toBeNull();
    expect(lib()).not.toBeNull();
    await key(field(), 'ArrowDown');
    expect($('.lib-hist')).not.toBeNull();
    await key(field(), 'ArrowDown');
    expect(document.activeElement!.className).toContain('whs-play');
    // The card behind keeps its own list: the open state is the panel's.
    expect(useWatchSearch.getState().history).toBe(false);
    expect(within($('.lib-hist')!).queryByText(/Watch list/)).toBeNull();
  });

  it('typing narrows Searched, and closes Played', async () => {
    await show();
    await click(field());
    await write('jazz');
    expect($$('.whs-play')).toHaveLength(1);
    await write('');
    await click($$('.wh-tab').find((t) => t.textContent?.startsWith('Played')));
    expect($$('.wh-play')).toHaveLength(1);
    await write('n');
    expect($('.lib-hist')).toBeNull();
  });

  it('a searched row runs its search again and shuts the history', async () => {
    await show();
    await click(field());
    await click($$('.whs-play')[0]);
    expect(field().value).toBe('night drive');
    expect(mixed).toHaveBeenCalledWith({ query: 'night drive' });
    expect($('.lib-hist')).toBeNull();
    expect($('.lib-yt')).not.toBeNull();
  });
});

describe('pages, Escape and the way out', () => {
  it('a channel and a playlist open inside the panel, and Back returns to the same results and the button pressed', async () => {
    await find();
    await click(within(lib()!).getByLabelText('Open the channel Channel 1'));
    expect($('.chp')).not.toBeNull();
    expect(lib()!.classList.contains('songs')).toBe(true);
    expect(document.querySelector('.w-card .wcp-list')).toBeNull();
    await click($('[aria-label^="Back"]'));
    expect(lib()!.classList.contains('songs')).toBe(false);
    expect($$('.lib-found')).toHaveLength(6);
    await flush(50);
    expect(document.activeElement).toBe(within(lib()!).getByLabelText('Open the channel Channel 1'));
    await click($('.lib-found .w-songsbtn'));
    expect(useWatchSearch.getState().songs).toMatchObject({ from: 'library', id: 'PLfoundplaylist1' });
    await key($('[aria-label^="Back"]')!, 'Escape');
    expect(useWatchSearch.getState().songs).toBeNull();
    expect(lib()).not.toBeNull();
    expect(mixed).toHaveBeenCalledTimes(1);
  });

  it('Escape closes the panel last; the card stands on the same results with the focus on the button', async () => {
    await find();
    await key(field(), 'Escape');
    await flush(50);
    expect(lib()).toBeNull();
    expect(document.querySelector('.w-card .ws')).not.toBeNull();
    expect(cardBox().value).toBe('night');
    expect(document.activeElement).toBe(document.querySelector('.w-openlib'));
    expect(mixed).toHaveBeenCalledTimes(1);
  });
});

describe('every state, in the words of the card', () => {
  const fails = (code: string) => mixed.mockImplementation(() => Promise.reject(new Error(code)));

  it('says it is searching, and what to do when nothing was found', async () => {
    let done: (a: YtMixedSearch) => void = () => undefined;
    mixed.mockImplementation(() => new Promise((r) => (done = r)));
    mocks.set('wall2_ytmusic_search', () => ({ items: [], state: 'ok', left: 57 }));
    await find('zebra');
    expect($('.lib-say')!.textContent).toBe('Searching YouTube');
    done(answer({ channel: null, playlists: [], videos: [] }));
    await flush();
    expect($('.lib-say')!.textContent).toBe('Nothing found. Try other words.');
    expect(pills()).toEqual([]);
  });

  it('keeps the saved matches when YouTube cannot answer, and Tools opens over a closed panel', async () => {
    fails('not set up');
    await find();
    expect(savedNames()).toHaveLength(4);
    expect($('.yt-state')).not.toBeNull();
    await click(within(lib()!).getByText('Open Tools'));
    expect(useToolsStore.getState().open).toBe(true);
    expect(lib()).toBeNull();
  });

  it('says so when no searches are left', async () => {
    left = 0;
    fails('quota');
    await find();
    expect($('.lib-left')!.textContent).toMatch(/^(0|No|none).*left today/i);
    expect($('.yt-state')!.textContent).toContain('Searches are used up until midnight Pacific.');
  });

  it('a call holds every found item, and says why', async () => {
    await find();
    await act(async () => useSignalStore.setState({ call: { app: 'Teams' } as never }));
    await click(within(lib()!).getByLabelText('Play Clip 2'));
    expect(within(lib()!).getByLabelText('Play Clip 2').getAttribute('aria-disabled')).toBe('true');
    expect(useWatchStore.getState().playing).toBeNull();
  });
});
