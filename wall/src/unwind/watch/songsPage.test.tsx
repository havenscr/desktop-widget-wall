import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtmRow } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { HoverTipLayer } from '../../ui/HoverTip';
import { usePlaceStore } from '../../state/places';
import { MAX_PAGES } from '../ytmusic/model';
import { resetYoutubeStatus } from '../ytmusic/status';
import { resetChannelBrowse } from './channelBrowse';
import { resetHistory } from './history';
import { closeLibraryMenu, useLibraryMenu } from './libraryMenuModel';
import { OWN_KEY, resetOwnLists, useOwnLists } from './ownLists';
import { resetOwnPlay, setFollow, useOwnPlay } from './ownPlay';
import { PINS_KEY, resetPins } from './pins';
import { resetPlayModes } from './playModes';
import { resetYtCovers } from './PlaylistCover';
import { usePlaylistNow } from './playlistNow';
import { SAVED_KEY } from './saved';
import { closeWatchSearch, openChannelPage, resetWatchSearch, useWatchSearch } from './searchStore';
import { resetSongJump, useSongJump } from './songJump';
import { closeSongs, openList, resetSongs, useSongRows } from './songsOpen';
import { resetWatch, useWatchStore } from './store';
import { UnwindView } from './testView';

vi.setConfig({ testTimeout: 20_000 });

