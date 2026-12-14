import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { SpotifyPlayback } from '../music/spotify';
import { resetNowPlaying } from '../music/store';
import type { YoutubeStatus, YtPage, YtPlaylist, YtVideo } from '../music/youtube';
import { usePlaceStore } from '../state/places';
import { hideTip } from '../ui/HoverTip';
import { resetLastPlayed } from './lastPlayed';
import { Player } from './Player';
import { resetListenSource } from './spotify/model';
import { SPOTIFY_MODES_POLL_MS, SPOTIFY_SETTLE_MS } from './spotify/playModes';
import { readSpotifyStatus, resetSpotifyStatus } from './spotify/status';
import { playerLink } from './watch/PlayerFrame';
import { SAVED_KEY } from './watch/saved';
import { resetWatch, useWatchStore } from './watch/store';
import { LOAD_GAP_MS, playAll, resetQueue, useYtQueue } from './ytmusic/queue';
import { resetYoutubeStatus } from './ytmusic/status';
import { resetLibrary } from './ytmusic/store';
import { YtMusicSide } from './ytmusic/YtMusicSide';

vi.setConfig({ testTimeout: 20_000 });

const id = (n: number) => `vid${String(n).padStart(8, '0')}`;
const video = (n: number): YtVideo => ({ id: id(n), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 200 + n, thumb: null, playable: 'yes' });
const page = <T,>(items: T[]): YtPage<T> => ({ items, next: null });
const playlist = (n: number): YtPlaylist => ({ id: `PLtest${n}`, title: `Mix ${n}`, count: 3, thumb: null });
const signedIn: YoutubeStatus = { setup: true, signedIn: true, reason: null, searchesLeft: 100 };
const LIST = { list: 'played' } as const;
const realSend = playerLink.send;
const w = () => useWatchStore.getState();
const q = () => useYtQueue.getState();
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
/** The transport's button names in order (repeat read as Repeat). */
const order = (el: Element) => [...el.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') ?? '').replace(/^Repeat: .*/, 'Repeat'));
const repeatBtn = (el: HTMLElement) => within(el).getByRole('button', { name: /^Repeat: / });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-14T22:30:00-08:00'));
  localStorage.clear();
  resetWatch();
  resetQueue();
  resetLibrary();
  resetListenSource();
  resetSpotifyStatus();
  resetYoutubeStatus();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  playerLink.send = () => true;
  mocks.set('get_now_playing', () => null);
});
afterEach(() => {
  cleanup();
  hideTip(true);
  playerLink.send = realSend;
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  resetLastPlayed();
  resetQueue();
  resetLibrary();
  resetSpotifyStatus();
  localStorage.clear();
});

describe('the YouTube Music top player', () => {
  it('has shuffle left of Previous and repeat right of Next, and they drive the queue', async () => {
    playAll([video(1), video(2), video(3)], false, LIST);
    act(() => w().setReport({ started: true, time: 66, duration: 214, title: 'Clip 1', channel: 'Channel 1' }));
    render(<Player />);
    await flush(10);
    const t = document.querySelector('.u-player .u-transport')!;
    expect(order(t)).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
    const shuffle = within(t as HTMLElement).getByRole('button', { name: 'Shuffle' });
    expect(shuffle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(shuffle);
    expect(q().shuffled).toBe(true);
    expect(shuffle.classList.contains('on')).toBe(true);
    const names: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      names.push(repeatBtn(t as HTMLElement).getAttribute('aria-label')!);
      fireEvent.click(repeatBtn(t as HTMLElement));
    }
    expect(names).toEqual(['Repeat: off', 'Repeat: the whole list', 'Repeat: this one', 'Repeat: off']);
    // Four presses from off end on the whole list; one more is this one.
    fireEvent.click(repeatBtn(t as HTMLElement));
    expect(q().repeat).toBe('one');
    expect(t.querySelector('.pm-one')).not.toBeNull();
  });

  it('one song shows no shuffle, and repeat goes off, this one, off', async () => {
    playAll([video(1)], false, LIST);
    act(() => w().setReport({ started: true, time: 5, duration: 214, title: 'Clip 1', channel: 'Channel 1' }));
    render(<Player />);
    await flush(10);
    const t = document.querySelector('.u-player .u-transport') as HTMLElement;
    expect(order(t)).toEqual(['Previous', 'Pause', 'Next', 'Repeat']);
    fireEvent.click(repeatBtn(t));
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: this one');
    fireEvent.click(repeatBtn(t));
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: off');
  });

  it('shows neither once the queue has stopped (Play again)', async () => {
    playAll([video(1), video(2)], false, LIST);
    act(() => w().setReport({ started: true, time: 5, duration: 214, title: 'Clip 1', channel: 'Channel 1' }));
    render(<Player />);
    await flush(LOAD_GAP_MS);
    act(() => w().stop());
    await flush(10);
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
  });
});

