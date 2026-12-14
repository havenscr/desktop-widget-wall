import { act, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { NowPlayingInfo } from '../music/model';
import { resetNowPlaying } from '../music/store';
import { useSignalStore } from '../signals/store';
import { usePlaceStore } from '../state/places';
import { hideTip } from '../ui/HoverTip';
import { resetLastPlayed } from './lastPlayed';
import { UNNAMED_SOURCE } from './ownSource';
import { resetOwnLists } from './watch/ownLists';
import { resetOwnPlay } from './watch/ownPlay';
import { framePoster, takeVideoInfo } from './watch/PlayerFrame';
import { resetPlayModes, useEmbedModes } from './watch/playModes';
import { playlistTitleFor, usePlaylistNow } from './watch/playlistNow';
import { SAVED_KEY, type SavedItem } from './watch/saved';
import { resetWatch, useWatchStore } from './watch/store';
import { UnwindView } from './watch/testView';
import { YOUTUBE_EMBED_ORIGIN } from './watch/urls';
import { resetQueue } from './ytmusic/queue';

vi.setConfig({ testTimeout: 20_000 });

const V = 'Ab3dEfGh1jK';
const NEXT_V = 'Zx9yWv8uT7s';
const PL = 'PLmockPlaylist0001';
const ITEMS: SavedItem[] = [
  { kind: 'playlist', id: PL, label: 'Weekend list' },
  { kind: 'video', id: V, label: 'Night drive mix' },
];

/** The wall's own web view playing a playlist's current video: Windows titles the session with the video, not the list. */
const WALL: NowPlayingInfo = {
  title: 'Harbor Lights',
  artist: 'Example Artist - Topic',
  playback_status: 'playing',
  source_app: 'msedgewebview2.exe',
  source_app_id: 'msedgewebview2.exe',
  session_key: 'msedgewebview2.exe#0',
  position_seconds: 63,
  duration_seconds: 214,
};

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const cmd = (func: string, args: unknown[] = []) => JSON.stringify({ event: 'command', func, args });
const sent = (post: { mock: { calls: unknown[][] } }) => post.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('"setShuffle"') || m.includes('"setLoop"'));

const listen = () => document.querySelector<HTMLElement>('.u-player .u-transport');
const listenOrder = () => [...listen()!.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/^Repeat: .*/, 'Repeat'));
const listenBtn = (name: string | RegExp) => within(listen()!).getByRole('button', { name });
const watchBtn = (name: string | RegExp) => within(document.querySelector<HTMLElement>('.w-now > .w-ctl')!).getByRole('button', { name });

let session: NowPlayingInfo | null;

function info(win: Window, data: object) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { origin: YOUTUBE_EMBED_ORIGIN, data: JSON.stringify({ event: 'infoDelivery', info: data }), source: win }));
  });
}

/** Plays a saved item in Watch, renders Unwind, loads the frame and has the player report its current video. */
async function play(kind: 'playlist' | 'video', title = 'Harbor Lights', count = 12) {
  localStorage.setItem(SAVED_KEY, JSON.stringify(ITEMS));
  resetWatch();
  resetOwnLists();
  resetOwnPlay();
  resetQueue();
  resetPlayModes();
  usePlaylistNow.setState({ key: null, title: null });
  useWatchStore.getState().play(ITEMS.find((i) => i.kind === kind)!);
  render(<UnwindView />);
  await flush();
  const frame = document.querySelector('iframe')!;
  const win = frame.contentWindow!;
  const post = vi.spyOn(win, 'postMessage').mockImplementation(() => {});
  act(() => void fireEvent.load(frame));
  info(win, { playerState: 1, playlist: kind === 'playlist' ? Array.from({ length: count }, (_, i) => `v${i}`) : null, playlistIndex: 0, videoData: { video_id: kind === 'video' ? V : NEXT_V, title, author: 'Example Artist - Topic' } });
  return { win, post };
}

async function toListen() {
  act(() => useWatchStore.getState().setTab('listen'));
  await flush(10);
  await flush(10);
}

async function toWatch() {
  act(() => useWatchStore.getState().setTab('watch'));
  await flush(10);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-14T22:30:00-08:00'));
  localStorage.clear();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  useSignalStore.setState({ call: null });
  session = { ...WALL };
  mocks.set('get_now_playing', () => session);
});
afterEach(() => {
  hideTip(true);
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  resetLastPlayed();
  resetOwnPlay();
  resetQueue();
  localStorage.clear();
  framePoster.render = null;
  usePlaylistNow.setState({ key: null, title: null });
});

