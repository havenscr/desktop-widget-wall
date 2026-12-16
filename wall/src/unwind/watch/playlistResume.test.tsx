import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetNowPlaying } from '../../music/store';
import { useSignalStore } from '../../signals/store';
import { usePlaceStore } from '../../state/places';
import { resumeItem, runForYou } from '../../work/forYou';
import { lastPlace, loadLastOwn } from '../lastOwn';
import { resetLastPlayed, useLastPlayed } from '../lastPlayed';
import { HISTORY_KEY, placeOf, readHistory, resetHistory, useHistory, type HistoryEntry } from './history';
import { playHistory, rowTip } from './HistoryPanel';
import { framePoster, RESUME_CAP_MS, RESUME_INDEX_MS, RESUME_WAIT_MS, SEEK_SETTLE_MS, STRAY_ID_MS } from './PlayerFrame';
import { resetPlayModes, useEmbedModes } from './playModes';
import { SAVED_KEY } from './saved';
import { resetWatch, useWatchStore } from './store';
import { UnwindView } from './testView';
import { YOUTUBE_EMBED_ORIGIN } from './urls';

vi.setConfig({ testTimeout: 20_000 });

const PL = { kind: 'playlist' as const, id: 'PLmockPlaylist0001', label: 'Weekend list' };
const vid = (n: number) => `mockvideo${String(n).padStart(2, '0')}`;
const IDS = [1, 2, 3, 4, 5].map(vid);
const MIXED = [4, 1, 5, 3, 2].map(vid);

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const cmd = (func: string, args: unknown[] = []) => JSON.stringify({ event: 'command', func, args });
const entry = () => useHistory.getState().items.find((e) => e.id === PL.id);
const onDisk = () => (JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as HistoryEntry[]).find((e) => e.id === PL.id);

let win: Window;
let post: { mock: { calls: unknown[][] }; mockClear: () => void };
const sent = () => post.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('"command"'));
/** The commands that move or mix the list (not the sound and play ones every frame gets). */
const moves = () => sent().filter((m) => /playVideoAt|seekTo|setShuffle/.test(m));
const lastSound = () => sent().filter((m) => /"(mute|unMute)"/.test(m)).at(-1);

/** The frame on screen, loaded, its posts caught. */
function load() {
  const frame = document.querySelector('iframe')!;
  win = frame.contentWindow!;
  post = vi.spyOn(win, 'postMessage').mockImplementation(() => {}) as unknown as typeof post;
  act(() => void fireEvent.load(frame));
}
function say(info: object, event = 'infoDelivery') {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { origin: YOUTUBE_EMBED_ORIGIN, data: JSON.stringify({ event, info }), source: win }));
  });
}
const song = (ids: string[], n: number) => ({ playlist: ids, playlistIndex: n, videoData: { video_id: ids[n], title: `Song ${ids[n]}` } });

async function view() {
  render(<UnwindView />);
  await flush();
}

/** Everything in memory goes and the stores read storage again, as after a restart. */
async function reload() {
  act(() => void window.dispatchEvent(new Event('pagehide')));
  const disk = { ...localStorage };
  cleanup();
  resetWatch();
  // Taking the page down here stops the player, which a real restart does not get to do: storage is put back as it was left.
  localStorage.clear();
  for (const [k, v] of Object.entries(disk)) localStorage.setItem(k, v as string);
  resetWatch();
  resetPlayModes();
  resetLastPlayed(null, loadLastOwn());
  resetHistory(readHistory(localStorage.getItem(HISTORY_KEY)));
  useWatchStore.getState().setTab('watch');
  await view();
}

/** Song 3 of the list, 42 seconds in. */
async function reachSongThree(shuffle = false) {
  useWatchStore.getState().play(PL);
  await view();
  load();
  say({ ...song(IDS, 0), playerState: 1, currentTime: 0, duration: 200 }, 'initialDelivery');
  let ids = IDS;
  if (shuffle) {
    act(() => screen.getAllByRole('button', { name: /^Shuffle/ })[0]!.click());
    ids = MIXED;
    say(song(MIXED, 1));
  }
  const at = ids.indexOf(vid(3));
  await flush(3000);
  say({ ...song(ids, at), currentTime: 0, duration: 180 });
  await flush(2000);
  say({ currentTime: 42.7 });
}

