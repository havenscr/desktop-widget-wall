import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetNowPlaying } from '../../music/store';
import type { YoutubeStatus, YtmDiscover, YtmDiscoverItem, YtmHealth, YtmRow } from '../../music/youtube';
import { usePlaceStore } from '../../state/places';
import { useToolsStore } from '../../tools/store';
import { HoverTipLayer, hideTip } from '../../ui/HoverTip';
import { resetLastPlayed } from '../lastPlayed';
import { resetListenSource, useListenSource } from '../spotify/model';
import { resetSpotifyStatus } from '../spotify/status';
import { playerLink } from '../watch/PlayerFrame';
import { resetSongs } from '../watch/songsOpen';
import { resetWatch, useWatchStore } from '../watch/store';
import { UnwindView } from '../watch/testView';
import { ASK_EVERY_MS, MAX_SHELF, MOODS, checkedShelf, problemLine, useDiscover } from './discoverStore';
import { DISCOVER_LINE, EMPTY_LINE, LIKED_LINE, MAX_MUSIC, MUSIC_KEY, PLAYLISTS_LINE, UPNEXT_LINE, parseMusicLists, resetMusicForTests, saveCover, staleIds, useMusicLists, type MusicList } from './musicLists';
import { openList } from './openList';
import { resetQueue, useYtQueue } from './queue';
import { resetYoutubeStatus } from './status';
import { resetLibrary, setTab, tabOf, useYtLibrary } from './store';
import { DiscoverDownChip } from './YtmDownChip';
import { YtMusicSide } from './YtMusicSide';
import { useYtmSearch } from './ytmSearchStore';

vi.setConfig({ testTimeout: 30_000 });

const NOW = new Date('2026-11-14T22:30:00-08:00');
const signedIn: YoutubeStatus = { setup: true, signedIn: true, reason: null, searchesLeft: 100 };
const health = (over: Partial<YtmHealth> = {}): YtmHealth => ({ state: 'ok', since: null, reason: null, lastOk: null, canaryAt: null, on: true, left: 20, until: null, back: null, ...over }) as YtmHealth;
const albumId = (n: number) => `OLAK5uy_${String(n).padStart(33, 'a')}`;
const videoId = (n: number) => `new${String(n).padStart(8, '0')}`;
const album = (n: number): YtmDiscoverItem => ({ kind: 'album', id: albumId(n), title: `Album ${n}`, word: n % 2 ? 'Single' : 'Album', by: `Artist ${n}`, thumb: null });
const video = (n: number): YtmDiscoverItem => ({ kind: 'video', id: videoId(n), title: `Video ${n}`, word: null, by: `Maker ${n}`, thumb: null });
const many = (n: number, make: (i: number) => YtmDiscoverItem) => Array.from({ length: n }, (_, i) => make(i));
const good = (over: Partial<YtmDiscover> = {}): YtmDiscover => ({
  albums: { title: 'New albums & singles', items: many(6, album) },
  videos: { title: 'New music videos', items: many(6, video) },
  moods: [...MOODS, 'Jazz', 'Pop'],
  readAt: Math.floor(NOW.getTime() / 1000) - 3600,
  stale: false,
  problem: null,
  health: health(),
  ...over,
});
const none = (over: Partial<YtmDiscover>): YtmDiscover => good({ albums: null, videos: null, moods: [], readAt: null, stale: true, ...over });
let answer: YtmDiscover | Error = good();
let reads = 0;
const searches: unknown[] = [];
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
async function open(tab = 'Discover') {
  render(
    <>
      <YtMusicSide tall={false} remote={null} />
      <DiscoverDownChip />
      <HoverTipLayer />
    </>,
  );
  await flush(10);
  fireEvent.click(screen.getByRole('tab', { name: tab }));
  await flush(10);
  await flush(10);
}
const shelf = (name: string) => screen.getByRole('region', { name });
const names = (el: HTMLElement) => [...el.querySelectorAll('.sp-tname2')].map((e) => e.textContent);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  answer = good();
  reads = 0;
  searches.length = 0;
  resetWatch();
  resetSongs();
  resetQueue();
  resetLibrary();
  resetListenSource();
  resetSpotifyStatus();
  resetYoutubeStatus();
  resetMusicForTests();
  useDiscover.setState(useDiscover.getInitialState());
  useYtmSearch.setState({ health: null, results: {} });
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  playerLink.send = () => true;
  mocks.set('get_now_playing', () => null);
  mocks.set('wall2_youtube_status', () => signedIn);
  mocks.set('wall2_youtube_playlists', () => ({ items: [], next: null }));
  mocks.set('wall2_youtube_liked', () => ({ items: [], next: null }));
  mocks.set('wall2_youtube_items', () => ({ items: [], next: null }));
  mocks.set('wall2_youtube_played', () => []);
  mocks.set('wall2_youtube_list_info', () => []);
  mocks.set('wall2_ytmusic_discover', () => {
    reads += 1;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  mocks.set('wall2_ytmusic_discover_health', () => health({ state: 'down', since: Math.floor(NOW.getTime() / 1000) }));
  mocks.set('wall2_ytmusic_search', (a) => {
    searches.push(a);
    const items: YtmRow[] = [{ kind: 'playlist', id: 'RDCLAK5uy_abcdefghijklmnopqrstuvwxyz012345', title: 'Night Drive', by: 'YouTube Music', count: 80, year: null, thumb: null }];
    return { items, state: 'ok', left: 20 };
  });
});
afterEach(() => {
  cleanup();
  hideTip(true);
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  resetLastPlayed();
  resetQueue();
  resetLibrary();
  resetMusicForTests();
  localStorage.clear();
});