describe("a playlist's current video title", () => {
  it('is kept for a playlist only, under its key, and read back only for that playlist', () => {
    const pl = { kind: 'playlist' as const, id: PL };
    takeVideoInfo(pl, { videoId: NEXT_V, title: 'Harbor Lights' });
    expect(usePlaylistNow.getState()).toEqual({ key: `playlist:${PL}`, title: 'Harbor Lights' });
    // Never in the report, which holds a single video's own title only.
    expect(useWatchStore.getState().report.title).toBeNull();
    expect(playlistTitleFor(pl, usePlaylistNow.getState())).toBe('Harbor Lights');
    expect(playlistTitleFor({ kind: 'playlist', id: 'PLanotherList0002' }, usePlaylistNow.getState())).toBeNull();
    expect(playlistTitleFor({ kind: 'video', id: V }, usePlaylistNow.getState())).toBeNull();
    expect(playlistTitleFor(null, usePlaylistNow.getState())).toBeNull();
    // A single video's report leaves it alone.
    takeVideoInfo({ kind: 'video', id: V }, { videoId: V, title: 'Something else' });
    expect(usePlaylistNow.getState().title).toBe('Harbor Lights');
  });
});

describe('Listen while Watch plays a YouTube playlist', () => {
  it("names it Watch's by the current video's title, with shuffle and repeat around the skip buttons", async () => {
    await play('playlist');
    await toListen();
    expect(document.querySelector('.u-player .u-src')?.textContent).toBe('Playing in Watch');
    expect(document.body.textContent).not.toContain(UNNAMED_SOURCE);
    expect(listenOrder()).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat', 'Back to Watch']);
  });

  it('a known player with the same title is not Watch', async () => {
    await play('playlist');
    session = { ...WALL, source_app: 'Spotify.exe', source_app_id: 'Spotify.exe', session_key: 'Spotify.exe#0' };
    await toListen();
    expect(document.querySelector('.u-player .u-src')?.textContent).not.toBe('Playing in Watch');
    expect(listen()!.querySelector('[aria-label="Back to Watch"]')).toBeNull();
  });

  it('another title is not Watch', async () => {
    await play('playlist');
    session = { ...WALL, title: 'Some other song' };
    await toListen();
    expect(document.querySelector('.u-player .u-src')?.textContent).not.toBe('Playing in Watch');
  });

  it('a press on Listen shows on the Watch row, and a press on the Watch row shows on Listen', async () => {
    const { post } = await play('playlist');
    await toListen();
    act(() => void fireEvent.click(listenBtn('Shuffle')));
    expect(listenBtn('Shuffle').getAttribute('aria-pressed')).toBe('true');
    act(() => void fireEvent.click(listenBtn(/^Repeat: /)));
    expect(listenBtn(/^Repeat: /).getAttribute('aria-label')).toBe('Repeat: the whole list');
    expect(useEmbedModes.getState()).toMatchObject({ shuffle: true, repeat: 'all' });
    expect(sent(post)).toEqual([cmd('setShuffle', [true]), cmd('setLoop', [true])]);

    await toWatch();
    expect(watchBtn('Shuffle').getAttribute('aria-pressed')).toBe('true');
    expect(watchBtn(/^Repeat: /).getAttribute('aria-label')).toBe('Repeat: the whole list');
    act(() => void fireEvent.click(watchBtn('Shuffle')));
    act(() => void fireEvent.click(watchBtn(/^Repeat: /)));

    await toListen();
    expect(listenBtn('Shuffle').getAttribute('aria-pressed')).toBe('false');
    expect(listenBtn(/^Repeat: /).getAttribute('aria-label')).toBe('Repeat: this one');
  });

  it('a playlist of one video: repeat only, no shuffle (as on the Watch row)', async () => {
    await play('playlist', 'Harbor Lights', 1);
    await toListen();
    expect(listenOrder()).toEqual(['Previous', 'Pause', 'Next', 'Repeat', 'Back to Watch']);
  });

  it('follows the playlist to its next video', async () => {
    const { win } = await play('playlist');
    session = { ...WALL, title: 'Second Song' };
    info(win, { playlistIndex: 1, videoData: { video_id: NEXT_V, title: 'Second Song', author: 'Example Artist - Topic' } });
    await toListen();
    expect(document.querySelector('.u-player .u-src')?.textContent).toBe('Playing in Watch');
  });
});

describe('Listen while Watch plays a single video', () => {
  it('is Watch by its label, with no shuffle or repeat', async () => {
    session = { ...WALL, title: 'Night drive mix' };
    await play('video', 'Night drive mix');
    await toListen();
    expect(document.querySelector('.u-player .u-src')?.textContent).toBe('Playing in Watch');
    expect(listenOrder()).toEqual(['Previous', 'Pause', 'Next', 'Back to Watch']);
  });
});