const PL = { kind: 'playlist' as const, id: 'PLmockPlaylist0001', label: 'Weekend list' };
const MUSIC = { kind: 'playlist' as const, id: 'RDCLAK5uy_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', label: 'Electronic Euphoria' };
const ALBUM = `OLAK5uy_${'a'.repeat(33)}`;
const OWN = 'abcdefghijkl';
const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const vid = (n: number) => `mock${String(n).padStart(7, '0')}`;
const row = (n: number, over: object = {}) => ({ id: vid(n), title: `Song ${n}`, channel: `Maker ${n}`, seconds: 60 + n, thumb: null, playable: 'yes', ...over });
let total = 120;
let reads: { id: string; token: unknown; fresh: unknown }[] = [];
let answer: (id: string, from: number) => unknown;
const w = () => useWatchStore.getState();
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const flush = async (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const click = async (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to click');
  act(() => void (el as HTMLElement).click());
  await flush();
};
const open = async (ref: Parameters<typeof openList>[0] = { kind: 'playlist', id: PL.id }) => {
  let ok = false;
  act(() => void (ok = openList(ref)));
  await flush();
  return ok;
};
const page = () => $('.w-songspage');
const rows = () => $$('.w-songspage .yt-row');
/** The scroll box as a browser measures it, for every size read from here on: 600 px on view unless told, `height` px of rows. */
const measure = (height: () => number, view: () => number = () => 600) => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('yt-rowscroll') ? view() : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('yt-rowscroll') ? Math.max(view(), height()) : 0;
  });
};
const hover = async (el: HTMLElement) => {
  act(() => void fireEvent.mouseEnter(el));
  await flush(2000);
  const text = $('.hover-tip')?.textContent;
  act(() => void fireEvent.mouseLeave(el));
  return text;
};
/** The scroll box as a browser would measure it: 600 px of rows on view, near the end of what is drawn. */
const scrollToEnd = async () => {
  const box = $('.w-songspage .yt-rowscroll')!;
  Object.defineProperties(box, { scrollHeight: { value: 2100, configurable: true }, clientHeight: { value: 600, configurable: true }, scrollTop: { value: 1500, configurable: true, writable: true } });
  fireEvent.scroll(box);
  await flush();
};
const escape = async () => {
  act(() => void fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }));
  await flush(10);
};

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  total = 120;
  reads = [];
  answer = (_id, from) => ({ items: Array.from({ length: Math.min(50, total - from) }, (_, i) => row(from + i + 1)), next: from + 50 < total ? `p${from + 50}` : null });
  localStorage.setItem(SAVED_KEY, JSON.stringify([PL, MUSIC, { kind: 'own', id: OWN, label: 'Mine' }, { kind: 'video', id: 'Ab3dEfGh1jK', label: 'A video' }]));
  localStorage.setItem(OWN_KEY, JSON.stringify({ v: 1, lists: { [OWN]: { items: [{ id: vid(1), title: 'First', channel: 'Someone', seconds: 61 }, { id: vid(2) }, { id: vid(3), title: 'Third' }], shuffle: false, repeat: false } } }));
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 50 }));
  mocks.set('wall2_youtube_items', (a) => {
    const args = a as { playlistId: string; pageToken?: string | null; fresh?: boolean };
    reads.push({ id: args.playlistId, token: args.pageToken ?? null, fresh: args.fresh ?? false });
    return answer(args.playlistId, args.pageToken ? Number(args.pageToken.slice(1)) : 0);
  });
  resetWatch();
  resetChannelBrowse();
  resetOwnLists();
  resetOwnPlay();
  resetPlayModes();
  resetSongJump();
  resetSongs();
  resetYoutubeStatus();
  resetYtCovers();
  resetPins();
  resetHistory([]);
  closeWatchSearch();
  resetWatchSearch();
  useSignalStore.setState({ call: null });
  usePlaceStore.setState({ active: 'unwind' });
  w().setTab('watch');
  render(<UnwindView />);
  await flush();
  reads = [];
});
afterEach(() => {
  cleanup();
  resetSongs();
  resetSongJump();
  resetOwnPlay();
  resetWatch();
  closeWatchSearch();
  resetYoutubeStatus();
  resetYtCovers();
  mocks.clear();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('opening the page', () => {
  it('reads page one once, shows 50 rows with number, title, artist and length, and takes the focus', async () => {
    expect(await open()).toBe(true);
    expect(reads).toEqual([{ id: PL.id, token: null, fresh: false }]);
    expect(rows()).toHaveLength(50);
    expect([...rows()[1]!.querySelectorAll('.yt-n, .yt-title, .yt-chan, .yt-len')].map((e) => e.textContent)).toEqual(['2', 'Song 2', 'Maker 2', '1:02']);
    expect(document.activeElement).toBe(page());
    expect($('.w-card')!.classList.contains('songs')).toBe(true);
    expect($('.w-songspage .sp-name')!.textContent).toBe('Weekend list');
    await flush(120_000);
    expect(reads).toHaveLength(1);
  });

  it('refuses a bad id, a channel and a playlist the wall does not have', async () => {
    expect(await open({ kind: 'playlist', id: 'nope' })).toBe(false);
    expect(await open({ kind: 'own', id: 'zzzzzzzzzzzz' })).toBe(false);
    expect(page()).toBeNull();
    expect(reads).toEqual([]);
  });

  it('reads the next 50 near the end of the rows, and stops at the last page', async () => {
    await open();
    await scrollToEnd();
    expect(reads.map((r) => r.token)).toEqual([null, 'p50']);
    expect(rows()).toHaveLength(100);
    await scrollToEnd();
    await scrollToEnd();
    expect(reads).toHaveLength(3);
    expect(rows()).toHaveLength(120);
    expect($('.w-songspage .sp-line')!.textContent).toBe('120 videos');
  });

  it('reads on while the rows do not fill the page, one page at a time, and stops once they can scroll', async () => {
    // Every page repeats the first ten songs, so the rows grow by one a page: 11, then 12, then 13.
    answer = (_id, from) => ({ items: [...Array.from({ length: 49 }, (_, i) => row((i % 10) + 1)), row(100 + from)], next: `p${from + 50}` });
    measure(() => rows().length * 48);
    await open();
    await flush(1000);
    // 12 rows of 48 px fit in 600 px, 13 do not.
    expect(rows()).toHaveLength(13);
    expect(reads.map((r) => r.token)).toEqual([null, 'p50', 'p100']);
    await flush(60_000);
    expect(reads).toHaveLength(3);
  });

  it('never reads on before the page has a size, after a failed read or past its limit', async () => {
    answer = (_id, from) => ({ items: [row(1)], next: `p${from + 50}` });
    // No size yet: nothing is measured.
    await open();
    expect(reads).toHaveLength(1);
    act(() => closeSongs());
    reads = [];
    measure(() => 48);
    await open();
    await flush(1000);
    expect(reads).toHaveLength(MAX_PAGES);
    act(() => closeSongs());
    reads = [];
    answer = (_id, from) => {
      if (from > 0) throw 'down';
      return { items: [row(1)], next: 'p50' };
    };
    await open();
    await flush(60_000);
    expect(reads).toHaveLength(2);
  });

  it('reads on from a first page with no rows, although the placeholder rows fill the page', async () => {
    answer = (_id, from) => (from < 100 ? { items: [], next: `p${from + 50}` } : { items: Array.from({ length: 30 }, (_, i) => row(i + 1)), next: 'p150' });
    // The browser measures the placeholders, taller than the page, until the songs take their place.
    measure(() => 2100);
    await open();
    await flush(1000);
    expect(reads.map((r) => r.token)).toEqual([null, 'p50', 'p100']);
    expect(rows()).toHaveLength(30);
  });

  it('reads on when the page grows past its rows, and not for a size that still scrolls', async () => {
    const seen = new Set<() => void>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: () => void) {}
        observe = () => void seen.add(this.cb);
        unobserve = () => {};
        disconnect = () => void seen.delete(this.cb);
      },
    );
    const resize = async () => {
      act(() => [...seen].forEach((cb) => cb()));
      await flush(1000);
    };
    answer = (_id, from) => ({ items: Array.from({ length: 15 }, (_, i) => row(from + i + 1)), next: from < 100 ? `p${from + 50}` : null });
    let height = 600;
    measure(() => rows().length * 48, () => height);
    await open();
    await flush(1000);
    expect(reads).toHaveLength(1);
    height = 700;
    await resize();
    expect(reads).toHaveLength(1);
    height = 800;
    await resize();
    expect(reads.map((r) => r.token)).toEqual([null, 'p50']);
    act(() => closeSongs());
    await flush();
    vi.unstubAllGlobals();
  });

  it('stops at the page limit and says so', async () => {
    await open();
    act(() => useSongRows.setState({ pages: MAX_PAGES }));
    await scrollToEnd();
    expect(reads).toHaveLength(1);
    expect($('.w-songspage .yt-cap')!.textContent).toBe(`Showing the first ${(MAX_PAGES * 50).toLocaleString('en-US')}`);
  });

  it('names a count it was told, "50+" while more pages wait, and YouTube Music for its own lists', async () => {
    await open();
    expect($('.w-songspage .sp-line')!.textContent).toBe('50+ videos');
    await open({ kind: 'playlist', id: MUSIC.id, count: 70 });
    expect($('.w-songspage .sp-line')!.textContent).toBe('YouTube Music · 70 songs');
    expect($('.w-songspage .sp-kick')!.textContent).toBe('Playlist');
    expect($('.w-songspage .yt-songthumb.square')).not.toBeNull();
    expect($('.w-songspage .yt-openyt')!.getAttribute('aria-label')).toBe('Open in YouTube Music');
    await open({ kind: 'playlist', id: ALBUM, name: 'A record', count: 1 });
    expect($('.w-songspage .sp-kick')!.textContent).toBe('Album');
    expect($('.w-songspage .sp-line')!.textContent).toBe('YouTube Music · 1 song');
  });

  it('opens while another tab or place shows: the Watch card keeps the page it is drawn with', async () => {
    act(() => w().setTab('listen'));
    await flush();
    expect($('.w-card')).toBeNull();
    await open();
    expect(w().tab).toBe('watch');
    expect(page()).not.toBeNull();
    expect(rows()).toHaveLength(50);
    // The next time the card is drawn it starts from the list.
    act(() => w().setTab('listen'));
    await flush();
    act(() => w().setTab('watch'));
    await flush();
    expect(page()).toBeNull();
  });

  it('leaves the playlist editor and the follow view first', async () => {
    act(() => {
      useOwnLists.getState().setOpen(OWN);
      setFollow(true);
    });
    await flush();
    await open();
    expect(useOwnLists.getState().open).toBeNull();
    expect(useOwnPlay.getState().follow).toBe(false);
    expect(page()).not.toBeNull();
  });
});