const leave = () => act(() => void window.dispatchEvent(new Event('pagehide')));

async function pressResume() {
  await act(async () => screen.getByRole('button', { name: 'Resume' }).click());
  await flush();
  load();
}

beforeEach(() => {
  framePoster.render = null;
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([PL]));
  resetWatch();
  resetPlayModes();
  resetLastPlayed();
  resetHistory();
  useSignalStore.setState({ call: null });
  usePlaceStore.setState({ active: 'unwind', from: 'work', zenDream: false });
  mocks.set('get_now_playing', () => ({ playback_status: 'unknown' }));
  useWatchStore.getState().setTab('watch');
});
afterEach(() => {
  cleanup();
  useSignalStore.setState({ call: null });
  mocks.clear();
  resetNowPlaying();
  resetWatch();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a playlist remembers its place', () => {
  it('keeps the song, the seconds and shuffle off, and Resume takes it up there', async () => {
    await reachSongThree();
    await reload();
    expect(onDisk()).toMatchObject({ video: vid(3), at: 42, index: 3, count: 5 });
    expect(onDisk()).not.toHaveProperty('shuffle');
    // Nothing starts by itself.
    expect(document.querySelector('iframe')).toBeNull();
    await pressResume();
    expect(useWatchStore.getState().playing).toMatchObject({ kind: 'playlist', id: PL.id });
    say(song(IDS, 0), 'initialDelivery');
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
    say({ ...song(IDS, 2), playerState: 3 });
    expect(moves()).toHaveLength(1);
    say({ playerState: 1, currentTime: 0, duration: 180 });
    expect(moves()).toEqual([cmd('playVideoAt', [2]), cmd('seekTo', [42, true])]);
    expect(useEmbedModes.getState().shuffle).toBe(false);
    // And it goes on being followed from there.
    await flush(20_000);
    say({ currentTime: 63 });
    expect(onDisk()).toMatchObject({ video: vid(3), at: 63 });
  });

  it('with shuffle on it finds the same song by its id, not its row, and turns shuffle on after it', async () => {
    await reachSongThree(true);
    expect(entry()).toMatchObject({ index: 4, shuffle: true });
    await reload();
    await pressResume();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    // Row 4 of the mixed order is row 3 of the list as it loads.
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
    say({ ...song(IDS, 2), playerState: 1, duration: 180 });
    expect(moves()).toEqual([cmd('playVideoAt', [2]), cmd('seekTo', [42, true]), cmd('setShuffle', [true])]);
    expect(useEmbedModes.getState().shuffle).toBe(true);
    expect(entry()).toMatchObject({ video: vid(3), at: 42, shuffle: true });
  });

  it('keeps a shuffle press at once, and the position every 15 seconds, for a power cut', async () => {
    await reachSongThree();
    expect(onDisk()).not.toHaveProperty('shuffle');
    act(() => screen.getAllByRole('button', { name: /^Shuffle/ })[0]!.click());
    expect(onDisk()).toMatchObject({ video: vid(3), shuffle: true });
    say({ currentTime: 50 });
    await flush(16_000);
    say({ currentTime: 66 });
    expect(onDisk()!.at).toBe(66);
    await flush(2000);
    say({ currentTime: 68 });
    expect(onDisk()!.at).toBe(66);
    act(() => screen.getAllByRole('button', { name: /^Shuffle/ })[0]!.click());
    expect(onDisk()).not.toHaveProperty('shuffle');
  });

  it('a new song starts from its own beginning, never with the seconds of the one before', async () => {
    await reachSongThree();
    say({ videoData: { video_id: vid(4), title: 'Song 4' }, playlistIndex: 3 });
    expect(onDisk()).toMatchObject({ video: vid(4), index: 4 });
    expect(onDisk()).not.toHaveProperty('at');
  });

  it('an advert is never taken for the song', async () => {
    await reachSongThree();
    await flush(16_000);
    say({ videoData: { video_id: 'advertvid01', title: 'Advert' } });
    say({ currentTime: 5 });
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(onDisk()).toMatchObject({ video: vid(3), at: 42 });
  });

  const refuse = () =>
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { origin: YOUTUBE_EMBED_ORIGIN, data: JSON.stringify({ event: 'onError', info: 150 }), source: win }));
    });

  it('one refused song on the way does not cost the playlist its place or its Resume', async () => {
    await reachSongThree();
    refuse();
    expect(useWatchStore.getState().report.error).toBe(150);
    say({ ...song(IDS, 4), playerState: 1 });
    await flush(2000);
    say({ currentTime: 30 });
    await reload();
    expect(onDisk()).toMatchObject({ video: vid(5), at: 30 });
    expect(loadLastOwn()?.bad).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
  });

  it('a playlist that never plays is still dropped as refused', async () => {
    useWatchStore.getState().play(PL);
    await view();
    load();
    refuse();
    expect(entry()).toBeUndefined();
    expect(loadLastOwn()?.bad).toBe(true);
  });

  it('a pause keeps the seconds at once', async () => {
    await reachSongThree();
    await flush(2000);
    say({ currentTime: 47 });
    expect(onDisk()!.at ?? 0).not.toBe(47);
    act(() => useWatchStore.getState().setPaused(true));
    expect(onDisk()!.at).toBe(47);
  });

  it('a late report for the song before never takes the place of the one now on, and its seconds go on', async () => {
    await reachSongThree();
    say({ ...song(IDS, 3), currentTime: 0, duration: 200 });
    await flush(1100);
    say({ currentTime: 1 });
    say({ videoData: { video_id: vid(3), title: 'Song 3' } });
    await flush(1100);
    say({ currentTime: 2 });
    leave();
    expect(onDisk()).toMatchObject({ video: vid(4), at: 1, index: 4 });
    await flush(STRAY_ID_MS);
    say({ currentTime: 6 });
    leave();
    expect(onDisk()).toMatchObject({ video: vid(4), at: 6 });
  });

  it('a stop keeps the place, shuffle too', async () => {
    await reachSongThree(true);
    act(() => useWatchStore.getState().stop());
    expect(onDisk()).toMatchObject({ video: vid(3), at: 42, shuffle: true });
  });

  it('the end of the last song clears the place', async () => {
    await reachSongThree();
    say({ ...song(IDS, 4), currentTime: 0, duration: 100 });
    say({ playerState: 0 });
    act(() => useWatchStore.getState().stop());
    for (const k of ['video', 'at', 'shuffle']) expect(onDisk()).not.toHaveProperty(k);
    expect(lastPlace(useLastPlayed.getState().own)).toBeNull();
  });
});

