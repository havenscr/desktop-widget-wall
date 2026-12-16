import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetNowPlaying } from '../../music/store';
import type { YoutubeStatus, YtPage, YtVideo } from '../../music/youtube';
import { usePlaceStore } from '../../state/places';
import { HoverTipLayer, hideTip } from '../../ui/HoverTip';
import { resetLastPlayed } from '../lastPlayed';
import { resetListenSource } from '../spotify/model';
import { resetSpotifyStatus } from '../spotify/status';
import { playerLink } from '../watch/PlayerFrame';
import { LibraryMenuLayer } from '../watch/LibraryMenu';
import { closeLibraryMenu } from '../watch/libraryMenuModel';
import { resetWatch } from '../watch/store';
import { EMPTY_LINE, MUSIC_KEY, WEB_LINE, resetMusicForTests, useMusicLists, type MusicList } from './musicLists';
import { playFrom, resetQueue, useYtQueue } from './queue';
import { resetYoutubeStatus } from './status';
import { resetLibrary, useYtLibrary } from './store';
import { YtMusicSide } from './YtMusicSide';

vi.setConfig({ testTimeout: 20_000 });

const NOW = new Date('2026-11-14T22:30:00-08:00');
const CURATED = 'RDCLAK5uy_abcdefghijklmnopqrstuvwxyz012345';
const ALBUM = 'OLAK5uy_abcdefghijklmnopqrstuvwxyz01234';
const MIX = 'RDTMAK5uy_abcdefghijklmnopqrstuvwxyz01234';
const signedIn: YoutubeStatus = { setup: true, signedIn: true, reason: null, searchesLeft: 100 };
const id = (n: number) => `vid${String(n).padStart(8, '0')}`;
const vid = (n: number): YtVideo => ({ id: id(n), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 200, thumb: null, playable: 'yes' });
const page = <T,>(items: T[]): YtPage<T> => ({ items, next: null });
const fresh = NOW.getTime();
const SAVED: MusicList[] = [
  { id: CURATED, title: 'Electronic Euphoria', count: 75, addedAt: fresh, infoAt: fresh, cover: 'Ab3dEfGh1jK' },
  { id: ALBUM, title: 'Harbor Mother', channel: 'Mira Vale - Topic', count: 12, addedAt: fresh, infoAt: fresh },
  { id: MIX, title: 'My Supermix', addedAt: fresh, infoAt: fresh, web: true },
];
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const opened: unknown[] = [];

function serve() {
  mocks.set('wall2_youtube_status', () => signedIn);
  mocks.set('wall2_youtube_playlists', () => page([]));
  mocks.set('wall2_youtube_liked', () => page([]));
  mocks.set('wall2_youtube_played', () => []);
  mocks.set('wall2_youtube_list_info', () => []);
  mocks.set('wall2_youtube_items', (a) => (a?.playlistId === CURATED ? page(Array.from({ length: 5 }, (_, i) => vid(i))) : page([vid(50)])));
  mocks.set('wall2_watch_open', (a) => void opened.push(a));
}

async function openSaved(tall = true) {
  render(
    <>
      <YtMusicSide tall={tall} remote={null} />
      <HoverTipLayer />
      <LibraryMenuLayer />
    </>,
  );
  await flush(10);
  fireEvent.click(screen.getByRole('tab', { name: 'Saved' }));
  await flush(10);
}
const tile = (name: string) => screen.getByText(name).closest('button')!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  opened.length = 0;
  resetWatch();
  resetQueue();
  resetLibrary();
  resetListenSource();
  resetSpotifyStatus();
  resetYoutubeStatus();
  resetMusicForTests(SAVED);
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  playerLink.send = () => true;
  mocks.set('get_now_playing', () => null);
  serve();
});
afterEach(() => {
  closeLibraryMenu();
  cleanup();
  hideTip(true);
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  resetLastPlayed();
  resetQueue();
  resetLibrary();
  resetMusicForTests();
});