describe('a playlist made on the wall', () => {
  it('has the same page with no read, no Refresh, no Open in YouTube and no Pin', async () => {
    await open({ kind: 'own', id: OWN });
    expect(reads).toEqual([]);
    expect(rows().map((r) => r.querySelector('.yt-title')!.textContent)).toEqual(['First', 'YouTube video', 'Third']);
    expect($('.w-songspage .sp-line')!.textContent).toBe('3 videos');
    expect($$('.w-songspage :is(.yt-refresh, .yt-openyt, .yt-pin)')).toHaveLength(0);
    await click(rows()[2]!.querySelector('button'));
    expect(w().source).toBe('own');
    expect(w().playing?.id).toBe(vid(3));
    expect(rows()[2]!.classList.contains('on')).toBe(true);
  });

  it('never holds a video twice, so the row of a video is one row', async () => {
    const stored = [1, 2, 1, 3, 2].map((n) => ({ id: vid(n) }));
    localStorage.setItem(OWN_KEY, JSON.stringify({ v: 1, lists: { [OWN]: { items: stored, shuffle: false, repeat: false } } }));
    act(() => useOwnLists.getState().load());
    expect(useOwnLists.getState().addVideo(OWN, { id: vid(2) })).toBe('That video is already in this playlist.');
    await open({ kind: 'own', id: OWN });
    expect(rows()).toHaveLength(3);
    await click(rows()[1]!.querySelector('button'));
    expect(rows().map((r) => r.classList.contains('on'))).toEqual([false, true, false]);
  });

  it('says what Play will do: in order from the top, or mixed once its shuffle is on', async () => {
    render(<HoverTipLayer />);
    await open({ kind: 'own', id: OWN });
    const play = () => $('.w-songspage .yt-playall')!;
    expect(await hover(play())).toBe('Play it on the wall from the top');
    expect(await hover($('.w-songspage .yt-shuffle')!)).toBe('Play it in a random order, and keep shuffle on for this playlist');
    await click($('.w-songspage .yt-shuffle'));
    expect(useOwnLists.getState().lists[OWN]!.shuffle).toBe(true);
    expect($('.w-songspage .sp-line')!.textContent).toBe('3 videos · Shuffle is on');
    expect(await hover(play())).toBe('Play it on the wall in a random order: shuffle is on for this playlist');
    expect(await hover($('.w-songspage .yt-shuffle')!)).toBe('Play it in a random order');
    act(() => useOwnLists.getState().setShuffle(OWN, false));
    expect($('.w-songspage .sp-line')!.textContent).toBe('3 videos');
    expect(await hover(play())).toBe('Play it on the wall from the top');
  });
});