describe('resuming', () => {
  /** A restart with this kept in the history, Resume pressed and its frame loaded. */
  async function resumed(over: Partial<HistoryEntry> = {}) {
    const e: HistoryEntry = { ...PL, playedAt: Date.now() - 1000, index: 3, count: 5, video: vid(3), at: 42, shuffle: true, ...over };
    resetHistory([e]);
    resetLastPlayed(null, { ...PL, from: 'watch' });
    await view();
    await pressResume();
  }

  it('is silent until the song is on, then heard', async () => {
    await resumed();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    expect(lastSound()).toBe(cmd('mute'));
    say({ ...song(IDS, 2), playerState: 1, duration: 180 });
    expect(lastSound()).toBe(cmd('unMute'));
  });

  it('plays on aloud as an ordinary start when the player never names its videos', async () => {
    await resumed();
    say({ playerState: 1 }, 'initialDelivery');
    expect(lastSound()).toBe(cmd('mute'));
    await flush(RESUME_WAIT_MS + 10);
    expect(lastSound()).toBe(cmd('unMute'));
    expect(moves()).toEqual([]);
  });

  const DONE = [cmd('playVideoAt', [2]), cmd('seekTo', [42, true]), cmd('setShuffle', [true])];
  const KEPT = { video: vid(3), at: 42, index: 3, count: 5, shuffle: true };

  it('a slow start: the wait begins again at the jump, so the seek and shuffle still come', async () => {
    await resumed();
    say({ playerState: 1 }, 'initialDelivery');
    await flush(RESUME_WAIT_MS - 1000);
    say(song(IDS, 0));
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
    await flush(RESUME_WAIT_MS - 1000);
    expect(lastSound()).toBe(cmd('mute'));
    say({ ...song(IDS, 2), playerState: 1, currentTime: 0, duration: 180 });
    expect(moves()).toEqual(DONE);
    leave();
    expect(onDisk()).toMatchObject(KEPT);
  });

  it('a jump that gets nowhere is still given up, with sound', async () => {
    await resumed();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    await flush(RESUME_WAIT_MS - 100);
    expect(lastSound()).toBe(cmd('mute'));
    await flush(200);
    expect(lastSound()).toBe(cmd('unMute'));
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
  });

  it('a pause before the videos are named stops the wait: after play the jump still comes', async () => {
    await resumed();
    say({ playerState: 1 }, 'initialDelivery');
    await flush(3000);
    act(() => useWatchStore.getState().setPaused(true));
    await flush(RESUME_WAIT_MS + 2000);
    act(() => useWatchStore.getState().setPaused(false));
    // What was left of the wait, not a new one.
    await flush(RESUME_WAIT_MS - 3000 - 100);
    expect(lastSound()).not.toBe(cmd('unMute'));
    say({ ...song(IDS, 0), playerState: 1 });
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
    // And the jump has a whole wait of its own, not the little that was left.
    await flush(RESUME_WAIT_MS - 100);
    say({ ...song(IDS, 2), playerState: 1, duration: 180 });
    expect(moves()).toEqual(DONE);
  });

  it('a pause does not make the silence longer: what was left of the wait runs on', async () => {
    await resumed();
    say({ playerState: 1 }, 'initialDelivery');
    await flush(3000);
    act(() => useWatchStore.getState().setPaused(true));
    await flush(RESUME_WAIT_MS + 2000);
    act(() => useWatchStore.getState().setPaused(false));
    await flush(RESUME_WAIT_MS - 3000 + 100);
    expect(lastSound()).toBe(cmd('unMute'));
  });

  it('a pause and a long buffering after the jump do not use the wait up either', async () => {
    await resumed();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    act(() => useWatchStore.getState().setPaused(true));
    await flush(RESUME_WAIT_MS + 2000);
    act(() => useWatchStore.getState().setPaused(false));
    say({ playerState: 3 });
    await flush(RESUME_WAIT_MS + 2000);
    say({ ...song(IDS, 2), playerState: 1, duration: 180 });
    expect(moves()).toEqual(DONE);
  });

  it('the right index with the song before still named is not the song: the seek waits for its id', async () => {
    await resumed();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    say({ playlistIndex: 2, videoData: { video_id: vid(1), title: 'Song 1' }, playerState: 1, duration: 100 });
    // The song's own length may come before its id: the id is still what counts.
    say({ duration: 180 });
    await flush(RESUME_INDEX_MS + 500);
    say({ currentTime: 3 });
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
    expect(lastSound()).toBe(cmd('mute'));
    leave();
    expect(onDisk()).toMatchObject(KEPT);
    say({ videoData: { video_id: vid(3), title: 'Song 3' } });
    expect(moves()).toEqual(DONE);
  });

  it('a player that names no song after the jump: the index is believed once it has played a while', async () => {
    await resumed();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    say({ playlistIndex: 2, duration: 180 });
    await flush(RESUME_INDEX_MS + 500);
    say({ currentTime: 0 });
    // Not before it says it plays.
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
    say({ playerState: 1 });
    await flush(RESUME_INDEX_MS - 100);
    say({ currentTime: 1 });
    expect(moves()).toHaveLength(1);
    await flush(200);
    say({ currentTime: 2 });
    expect(moves()).toEqual(DONE);
  });

  it('the seek waits for the song\'s own length, never the one of the song before', async () => {
    await resumed({ at: 150 });
    say({ playerState: 1, duration: 100 }, 'initialDelivery');
    say(song(IDS, 0));
    // One more word about the song before, after the jump.
    say({ videoData: { video_id: vid(1), title: 'Song 1' }, duration: 100 });
    say({ ...song(IDS, 2), playerState: 1 });
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
    say({ duration: 180 });
    expect(moves()).toEqual([cmd('playVideoAt', [2]), cmd('seekTo', [150, true]), cmd('setShuffle', [true])]);
  });

  it.each([[400], [177]])('%i seconds kept for a song of 180: no seek, the song from its top, shuffle still back', async (at) => {
    await resumed({ at });
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    say({ ...song(IDS, 2), playerState: 1, duration: 180 });
    expect(moves()).toEqual([cmd('playVideoAt', [2]), cmd('setShuffle', [true])]);
    expect(lastSound()).toBe(cmd('unMute'));
    await flush(2000);
    say({ currentTime: 2 });
    leave();
    expect(onDisk()).toMatchObject({ video: vid(3), at: 2, shuffle: true });
  });

  it('a length that never comes: no seek, but shuffle is back and the sound is on', async () => {
    await resumed();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    say({ ...song(IDS, 2), playerState: 1 });
    await flush(RESUME_WAIT_MS + 100);
    expect(moves()).toEqual([cmd('playVideoAt', [2]), cmd('setShuffle', [true])]);
    expect(lastSound()).toBe(cmd('unMute'));
  });

  it('the right index with another song named to the end of the wait: no seek and no shuffle', async () => {
    await resumed();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    say({ playlistIndex: 2, videoData: { video_id: vid(1), title: 'Song 1' }, playerState: 1, duration: 100 });
    await flush(RESUME_WAIT_MS + 100);
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
    expect(lastSound()).toBe(cmd('unMute'));
  });

  it('no id and no length: the index still brings shuffle back when the wait is over', async () => {
    await resumed();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    say({ playlistIndex: 2, playerState: 1 });
    await flush(RESUME_WAIT_MS - 100);
    say({ currentTime: 7 });
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
    await flush(200);
    expect(moves()).toEqual([cmd('playVideoAt', [2]), cmd('setShuffle', [true])]);
    expect(lastSound()).toBe(cmd('unMute'));
  });

  describe('the cap on the whole resume', () => {
    it('a song that buffers for ever: the sound is on, the seek and shuffle are sent, and the place is kept and followed', async () => {
      await resumed();
      say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
      say({ ...song(IDS, 2), playerState: 3, duration: 180 });
      await flush(RESUME_CAP_MS - 100);
      expect(lastSound()).toBe(cmd('mute'));
      expect(moves()).toEqual([cmd('playVideoAt', [2])]);
      await flush(200);
      expect(lastSound()).toBe(cmd('unMute'));
      expect(moves()).toEqual(DONE);
      leave();
      expect(onDisk()).toMatchObject(KEPT);
      say({ playerState: 1, currentTime: 43 });
      await flush(1100);
      say({ currentTime: 44 });
      leave();
      expect(onDisk()!.at).toBe(44);
    });

    it('buffering with the song never named: the sound is on, nothing more is sent, and what plays next is followed', async () => {
      await resumed();
      say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
      say({ playerState: 3 });
      await flush(RESUME_CAP_MS + 100);
      expect(lastSound()).toBe(cmd('unMute'));
      expect(moves()).toEqual([cmd('playVideoAt', [2])]);
      say({ ...song(IDS, 1), playerState: 1, currentTime: 0, duration: 100 });
      await flush(1100);
      say({ currentTime: 5 });
      leave();
      expect(onDisk()).toMatchObject({ video: vid(2), at: 5, index: 2 });
      expect(moves()).toHaveLength(1);
    });

    it('counts from the first report, through buffering before the jump', async () => {
      await resumed();
      say({ playerState: 3 }, 'initialDelivery');
      await flush(RESUME_CAP_MS - 5000);
      say({ ...song(IDS, 0) });
      expect(moves()).toEqual([cmd('playVideoAt', [2])]);
      say({ playerState: 3 });
      await flush(4900);
      expect(lastSound()).toBe(cmd('mute'));
      await flush(200);
      expect(lastSound()).toBe(cmd('unMute'));
    });

    it('counts through a pause too: the sound is on again and no jump comes after play', async () => {
      await resumed();
      say({ playerState: 1 }, 'initialDelivery');
      act(() => useWatchStore.getState().setPaused(true));
      await flush(RESUME_CAP_MS - 100);
      expect(lastSound()).not.toBe(cmd('unMute'));
      await flush(200);
      expect(lastSound()).toBe(cmd('unMute'));
      act(() => useWatchStore.getState().setPaused(false));
      say({ ...song(IDS, 0), playerState: 1 });
      expect(moves()).toEqual([]);
    });
  });

  /** Song 3 sought to, and a report from before the seek right after it. */
  async function soughtThenOld() {
    await resumed();
    say({ ...song(IDS, 0), playerState: 1 }, 'initialDelivery');
    say({ ...song(IDS, 2), playerState: 1, duration: 180 });
    expect(moves()).toEqual(DONE);
    await flush(1100);
    say({ currentTime: 0 });
  }

  it.each([
    ['the page closing', leave],
    ['a pause', () => act(() => useWatchStore.getState().setPaused(true))],
    ['a stop', () => act(() => useWatchStore.getState().stop())],
  ])('a time from before the seek is not kept by %s right after it', async (_name, end) => {
    await soughtThenOld();
    end();
    expect(onDisk()).toMatchObject(KEPT);
  });

  it('once the seek shows, or a while after it, the seconds are followed again', async () => {
    await soughtThenOld();
    await flush(1100);
    say({ currentTime: 43 });
    leave();
    expect(onDisk()!.at).toBe(43);
    act(() => useWatchStore.getState().stop());
    cleanup();
    await soughtThenOld();
    await flush(SEEK_SETTLE_MS);
    say({ currentTime: 6 });
    leave();
    expect(onDisk()!.at).toBe(6);
  });

  describe('a list too long for the player to name whole', () => {
    const LONG = Array.from({ length: 200 }, (_, i) => `longlist${String(i + 1).padStart(3, '0')}`);
    const FAR = 'farawayvid1';
    const PLACE = { video: FAR, at: 42, index: 240, count: 260, shuffle: true as const };

    async function longList() {
      await resumed(PLACE);
      say({ ...song(LONG, 0), playerState: 1, currentTime: 0, duration: 100 }, 'initialDelivery');
      expect(moves()).toEqual([]);
      expect(lastSound()).toBe(cmd('unMute'));
      await flush(16_000);
      say({ currentTime: 16 });
      say({ ...song(LONG, 1), currentTime: 0, duration: 100 });
      await flush(16_000);
      say({ currentTime: 16 });
      leave();
    }

    it('plays from its top and keeps the place, song after song and at its end', async () => {
      await longList();
      expect(onDisk()).toMatchObject(PLACE);
      say({ ...song(LONG, 199), currentTime: 0, duration: 100 });
      say({ playerState: 0 });
      act(() => useWatchStore.getState().stop());
      expect(onDisk()).toMatchObject(PLACE);
    });

    it('follows again from the saved song once it comes on', async () => {
      await longList();
      say({ playlistIndex: 239, videoData: { video_id: FAR, title: 'Far' }, currentTime: 0, duration: 100 });
      await flush(2000);
      say({ currentTime: 7 });
      leave();
      expect(onDisk()).toMatchObject({ video: FAR, at: 7, index: 240 });
    });

    it.each(['Next', 'Previous'])('%s on Watch lets the place go', async (name) => {
      await longList();
      act(() => screen.getAllByRole('button', { name })[0]!.click());
      say({ ...song(LONG, 2), currentTime: 0, duration: 100 });
      expect(onDisk()).toMatchObject({ video: LONG[2], index: 3 });
      expect(onDisk()).not.toHaveProperty('shuffle');
    });

    it.each(['Next', 'Previous'])('%s on Listen, which goes through Windows, lets it go too', async (name) => {
      mocks.set('get_now_playing', () => ({ title: PL.label, artist: '', playback_status: 'playing', source_app: 'msedgewebview2.exe' }));
      mocks.set(name === 'Next' ? 'media_next' : 'media_previous', () => null);
      await longList();
      act(() => useWatchStore.getState().setTab('listen'));
      await flush(6000);
      act(() => screen.getAllByRole('button', { name })[0]!.click());
      await flush();
      say({ ...song(LONG, 2), currentTime: 0, duration: 100 });
      expect(onDisk()).toMatchObject({ video: LONG[2], index: 3 });
    });
  });

  it('a song the list no longer holds: an ordinary start, no command, no error', async () => {
    await resumed({ video: 'removedvid1' });
    say({ ...song(IDS, 0), playerState: 1, currentTime: 1, duration: 100 }, 'initialDelivery');
    expect(moves()).toEqual([]);
    expect(lastSound()).toBe(cmd('unMute'));
    expect(useWatchStore.getState().report.error).toBeNull();
    expect(useEmbedModes.getState().shuffle).toBe(false);
    await flush(2000);
    say({ currentTime: 3 });
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(onDisk()).toMatchObject({ video: vid(1), at: 3 });
    expect(onDisk()).not.toHaveProperty('shuffle');
  });

  it('a song the player refuses: back to the first one, and the playlist is not marked as refused', async () => {
    await resumed();
    say(song(IDS, 0), 'initialDelivery');
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { origin: YOUTUBE_EMBED_ORIGIN, data: JSON.stringify({ event: 'onError', info: 150 }), source: win }));
    });
    expect(moves()).toEqual([cmd('playVideoAt', [2]), cmd('playVideoAt', [0])]);
    expect(useWatchStore.getState().report.error).toBeNull();
    expect(entry()).toBeTruthy();
    expect(useLastPlayed.getState().own?.bad).toBeUndefined();
  });

  it('the first song, heard before the jump, never overwrites the place', async () => {
    await resumed();
    say({ playerState: 1, currentTime: 1, duration: 100, playlistIndex: 0, playlist: IDS }, 'initialDelivery');
    say({ currentTime: 2 });
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(entry()).toMatchObject({ video: vid(3), at: 42, index: 3, count: 5, shuffle: true });
  });

  it('a pause pressed while it loads holds the jump back until play', async () => {
    await resumed();
    act(() => useWatchStore.getState().setPaused(true));
    say(song(IDS, 0), 'initialDelivery');
    expect(moves()).toEqual([]);
    act(() => useWatchStore.getState().setPaused(false));
    say({ playerState: 1 });
    expect(moves()).toEqual([cmd('playVideoAt', [2])]);
  });

  it('in a call the Resume button waits, and a start from elsewhere is stopped with the place kept', async () => {
    const e: HistoryEntry = { ...PL, playedAt: Date.now(), index: 3, count: 5, video: vid(3), at: 42, shuffle: true };
    resetHistory([e]);
    resetLastPlayed(null, { ...PL, from: 'watch' });
    await view();
    act(() => useSignalStore.setState({ call: { app: 'teams' } as never }));
    expect((screen.getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => playHistory(e, false));
    await flush();
    expect(useWatchStore.getState().playing).toBeNull();
    expect(entry()).toMatchObject({ video: vid(3), at: 42, index: 3, count: 5, shuffle: true });
  });

  it('a row of Played and Jump back in take the same place; Replay starts from the top and forgets it', async () => {
    const e: HistoryEntry = { ...PL, playedAt: Date.now(), index: 3, count: 5, video: vid(3), at: 42, shuffle: true };
    const place = { video: vid(3), at: 42, shuffle: true };
    resetHistory([e]);
    resetLastPlayed(null, { ...PL, from: 'watch' });
    playHistory(e, false);
    expect(useWatchStore.getState().startPlace).toEqual(place);
    useWatchStore.getState().stop();
    expect(useWatchStore.getState().startPlace).toBeNull();
    const offer = resumeItem(useLastPlayed.getState().own, [PL], true, true)!;
    expect(offer.actionTip).toContain('where it stopped');
    await runForYou(offer);
    expect(useWatchStore.getState().startPlace).toEqual(place);
    playHistory(e, true);
    expect(useWatchStore.getState().startPlace).toBeNull();
    expect(placeOf(entry())).toBeNull();
  });
});