describe('the YouTube Music player bar', () => {
  it('has the two buttons around the skip buttons while the queue plays, and none for a Watch video', async () => {
    mocks.set('wall2_youtube_status', () => signedIn);
    mocks.set('wall2_youtube_playlists', () => page([playlist(1)]));
    mocks.set('wall2_youtube_items', () => page([video(1), video(2), video(3)]));
    mocks.set('wall2_youtube_liked', () => page([]));
    render(<YtMusicSide tall remote={null} />);
    await flush(10);
    fireEvent.click(screen.getByText('Mix 1').closest('button')!);
    await flush(10);
    await flush(10);
    fireEvent.click(screen.getByText('Clip 2').closest('.yt-row')!.querySelector('button')!);
    act(() => w().setReport({ started: true, time: 66, duration: 214, title: 'Clip 2', channel: 'Channel 2' }));
    const foot = document.querySelector('.yt-foot') as HTMLElement;
    expect(order(foot)).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
    expect(within(foot).getByRole('button', { name: 'Shuffle' }).classList.contains('sp-pl-btn')).toBe(true);
    fireEvent.click(within(foot).getByRole('button', { name: 'Shuffle' }));
    expect(q().shuffled).toBe(true);
    fireEvent.click(repeatBtn(foot));
    expect(q().repeat).toBe('all');
    expect(repeatBtn(foot).getAttribute('data-repeat')).toBe('all');
    // While it asks for the click that starts the sound, the ask takes the room: neither shows.
    act(() => w().setNeedsClick(true));
    expect(foot.querySelector('.pm-btn')).toBeNull();
    expect(within(foot).getByRole('button', { name: 'Previous' })).toBeTruthy();
    act(() => w().setNeedsClick(false));
    expect(order(foot)).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
    // A plain Watch video in the frame: the foot shows it with no shuffle or repeat.
    await flush(LOAD_GAP_MS);
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Mine' }]));
    act(() => w().load());
    act(() => w().play({ kind: 'video', id: 'Ab3dEfGh1jK' }));
    expect(w().source).toBe('watch');
    await flush(10);
    expect(document.querySelector('.yt-foot .pm-btn')).toBeNull();
  });
});