it('an old tab id opens the tab that took its place, and anything else opens My playlists', () => {
  expect(['foryou', 'music', 'playlists', 'liked', 'upnext', 'discover', 'saved'].map(tabOf)).toEqual(['discover', 'saved', 'playlists', 'liked', 'upnext', 'discover', 'saved']);
  expect([undefined, null, 7, '', 'toString', 'charts'].map(tabOf)).toEqual(Array(6).fill('playlists'));
  setTab('foryou' as never);
  expect(useYtLibrary.getState().tab).toBe('discover');
  setTab('music' as never);
  expect(useYtLibrary.getState().tab).toBe('saved');
});

it('every tab opens with one plain line that says what it is', async () => {
  await open();
  const lines: (string | null)[] = [];
  for (const name of ['Discover', 'Saved', 'My playlists', 'Liked', 'Up next']) {
    fireEvent.click(screen.getByRole('tab', { name }));
    await flush(10);
    const all = document.querySelectorAll('.yt-tabline');
    expect(all, name).toHaveLength(1);
    lines.push(all[0]!.textContent);
  }
  expect(lines).toEqual([DISCOVER_LINE, EMPTY_LINE, PLAYLISTS_LINE, LIKED_LINE, UPNEXT_LINE]);
});

it('lists kept before the tabs changed still read as they were', () => {
  const old = [{ id: 'PLabcdefghijklmnopqrstuvwxyz012345', title: 'Old mix', count: 12, addedAt: 1_700_000_000_000, infoAt: 1_700_000_000_000, icon: 'moon', tint: 'teal' }];
  const read = parseMusicLists(JSON.stringify(old));
  expect(read).toHaveLength(1);
  expect(read[0]).toMatchObject({ id: old[0]!.id, title: 'Old mix', count: 12 });
  expect(MUSIC_KEY).toBe('wall2-ytmusic-lists');
});

it('shows a row of each shelf at rest, under its own heading, and See all shows the rest', async () => {
  await open();
  expect(names(shelf('New albums and singles'))).toEqual(['Album 0', 'Album 1', 'Album 2', 'Album 3']);
  expect([...shelf('New albums and singles').querySelectorAll('.sp-tline')].map((e) => e.textContent).slice(0, 2)).toEqual(['Album · Artist 0', 'Single · Artist 1']);
  expect(names(shelf('New music videos'))).toEqual(['Video 0', 'Video 1', 'Video 2', 'Video 3']);
  fireEvent.click(screen.getByRole('button', { name: 'See all, New albums and singles' }));
  expect(names(shelf('New albums and singles'))).toHaveLength(6);
});