describe('playing from the page', () => {
  it('Play plays as the row does, Shuffle asks for Watch shuffle with it', async () => {
    await open();
    await click($('.w-songspage .yt-playall'));
    expect(w().playing).toMatchObject({ kind: 'playlist', id: PL.id });
    expect(useSongJump.getState().want).toBeNull();
    expect(page()).not.toBeNull();
    await click($('.w-songspage .yt-shuffle'));
    // Applied once the player runs (songJump.test.tsx).
    expect(useSongJump.getState().want).toMatchObject({ key: `playlist:${PL.id}`, shuffle: true });
  });

  it('a pressed row asks for that song of that place', async () => {
    await open();
    await click(rows()[6]!.querySelector('button'));
    expect(w().playing).toMatchObject({ kind: 'playlist', id: PL.id });
    expect(useSongJump.getState().want).toMatchObject({ video: vid(7), place: 6 });
  });

  it('marks the playing row by the id the player names, not by its place', async () => {
    await open();
    await click($('.w-songspage .yt-playall'));
    act(() => {
      usePlaylistNow.setState({ key: `playlist:${PL.id}`, ids: [vid(9), vid(4), vid(1)], title: null });
      w().setReport({ started: true, time: 3, duration: 60, count: 3, index: 1 });
    });
    expect(rows().filter((r) => r.classList.contains('on')).map((r) => r.querySelector('.yt-title')!.textContent)).toEqual(['Song 4']);
    expect($('.w-songspage .yt-row.on [aria-current="true"]')).not.toBeNull();
  });

  it('a row the player does not have says so', async () => {
    await open();
    act(() => useSongJump.setState({ missing: { key: `playlist:${PL.id}`, video: vid(3), place: 2 } }));
    expect(rows()[2]!.querySelector('.yt-len')!.textContent).toBe('Not in the player');
    act(() => useSongJump.setState({ missing: null }));
    expect(rows()[2]!.querySelector('.yt-len')!.textContent).toBe('1:03');
  });

  it('a row that cannot play is greyed with its words and has no button', async () => {
    answer = () => ({ items: [row(1), row(2, { playable: 'embed' }), row(3, { id: 'bad id' })], next: null });
    await open();
    expect(rows()[1]!.classList.contains('off')).toBe(true);
    expect(rows()[1]!.querySelector('button')).toBeNull();
    expect(rows()[1]!.querySelector('.yt-len')!.textContent).toBe('Only on YouTube');
    expect(rows()[2]!.querySelector('button')).toBeNull();
  });

  it('waits while a call is on', async () => {
    await open();
    act(() => useSignalStore.setState({ call: { app: 'teams' } as never }));
    expect($('.w-songspage .yt-playall')!.getAttribute('aria-disabled')).toBe('true');
    await click($('.w-songspage .yt-playall'));
    await click(rows()[0]!.querySelector('button'));
    expect(w().playing).toBeNull();
  });
});