describe('the Saved tab', () => {
  it('sits between Discover and My playlists and shows the lists as tiles, Add a list last', async () => {
    await openSaved();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Discover', 'Saved', 'My playlists', 'Liked', 'Up next']);
    const grid = document.querySelector('.yt-grid.square')!;
    expect([...grid.querySelectorAll('.sp-tname2')].map((e) => e.textContent)).toEqual(['Electronic Euphoria', 'Harbor Mother', 'My Supermix', 'Add a list']);
    expect([...grid.querySelectorAll('.sp-tline')].map((e) => e.textContent)).toEqual(['Playlist · 75 songs', 'Album · Mira Vale', WEB_LINE, 'Paste its link']);
    expect(grid.querySelector('.yt-drawn')?.textContent).toBe('HM');
  });

  it('says what to do when it holds no list', async () => {
    resetMusicForTests([]);
    await openSaved();
    expect(screen.getByText(EMPTY_LINE)).toBeTruthy();
    expect(screen.getByText('Add a list')).toBeTruthy();
  });

  it('adds a pasted list, and says what is wrong with a bad one', async () => {
    await openSaved();
    fireEvent.click(tile('Add a list'));
    const field = screen.getByLabelText('Paste a list’s Share link') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'https://example.com/x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await flush(0);
    expect(screen.getByRole('alert').textContent).toBe('That is not a YouTube Music or YouTube link.');
    fireEvent.change(field, { target: { value: `https://music.youtube.com/playlist?list=${CURATED}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await flush(0);
    expect(screen.getByRole('alert').textContent).toBe('Already in Saved');
    const NEW = 'PLabcdefghijklmnopqrstuvwxyz012345';
    fireEvent.change(field, { target: { value: `https://www.youtube.com/playlist?list=${NEW}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await flush(10);
    expect(useMusicLists.getState().lists[0]!.id).toBe(NEW);
    expect(screen.queryByLabelText('Paste a list’s Share link')).toBeNull();
    expect(JSON.parse(localStorage.getItem(MUSIC_KEY)!)[0].id).toBe(NEW);
  });

  it('Cancel and Escape close the field without adding', async () => {
    await openSaved();
    fireEvent.click(tile('Add a list'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Paste a list’s Share link')).toBeNull();
    fireEvent.click(tile('Add a list'));
    fireEvent.keyDown(screen.getByLabelText('Paste a list’s Share link'), { key: 'Escape' });
    expect(screen.queryByLabelText('Paste a list’s Share link')).toBeNull();
    expect(useMusicLists.getState().lists.length).toBe(3);
  });

  it('the right-click menu plays, shuffles, opens the songs or removes the list', async () => {
    await openSaved();
    fireEvent.contextMenu(tile('Harbor Mother'));
    await flush(0);
    const menu = document.querySelector('.u-lib-menu') as HTMLElement;
    expect(within(menu).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(expect.arrayContaining(['Play', 'Shuffle', 'Songs', 'Remove from Saved']));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove from Saved' }));
    await flush(0);
    expect(useMusicLists.getState().lists.map((l) => l.id)).toEqual([CURATED, MIX]);
  });

  it('a tile opens its songs under the Music kicker, with Back to Saved', async () => {
    await openSaved();
    fireEvent.click(tile('Electronic Euphoria'));
    await flush(10);
    expect(useYtLibrary.getState().opened).toMatchObject({ id: CURATED, music: true });
    expect(screen.getByText('Music playlist')).toBeTruthy();
    expect(document.querySelector('.sp-shead .sp-line')?.textContent).toBe('75 songs');
    expect(screen.getByRole('button', { name: 'Back to Saved' })).toBeTruthy();
    expect(document.querySelector('.yt-songthumb.square')).not.toBeNull();
  });

  it('an album opens as a Music album and keeps its first song as the cover', async () => {
    await openSaved();
    fireEvent.click(tile('Harbor Mother'));
    await flush(10);
    expect(screen.getByText('Music album')).toBeTruthy();
    expect(useMusicLists.getState().lists.find((l) => l.id === ALBUM)!.cover).toBe(id(50));
  });

  it('a list the wall cannot read opens in YouTube Music', async () => {
    await openSaved();
    fireEvent.click(tile('My Supermix'));
    await flush(0);
    expect(opened).toEqual([{ kind: 'music', id: MIX }]);
    expect(useYtLibrary.getState().opened).toBeNull();
  });
});

describe('the Queue button', () => {
  it('lines the list up after what plays, then says Queued', async () => {
    await openSaved();
    playFrom([vid(90), vid(91)], 0, { list: 'liked' });
    await flush(10);
    fireEvent.click(tile('Electronic Euphoria'));
    await flush(10);
    const queue = screen.getByRole('button', { name: 'Queue' });
    fireEvent.click(queue);
    await flush(0);
    expect(useYtQueue.getState().segments.map((s) => s.title)).toEqual(['Electronic Euphoria']);
    const queued = screen.getByRole('button', { name: 'Queued' });
    expect(queued.getAttribute('aria-disabled')).toBe('true');
    expect(queued.textContent).toBe('Queued');
  });

  it('Up next shows the queued list under its divider, numbered from 1, and its button takes it out', async () => {
    await openSaved();
    playFrom([vid(90), vid(91), vid(92)], 0, { list: 'liked' });
    await flush(10);
    fireEvent.click(tile('Electronic Euphoria'));
    await flush(10);
    fireEvent.click(screen.getByRole('button', { name: 'Queue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Saved' }));
    await flush(0);
    fireEvent.click(screen.getByRole('tab', { name: 'Up next' }));
    await flush(0);
    const div = document.querySelector('.yt-qdiv') as HTMLElement;
    expect(div.textContent).toContain('Then Electronic Euphoria');
    expect(div.textContent).toContain('75 songs');
    expect([...document.querySelectorAll('.yt-list .yt-num')].map((n) => n.textContent)).toEqual(['1', '2', '1', '2', '3', '4', '5']);
    fireEvent.click(within(div).getByRole('button', { name: 'Remove Electronic Euphoria from Up next' }));
    await flush(0);
    expect(document.querySelector('.yt-qdiv')).toBeNull();
    expect(useYtQueue.getState().entries.length).toBe(3);
  });
});