it('a shelf holds 24 covers at most, none twice and none with a bad id', () => {
  const s = checkedShelf({ title: 'x', items: [album(1), album(1), { ...album(2), id: 'PLnotanalbum000000000' }, { ...video(1), id: 'short' }, { ...album(3), title: ' ' }, null as never, ...many(60, (i) => album(i + 10))] });
  expect(s!.items).toHaveLength(MAX_SHELF);
  expect(MAX_SHELF).toBe(24);
  expect(s!.items.slice(0, 2).map((i) => i.title)).toEqual(['Album 1', 'Album 10']);
  expect(checkedShelf({ title: 'x', items: [{ ...album(1), id: 'nope' }] })).toBeNull();
  expect(checkedShelf({ title: 'x', items: 'no' as never })).toBeNull();
});

it('a mood chip runs the playlist search for its name and shows the answer; a second press closes it', async () => {
  await open();
  expect(searches).toEqual([]);
  const chip = screen.getByRole('button', { name: 'Chill' });
  fireEvent.click(chip);
  await flush(10);
  expect(searches).toEqual([{ query: 'Chill', kind: 'featured' }]);
  expect(chip.getAttribute('aria-pressed')).toBe('true');
  expect(names(shelf('Chill'))).toEqual(['Night Drive']);
  fireEvent.click(chip);
  expect(screen.queryByRole('region', { name: 'Chill' })).toBeNull();
});

it('See all lists every mood the page names, and a mood picked there stays in the short row', async () => {
  await open();
  const row = screen.getByRole('group', { name: 'Moods' });
  expect(within(row).getAllByRole('button')).toHaveLength(9);
  fireEvent.click(screen.getByRole('button', { name: 'See all moods' }));
  expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual([...MOODS, 'Jazz', 'Pop']);
  fireEvent.click(within(row).getByRole('button', { name: 'Jazz' }));
  fireEvent.click(screen.getByRole('button', { name: 'Show fewer moods' }));
  await flush(10);
  expect(within(row).getAllByRole('button')[0]!.textContent).toBe('Jazz');
});

it('the bookmark keeps a cover in Saved, where it shows first, and a second press takes it out', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Save Album 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save Video 2' }));
  expect(screen.getByRole('button', { name: 'Remove Album 1 from Saved' }).getAttribute('aria-pressed')).toBe('true');
  expect(JSON.parse(localStorage.getItem(MUSIC_KEY)!).map((l: MusicList) => l.id)).toEqual([videoId(2), albumId(1)]);
  fireEvent.click(screen.getByRole('tab', { name: 'Saved' }));
  await flush(10);
  expect(names(document.body)).toEqual(['Video 2', 'Album 1', 'Add a list']);
  fireEvent.click(screen.getByRole('tab', { name: 'Discover' }));
  await flush(10);
  fireEvent.click(screen.getByRole('button', { name: 'Remove Album 1 from Saved' }));
  expect(useMusicLists.getState().lists.map((l) => l.id)).toEqual([videoId(2)]);
});

/** The wall's own record holds one video; its title and length come from the details read. */
const playedOne = () => {
  mocks.set('wall2_youtube_played', () => [{ id: 'played00001', at: Math.floor(NOW.getTime() / 1000) - 3600 }]);
  mocks.set('wall2_youtube_videos', () => [{ id: 'played00001', title: 'Played One', channel: 'Maker', seconds: 200, plays: true }]);
};