describe('when the read fails', () => {
  it.each([
    ['sign in again', 'YouTube needs a new sign-in.'],
    ['not found', 'This playlist is gone.'],
  ])('%s: shows its line with Open in YouTube still usable', async (error, line) => {
    answer = () => {
      throw new Error(error);
    };
    await open();
    expect($('.w-songspage .yt-state')!.textContent).toContain(line);
    // Nothing was counted, so no "0 videos".
    expect($('.w-songspage .sp-line')!.textContent).toBe('YouTube');
    expect(($('.w-songspage .yt-openyt') as HTMLButtonElement).disabled).toBe(false);
  });

  it('an empty playlist says so and Play is off; Refresh asks YouTube again', async () => {
    answer = () => ({ items: [], next: null });
    await open();
    expect($('.w-songspage .yt-rowscroll')!.textContent).toBe('No videos in this playlist.');
    expect($('.w-songspage .yt-playall')!.getAttribute('aria-disabled')).toBe('true');
    await click($('.w-songspage .yt-refresh'));
    expect(reads.map((r) => r.fresh)).toEqual([false, true]);
  });
});

describe('the openers, and the way back to each', () => {
  const chevron = (label: string, host = '.w-card') => $$(`${host} .w-songsbtn`).find((b) => b.getAttribute('aria-label') === `Songs in ${label}`);

  it('a row chevron opens it and gets the focus back; the row itself still plays', async () => {
    for (const [label, kind] of [['Weekend list', 'playlist'], ['Mine', 'own']] as const) {
      await click(chevron(label));
      expect(useWatchSearch.getState().songs).toMatchObject({ kind, from: 'list' });
      expect(w().playing).toBeNull();
      expect($('.sp-backlabel')!.textContent).toBe('Watch list');
      await escape();
      expect(page()).toBeNull();
      expect(document.activeElement).toBe(chevron(label));
    }
    expect(chevron('A video')).toBeUndefined();
    await click($$('.w-card .w-play').find((b) => b.textContent!.includes('Weekend list')));
    expect(page()).toBeNull();
    expect(w().playing?.id).toBe(PL.id);
  });

  it('the back arrow does the same as Escape', async () => {
    await click(chevron('Weekend list'));
    await click($('.w-songspage .sp-back'));
    await flush(10);
    expect(page()).toBeNull();
    expect(document.activeElement).toBe(chevron('Weekend list'));
  });

  it('a row that is gone when the page closes leaves the focus in the list', async () => {
    await open({ kind: 'playlist', id: PL.id, opener: 'songs:gone' });
    act(() => closeSongs());
    await flush(10);
    expect((document.activeElement as HTMLElement).matches('.w-card .w-play, .w-card .w-paste')).toBe(true);
  });

  it('"Songs" comes first in the row menu', async () => {
    act(() => void fireEvent.contextMenu($$('.w-card .w-play').find((b) => b.textContent!.includes('Weekend list'))!));
    await flush();
    const items = $$('[role="menu"] [role="menuitem"]');
    expect(items[0]!.textContent).toBe('Songs');
    await click(items[0]);
    await flush(50);
    expect(useWatchSearch.getState().songs?.id).toBe(PL.id);
    expect(document.activeElement).toBe(page());
    await escape();
    expect(document.activeElement).toBe(chevron('Weekend list'));
  });

  it('a video has no "Songs" in its menu', async () => {
    act(() => void fireEvent.contextMenu($$('.w-card .w-play').find((b) => b.textContent!.includes('A video'))!));
    await flush();
    expect($$('[role="menu"] [role="menuitem"]').map((e) => e.textContent)).not.toContain('Songs');
  });

  it('the Library holds the page itself: Back returns to it as it was, and closing it ends the page', async () => {
    act(() => void fireEvent.pointerEnter($('.w-card')!));
    await flush(2000);
    await click($('.w-openlib'));
    await flush(600);
    fireEvent.change($('.lib-filter')!, { target: { value: 'week' } });
    const grid = $('.lib-grid');
    await click(chevron('Weekend list', '.lib'));
    await flush(600);
    expect($('.lib .w-songspage')!.contains(document.activeElement)).toBe(true);
    expect($('.w-card .w-songspage')).toBeNull();
    expect($('.w-card .w-list')).not.toBeNull();
    expect($('.lib .sp-back')!.getAttribute('aria-label')).toBe('Back to Library');
    await escape();
    await flush(600);
    expect($('.lib .w-songspage')).toBeNull();
    expect($('.lib-grid')).toBe(grid);
    expect(($('.lib-filter') as HTMLInputElement).value).toBe('week');
    expect(document.activeElement).toBe(chevron('Weekend list', '.lib'));
    await click(chevron('Weekend list', '.lib'));
    await flush(600);
    await click($('.lib-close'));
    await flush(600);
    expect($('.lib')).toBeNull();
    expect(useWatchSearch.getState().songs).toBeNull();
  });

  it('a channel page is still there, under the songs page, with its tab', async () => {
    const list = { id: 'PLfoundplaylist1', title: 'List 1', count: 11, thumb: null };
    mocks.set('wall2_youtube_channel_feeds', () => []);
    mocks.set('wall2_youtube_channel_playlists', () => ({ items: [list], total: 1 }));
    act(() => void openChannelPage({ id: CH, name: 'Lofi Harbor' }, 'songs:x'));
    await flush(2000);
    await click($('#wcp-tab-playlists'));
    await flush(500);
    const chev = $('.wcp-item .w-songsbtn');
    await click(chev);
    expect($('.wcp')!.hidden).toBe(true);
    expect(useWatchSearch.getState().songs).toMatchObject({ id: list.id, name: 'List 1', count: 11, from: 'channel' });
    await escape();
    expect($('.wcp')!.hidden).toBe(false);
    expect($('#wcp-tab-playlists')!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe($('.wcp-item .w-songsbtn'));
  });

  it('the results and the YouTube Music shelf open it, Back says Results and returns to them', async () => {
    const shelf: YtmRow = { kind: 'album', id: ALBUM, title: 'A record', artist: 'Someone', count: 9, thumb: null } as never;
    mocks.set('wall2_ytmusic_search', () => ({ items: [shelf], state: 'ok', left: 57 }));
    mocks.set('wall2_youtube_search_mixed', () => ({ channel: null, playlists: [{ id: 'PLfoundplaylist1', title: 'List 1', count: 11, thumb: null, channel: 'Maker', channelId: CH }], videos: [row(1)], searchesLeft: 19 }));
    act(() => void fireEvent.change($('.w-paste')!, { target: { value: 'lofi beats' } }));
    await flush();
    await click($('.w-add'));
    await flush(1000);
    for (const label of ['List 1', 'A record']) {
      await click(chevron(label));
      expect($('.sp-backlabel')!.textContent).toBe('Results');
      expect($('.ws')).toBeNull();
      await escape();
      expect($('.ws')).not.toBeNull();
      await flush(50);
      expect(document.activeElement).toBe(chevron(label));
    }
  });

  it('a pinned playlist has "Songs" in its menu, a pinned video does not', async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify([{ kind: 'playlist', id: PL.id, name: 'Weekend list' }, { kind: 'video', id: 'Ab3dEfGh1jK', name: 'A video' }, null]));
    act(() => resetPins());
    await flush();
    const pins = $$('.u-pin');
    act(() => void fireEvent.contextMenu(pins[1]!));
    await flush();
    expect($$('.u-pin-menu [role="menuitem"]').map((e) => e.textContent)).not.toContain('Songs');
    await escape();
    act(() => void fireEvent.contextMenu($$('.u-pin')[0]!));
    await flush();
    await click($$('.u-pin-menu [role="menuitem"]').find((e) => e.textContent === 'Songs'));
    await flush(50);
    expect(page()).not.toBeNull();
    expect(page()!.contains(document.activeElement)).toBe(true);
    await escape();
    expect(document.activeElement).toBe($$('.u-pin')[0]);
    // The same with results on the card: the pins are outside them.
    act(() => useWatchSearch.setState({ open: true, query: 'rain', found: { channel: null, playlists: [], videos: [], loading: false, problem: null } }));
    await flush();
    act(() => void fireEvent.contextMenu($$('.u-pin')[0]!));
    await flush();
    await click($$('.u-pin-menu [role="menuitem"]').find((e) => e.textContent === 'Songs'));
    await flush(50);
    await escape();
    expect(useWatchSearch.getState().open).toBe(true);
    expect(document.activeElement).toBe($$('.u-pin')[0]);
  });

  it('the now-playing name opens its playlist, the wall\'s own by its line; a video\'s name does not', async () => {
    act(() => w().play(w().saved[0]!));
    await flush();
    const title = $('button.w-title');
    expect(title!.getAttribute('aria-label')).toBe('Songs in Weekend list');
    await click(title);
    expect(useWatchSearch.getState().songs).toMatchObject({ kind: 'playlist', id: PL.id });
    await escape();
    expect(document.activeElement).toBe($('button.w-title'));
    await open({ kind: 'own', id: OWN });
    await click($('.w-songspage .yt-playall'));
    await escape();
    await click($('.w-ownlink'));
    expect(useWatchSearch.getState().songs).toMatchObject({ kind: 'own', id: OWN });
    await escape();
    act(() => w().play(w().saved[3]!));
    await flush();
    expect($('button.w-title')).toBeNull();
  });
});