describe('what the buttons say', () => {
  const at = (over: Partial<HistoryEntry>): HistoryEntry => ({ ...PL, playedAt: Date.now(), index: 3, count: 5, ...over });

  it.each(['watch', 'listen'] as const)('%s says Resume only when the playlist has a place', async (tab) => {
    useWatchStore.getState().setTab(tab);
    resetLastPlayed({ title: PL.label, artist: '', source: 'msedgewebview2' }, { ...PL, from: 'watch' });
    resetHistory([at({})]);
    await view();
    expect(screen.getByRole('button', { name: 'Play again' })).toBeTruthy();
    act(() => resetHistory([at({ video: vid(3), at: 42 })]));
    expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
    await act(async () => screen.getByRole('button', { name: 'Resume' }).click());
    expect(useWatchStore.getState().startPlace).toEqual({ video: vid(3), at: 42, shuffle: false });
  });

  it('the tip of a Played row says where it plays from', () => {
    expect(rowTip(at({}))).toBe('Plays the playlist');
    expect(rowTip(at({ video: vid(3), at: 42 }))).toBe('Plays from where it stopped');
  });
});

describe('what is stored', () => {
  const now = Date.UTC(2026, 10, 11);
  const read = (over: object) => readHistory(JSON.stringify([{ ...PL, playedAt: now - 1000, index: 3, count: 5, ...over }]), now)[0]!;

  it('an entry from before the place was kept still reads, and starts from the top', () => {
    const e = read({});
    expect(e).toEqual({ ...PL, playedAt: now - 1000, index: 3, count: 5 });
    expect(placeOf(e)).toBeNull();
  });

  it('a wrong video id drops the place and keeps the entry; a video entry takes none of it', () => {
    expect(read({ video: 'https://x', at: 42, shuffle: true })).toEqual({ ...PL, playedAt: now - 1000, index: 3, count: 5 });
    expect(read({ video: vid(3), at: -4, shuffle: 'yes' })).toEqual({ ...PL, playedAt: now - 1000, index: 3, count: 5, video: vid(3) });
    const v = readHistory(JSON.stringify([{ kind: 'video', id: vid(1), label: 'One', playedAt: now - 1000, video: vid(2), shuffle: true }]), now)[0]!;
    expect(v).toEqual({ kind: 'video', id: vid(1), label: 'One', playedAt: now - 1000 });
  });

  it('a first song barely begun is the top, unless shuffle was on; a later one is a place', () => {
    expect(placeOf(read({ index: 1, video: vid(1), at: 3 }))).toBeNull();
    expect(placeOf(read({ index: 1, video: vid(1), at: 3, shuffle: true }))).toEqual({ video: vid(1), at: 3, shuffle: true });
    expect(placeOf(read({ video: vid(3) }))).toEqual({ video: vid(3), at: 0, shuffle: false });
  });
});