it('a video played on the wall has a bookmark too, which saves it and leaves it alone', async () => {
  playedOne();
  await open();
  const played = within(shelf('Played on the wall'));
  fireEvent.click(played.getByRole('button', { name: 'Save Played One' }));
  expect(useMusicLists.getState().lists).toMatchObject([{ video: true, id: 'played00001', title: 'Played One', channel: 'Maker', cover: 'played00001' }]);
  expect(useWatchStore.getState().playing).toBeNull();
  fireEvent.click(played.getByRole('button', { name: 'Remove Played One from Saved' }));
  expect(useMusicLists.getState().lists).toEqual([]);
});

it('every cover on Discover has a bookmark', async () => {
  playedOne();
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Chill' }));
  await flush(10);
  for (const name of ['Chill', 'New albums and singles', 'New music videos', 'Played on the wall']) {
    const covers = shelf(name).querySelectorAll('.yt-tile').length;
    expect(covers, name).toBeGreaterThan(0);
    expect(shelf(name).querySelectorAll('.yt-save'), name).toHaveLength(covers);
  }
});

it('Saved takes a cover once and stops at its limit', () => {
  const ref = { kind: 'album' as const, id: albumId(1), title: 'Album 1', by: null, count: null, thumb: null };
  expect(saveCover(ref)).toBe(true);
  expect(saveCover(ref)).toBe(false);
  for (let i = 2; i <= MAX_MUSIC; i += 1) expect(saveCover({ ...ref, id: albumId(i) })).toBe(true);
  expect(saveCover({ ...ref, id: albumId(99) })).toBe(false);
  expect(useMusicLists.getState().lists).toHaveLength(MAX_MUSIC);
});

it('a saved video plays from Saved, and a list refresh never asks YouTube about it as a list', async () => {
  const old = NOW.getTime() - 90 * 86_400_000;
  saveCover({ kind: 'album', id: albumId(5), title: 'Album 5', by: null, count: null, thumb: null }, old);
  saveCover({ kind: 'video', id: videoId(5), title: 'Video 5', by: 'Maker 5', count: null, thumb: null }, old);
  expect(staleIds(useMusicLists.getState().lists, NOW.getTime())).toEqual([albumId(5)]);
  await open('Saved');
  fireEvent.click(screen.getByText('Video 5').closest('button')!);
  await flush(10);
  expect(useWatchStore.getState().playing?.id).toBe(videoId(5));
});