describe('Escape while a video plays', () => {
  it('closes the page and never stops the video', async () => {
    act(() => w().play(w().saved[0]!));
    await open();
    expect(document.activeElement).toBe(page());
    await escape();
    expect(page()).toBeNull();
    expect(w().playing?.id).toBe(PL.id);
  });
});

describe('Escape with a menu open', () => {
  const menu = (into: Element) => {
    const el = document.createElement('div');
    el.className = 'w-pop u-pin-menu u-lib-menu';
    into.append(el);
    return el;
  };

  it('goes back when the menu is elsewhere on the wall, and waits for one of its own card', async () => {
    await open();
    const own = menu($('.w-card')!);
    await escape();
    expect(page()).not.toBeNull();
    own.remove();
    const other = menu(document.body);
    await escape();
    expect(page()).toBeNull();
    other.remove();
  });

  it('waits for the Pin chooser opened from the page, which is drawn outside the card', async () => {
    await open();
    await click($('.w-songspage .yt-pin'));
    expect(useLibraryMenu.getState().open).not.toBeNull();
    act(() => page()!.focus());
    await escape();
    expect(page()).not.toBeNull();
    act(() => closeLibraryMenu());
    await escape();
    expect(page()).toBeNull();
  });
});

describe('a page that was left', () => {
  it('never takes a late answer', async () => {
    let send: (v: unknown) => void = () => {};
    mocks.set('wall2_youtube_items', () => new Promise((ok) => (send = ok)));
    await open();
    act(() => closeSongs());
    await open({ kind: 'own', id: OWN });
    send({ items: [row(1)], next: null });
    await flush();
    expect(useSongRows.getState().items).toEqual([]);
    expect(rows()).toHaveLength(3);
  });
});