describe('the Spotify top player', () => {
  const NOW = { title: 'Tokyo Burnout', artist: 'Tokyo Rose', playback_status: 'playing', source_app: 'Spotify', source_app_id: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify', position_seconds: 63, duration_seconds: 214 };
  const TRACK = { id: 't1', name: 'Tokyo Burnout', artists: 'Tokyo Rose', album: 'Night Drive', durationMs: 214000, imageUrl: null, thumbUrl: null, playable: true };
  let back: SpotifyPlayback;
  let sentRepeat: string[];
  let sentShuffle: boolean[];
  let fail = false;

  async function show(source = NOW, signed = true) {
    mocks.set('get_now_playing', () => source);
    mocks.set('wall2_spotify_status', () => ({ setup: true, signedIn: signed, reason: null }));
    mocks.set('wall2_spotify_playback', () => back);
    mocks.set('wall2_spotify_shuffle', (args) => {
      if (fail) throw new Error('no device');
      sentShuffle.push(Boolean(args?.on));
      back = { ...back, shuffle: Boolean(args?.on) };
    });
    mocks.set('wall2_spotify_repeat', (args) => {
      if (fail) throw new Error('no device');
      sentRepeat.push(String(args?.state));
      back = { ...back, repeatState: args?.state as SpotifyPlayback['repeatState'] };
    });
    await act(async () => {
      await readSpotifyStatus();
    });
    render(<Player />);
    await flush(10);
    await flush(10);
  }

  beforeEach(() => {
    back = { playing: true, device: null, track: TRACK, progressMs: 63000, shuffle: false, repeatState: 'off' };
    sentRepeat = [];
    sentShuffle = [];
    fail = false;
  });

  it('resumes the wall video when the Spotify play press fails, and keeps it paused when it works', async () => {
    const VID = { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' } as const;
    let ok = false;
    mocks.set('media_play_pause', () => {
      if (!ok) throw new Error('no session');
    });
    for (const works of [false, true]) {
      ok = works;
      act(() => useWatchStore.setState({ playing: { ...VID }, paused: false }));
      await show({ ...NOW, playback_status: 'paused' });
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
      expect(w().paused).toBe(true);
      await flush(10);
      expect(w().paused).toBe(!works ? false : true);
      cleanup();
    }
  });

  it('shows both while Spotify plays and the account is connected, and maps the whole list to context and this one to track', async () => {
    await show();
    const t = document.querySelector('.u-player .u-transport') as HTMLElement;
    expect(order(t)).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
    fireEvent.click(repeatBtn(t));
    // The flip shows at once.
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: the whole list');
    await flush(10);
    fireEvent.click(repeatBtn(t));
    await flush(10);
    fireEvent.click(repeatBtn(t));
    await flush(10);
    expect(sentRepeat).toEqual(['context', 'track', 'off']);
    fireEvent.click(within(t).getByRole('button', { name: 'Shuffle' }));
    await flush(10);
    expect(sentShuffle).toEqual([true]);
    expect(within(t).getByRole('button', { name: 'Shuffle' }).classList.contains('on')).toBe(true);
  });

  it('reads Spotify\'s own state, and the next read wins', async () => {
    back = { ...back, shuffle: true, repeatState: 'track' };
    await show();
    const t = document.querySelector('.u-player .u-transport') as HTMLElement;
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: this one');
    expect(within(t).getByRole('button', { name: 'Shuffle' }).getAttribute('aria-pressed')).toBe('true');
    // Changed in Spotify itself: the next read shows it.
    back = { ...back, shuffle: false, repeatState: 'context' };
    await flush(SPOTIFY_MODES_POLL_MS);
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: the whole list');
    expect(within(t).getByRole('button', { name: 'Shuffle' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('a failed call flips the button back', async () => {
    await show();
    const t = document.querySelector('.u-player .u-transport') as HTMLElement;
    fail = true;
    fireEvent.click(repeatBtn(t));
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: the whole list');
    await flush(10);
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: off');
    fireEvent.click(within(t).getByRole('button', { name: 'Shuffle' }));
    await flush(10);
    expect(within(t).getByRole('button', { name: 'Shuffle' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('a read straight after a press that still says the old state does not flip it back; the read after the settle wins', async () => {
    await show();
    const t = document.querySelector('.u-player .u-transport') as HTMLElement;
    // Spotify takes the press but still reports its old state for a while.
    mocks.set('wall2_spotify_repeat', (args) => {
      sentRepeat.push(String(args?.state));
    });
    fireEvent.click(repeatBtn(t));
    await flush(10);
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: the whole list');
    await flush(SPOTIFY_SETTLE_MS - 100);
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: the whole list');
    // Past the settle, Spotify's own word stands.
    await flush(200);
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: off');
  });

  it('two quick presses end on the last one', async () => {
    await show();
    const t = document.querySelector('.u-player .u-transport') as HTMLElement;
    fireEvent.click(repeatBtn(t));
    fireEvent.click(repeatBtn(t));
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: this one');
    await flush(SPOTIFY_SETTLE_MS + 100);
    expect(sentRepeat).toEqual(['context', 'track']);
    expect(repeatBtn(t).getAttribute('aria-label')).toBe('Repeat: this one');
  });

  it('shows neither when Spotify is signed out', async () => {
    await show(NOW, false);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeTruthy();
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
  });

  it('shows neither for another source', async () => {
    await show({ ...NOW, source_app: 'Edge', source_app_id: 'msedge.exe', title: 'A podcast', artist: 'Someone' });
    expect(screen.getByRole('button', { name: 'Previous' })).toBeTruthy();
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
  });

  it('shows neither until a read names a song', async () => {
    back = { ...back, track: null };
    await show();
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
  });
});