describe('a press on a cover of the Listen tab', () => {
  const played = () => useWatchStore.getState().playing;
  const tile = (name: string, n = 0) => shelf(name).querySelectorAll<HTMLElement>('.yt-tile')[n]!;
  const asked: string[] = [];
  /** The whole Unwind place, on Listen's YouTube side with Discover up: the Watch card is not drawn. */
  async function listen() {
    asked.length = 0;
    mocks.set('wall2_youtube_items', (a) => {
      const { playlistId } = a as { playlistId: string };
      asked.push(playlistId);
      return { items: [{ id: 'mock0000001', title: 'First song', channel: 'Someone', seconds: 61, thumb: null, playable: 'yes' }], next: null };
    });
    useWatchStore.getState().setTab('listen');
    useListenSource.getState().setSource('youtube');
    setTab('discover');
    render(<UnwindView />);
    await flush(10);
    await flush(10);
    expect(document.querySelector('.w-card')).toBeNull();
  }
  const songsPage = () => document.querySelector('.w-card .w-songspage');

  it('opens an album on the songs page of the Watch card, and nothing plays', async () => {
    await listen();
    fireEvent.click(tile('New albums and singles', 1));
    await flush(10);
    expect(useWatchStore.getState().tab).toBe('watch');
    expect(songsPage()!.querySelector('.sp-name')!.textContent).toBe('Album 1');
    expect(songsPage()!.querySelector('.sp-kick')!.textContent).toBe('Album');
    for (const c of ['.yt-playall', '.yt-shuffle', '.yt-pin']) expect(songsPage()!.querySelector(c), c).not.toBeNull();
    expect(songsPage()!.querySelector('.yt-title')!.textContent).toBe('First song');
    expect(asked).toEqual([albumId(1)]);
    expect(played()).toBeNull();
    // Listen's own opened list is left alone, and Discover is still there on the way back.
    expect(useYtLibrary.getState().opened).toBeNull();
    act(() => useWatchStore.getState().setTab('listen'));
    await flush(10);
    expect(names(shelf('New albums and singles'))[1]).toBe('Album 1');
  });

  it('opens a playlist of a mood there too, with the count its row knew', async () => {
    await listen();
    fireEvent.click(screen.getByRole('button', { name: 'Chill' }));
    await flush(10);
    fireEvent.click(tile('Chill'));
    await flush(10);
    expect(songsPage()!.querySelector('.sp-name')!.textContent).toBe('Night Drive');
    expect(songsPage()!.querySelector('.sp-line')!.textContent).toContain('80');
    expect(played()).toBeNull();
  });

  it('still plays a video at once, a new one and one the wall played before, and stays on Listen', async () => {
    playedOne();
    await listen();
    fireEvent.click(tile('Played on the wall'));
    await flush(10);
    expect(played()?.id).toBe('played00001');
    // A second pick waits for the queue's own pause between two starts.
    await flush(1000);
    fireEvent.click(tile('New music videos', 2));
    await flush(1000);
    expect(played()?.id).toBe(videoId(2));
    expect(useWatchStore.getState().tab).toBe('listen');
    expect(asked).toEqual([]);
  });

  it('is not what the bookmark does: that saves the album and opens nothing', async () => {
    await listen();
    fireEvent.click(screen.getByRole('button', { name: 'Save Album 1' }));
    await flush(10);
    expect(useMusicLists.getState().lists.map((l) => l.id)).toEqual([albumId(1)]);
    expect(useWatchStore.getState().tab).toBe('listen');
  });

  it('leaves Saved as it was: its tile opens the songs inside Listen', async () => {
    saveCover({ kind: 'album', id: albumId(1), title: 'Album 1', by: null, count: null, thumb: null });
    await listen();
    fireEvent.click(screen.getByRole('tab', { name: 'Saved' }));
    await flush(10);
    fireEvent.click(screen.getByText('Album 1').closest('button')!);
    await flush(10);
    expect(useWatchStore.getState().tab).toBe('listen');
    expect(useYtLibrary.getState().opened).toMatchObject({ id: albumId(1) });
  });
});

it('openList opens the songs of an album, and plays a video with the ones after it', () => {
  const ref = (i: YtmDiscoverItem) => ({ kind: i.kind, id: i.id, title: i.title, by: i.by, count: null, thumb: null });
  openList(ref(album(1)));
  expect(useYtLibrary.getState().opened).toMatchObject({ id: albumId(1), title: 'Album 1', music: true });
  openList(ref(video(1)), many(4, video).map(ref));
  expect(useYtQueue.getState().from).toEqual({ list: 'newvideos' });
  expect(useYtQueue.getState().entries.map((e) => e.id)).toEqual(many(4, video).map((v) => v.id));
  expect(useWatchStore.getState().playing?.id).toBe(videoId(1));
});

/** Half past nine in the evening on the machine's own clock, so the notice reads the same in every time zone (CI runs in UTC). */
const READ_AT = new Date(2026, 10, 14, 21, 30).getTime() / 1000;
const DOWN_LINE = 'Discover is down: YouTube Music did not answer. These covers are from Nov 14, 9:30 PM.';
const pageText = () => document.querySelector('.yt-discover')!.textContent;

it('a failed read keeps the last shelves and says so', async () => {
  answer = good({ readAt: READ_AT });
  await open();
  answer = none({ problem: 'down', health: health({ state: 'down', since: 1 }) });
  await act(async () => useDiscover.getState().load(true));
  await vi.waitFor(() => expect(pageText()).toContain(DOWN_LINE));
  expect(names(shelf('New albums and singles'))).toHaveLength(4);
});

it('a failed answer that takes long still brings the notice when it comes, and the shelves stay meanwhile', async () => {
  answer = good({ readAt: READ_AT });
  await open();
  let reply!: (a: YtmDiscover) => void;
  mocks.set('wall2_ytmusic_discover', () => new Promise<YtmDiscover>((done) => { reply = done; }));
  act(() => void useDiscover.getState().load(true));
  await flush(90_000);
  expect(pageText()).not.toContain('Discover is down');
  expect(names(shelf('New albums and singles'))).toHaveLength(4);
  await act(async () => reply(none({ problem: 'down', health: health({ state: 'down', since: 1 }) })));
  await vi.waitFor(() => expect(pageText()).toContain(DOWN_LINE));
  expect(names(shelf('New albums and singles'))).toHaveLength(4);
});

it('with nothing kept it states the failure, never an empty page', async () => {
  answer = new Error('no');
  await open();
  expect(document.querySelector('.yt-discover')!.textContent).toContain('Discover is down: YouTube Music did not answer. Your saved lists and the search still work.');
});

it('an answer that lacks a shelf and names no reason counts as a changed page', async () => {
  answer = good({ videos: null });
  await open();
  expect(useDiscover.getState().problem).toBe('shape');
  expect(names(shelf('New albums and singles'))).toHaveLength(4);
});

it('each problem has its own line', () => {
  const s = { albums: null, videos: null, readAt: null, health: health() };
  const lines = (['down', 'shape', 'limited', 'spent', 'off'] as const).map((problem) => problemLine({ ...s, problem })!);
  expect(new Set(lines).size).toBe(5);
  expect(lines[4]).toBe('Discover is off. Turn it on in Tools, Unofficial extras.');
  expect(problemLine({ ...s, problem: null })).toBeNull();
});

it('the Unwind chip shows only while Discover is down and on, and opens Tools on Health', async () => {
  await open();
  const chip = () => screen.queryByRole('button', { name: /^YT Music Discover down/ });
  expect(chip()).toBeNull();
  act(() => useDiscover.setState({ health: health({ state: 'down', since: 1, on: false }) }));
  expect(chip()).toBeNull();
  act(() => useDiscover.setState({ health: health({ state: 'down', since: 1 }) }));
  fireEvent.click(chip()!);
  expect(useToolsStore.getState()).toMatchObject({ open: true, focus: 'health' });
});

it('turning Discover on while its tab is on screen reads at once, with no wait and no tab change', async () => {
  answer = none({ problem: 'off', health: health({ state: 'off' as never, on: false }) });
  mocks.set('wall2_ytmusic_discover_set_on', (a) => health({ on: (a as { on: boolean }).on, state: ((a as { on: boolean }).on ? 'ok' : 'off') as never }));
  await open();
  expect(reads).toBe(1);
  expect(document.querySelector('.yt-discover')!.textContent).toContain('Discover is off.');
  answer = good();
  await act(async () => useDiscover.getState().setOn(true));
  await flush(10);
  expect(reads).toBe(2);
  expect(names(shelf('New albums and singles'))).toHaveLength(4);
  // Off only says so, and on again reads again.
  await act(async () => useDiscover.getState().setOn(false));
  await flush(10);
  expect(reads).toBe(2);
  await act(async () => useDiscover.getState().setOn(true));
  await flush(10);
  expect(reads).toBe(3);
});

it('turning Discover on with another tab open reads nothing until Discover shows', async () => {
  mocks.set('wall2_ytmusic_discover_set_on', () => health());
  await open('Saved');
  await act(async () => useDiscover.getState().setOn(true));
  await flush(10);
  expect(reads).toBe(0);
  fireEvent.click(screen.getByRole('tab', { name: 'Discover' }));
  await flush(10);
  expect(reads).toBe(1);
});

it('asks again only after the wait, while the tab is on screen', async () => {
  await open();
  expect(reads).toBe(1);
  await flush(ASK_EVERY_MS - 120_000);
  expect(reads).toBe(1);
  await flush(240_000);
  expect(reads).toBe(2);
});
