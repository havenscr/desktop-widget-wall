import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSignalStore } from '../../signals/store';
import { usePlaceStore } from '../../state/places';
import { resetHistory } from './history';
import { OWN_KEY, resetOwnLists } from './ownLists';
import { resetOwnPlay, useOwnPlay } from './ownPlay';
import { playerLink, RESUME_INDEX_MS } from './PlayerFrame';
import { resetPlayModes, useEmbedModes } from './playModes';
import { SAVED_KEY } from './saved';
import { indexOfSong, JUMP_HOLD_MS, MISSING_MS, playList, playOwnSong, playSong, resetSongJump, useSongJump } from './songJump';
import { resetWatch, useWatchStore } from './store';
import { UnwindView } from './testView';
import { YOUTUBE_EMBED_ORIGIN } from './urls';

vi.setConfig({ testTimeout: 20_000 });

const PL = { kind: 'playlist' as const, id: 'PLmockPlaylist0001', label: 'Weekend list' };
const OTHER = { kind: 'playlist' as const, id: 'PLmockPlaylist0002', label: 'Other list' };
const OWN = 'abcdefghijkl';
const KEY = `playlist:${PL.id}`;
const vid = (n: number) => `mockvideo${String(n).padStart(2, '0')}`;
const IDS = [1, 2, 3, 4, 5].map(vid);
const cmd = (func: string, args: unknown[] = []) => JSON.stringify({ event: 'command', func, args });
const w = () => useWatchStore.getState();

let win: Window;
let post: { mock: { calls: unknown[][] }; mockClear: () => void };
const sent = () => post.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('"command"'));
const jumps = () => sent().filter((m) => m.includes('playVideoAt'));
const lastSound = () => sent().filter((m) => /"(mute|unMute)"/.test(m)).at(-1);
const flush = async (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
function load() {
  const frame = document.querySelector('iframe')!;
  win = frame.contentWindow!;
  post = vi.spyOn(win, 'postMessage').mockImplementation(() => {}) as unknown as typeof post;
  act(() => void fireEvent.load(frame));
}
function say(info: object, event = 'infoDelivery') {
  act(() => void window.dispatchEvent(new MessageEvent('message', { origin: YOUTUBE_EMBED_ORIGIN, data: JSON.stringify({ event, info }), source: win })));
}
const song = (ids: string[], n: number) => ({ playlist: ids, playlistIndex: n, videoData: { video_id: ids[n], title: `Song ${ids[n]}` } });
const PLAYING = { playerState: 1 };

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([PL, OTHER, { kind: 'own', id: OWN, label: 'Mine' }]));
  localStorage.setItem(OWN_KEY, JSON.stringify({ v: 1, lists: { [OWN]: { items: IDS.map((id) => ({ id })), shuffle: false, repeat: false } } }));
  resetWatch();
  resetOwnLists();
  resetOwnPlay();
  resetPlayModes();
  resetSongJump();
  resetHistory([]);
  useSignalStore.setState({ call: null });
  usePlaceStore.setState({ active: 'unwind' });
  w().setTab('watch');
  render(<UnwindView />);
  await flush();
});
afterEach(() => {
  cleanup();
  resetSongJump();
  resetOwnPlay();
  resetWatch();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const press = (video: string, place: number, list = PL) => act(() => void playSong(list.id, list.label, video, place));

describe('the player index of a row', () => {
  it('is found by the video, with items skipped, repeated and shuffled', () => {
    // The page shows 1..5; the player left 2 out.
    expect(indexOfSong([1, 3, 4, 5].map(vid), vid(4), 3)).toBe(2);
    expect(indexOfSong([4, 1, 5, 3, 2].map(vid), vid(2), 1)).toBe(4);
    expect(indexOfSong([vid(7), vid(1), vid(7), null, vid(7)], vid(7), 3)).toBe(2);
    expect(indexOfSong([vid(7), vid(1), vid(7), null, vid(7)], vid(7), 5)).toBe(4);
    expect(indexOfSong([vid(1), null], vid(2), 1)).toBe(-1);
  });
});

describe('a song of the playlist in the frame', () => {
  beforeEach(() => {
    act(() => w().play(PL));
    load();
    say({ ...song([4, 1, 5, 3, 2].map(vid), 0), ...PLAYING });
    post.mockClear();
  });

  it('is jumped to at once, by the id in the shuffled order, with no reload and no mute', () => {
    const frame = document.querySelector('iframe');
    press(vid(3), 2);
    expect(jumps()).toEqual([cmd('playVideoAt', [3])]);
    expect(document.querySelector('iframe')).toBe(frame);
    expect(sent().some((m) => m.includes('"mute"'))).toBe(false);
    // One press, one jump; it is over once the player names the song.
    say({ ...song([4, 1, 5, 3, 2].map(vid), 3), ...PLAYING });
    expect(jumps()).toHaveLength(1);
    expect(useSongJump.getState().want).toBeNull();
    expect(w().report.place?.video).toBe(vid(3));
  });

  it('is waited for until the player names it: a late report for the song before never becomes the place', () => {
    const MIX = [4, 1, 5, 3, 2].map(vid);
    // The place the page would save, were it taken now.
    act(() => w().setReport({ place: null }));
    press(vid(3), 2);
    say({ ...song(MIX, 0), ...PLAYING });
    expect(w().report.place).toBeNull();
    expect(useSongJump.getState().want?.video).toBe(vid(3));
    say({ ...song(MIX, 3), ...PLAYING });
    expect(w().report.place?.video).toBe(vid(3));
    expect(useSongJump.getState().want).toBeNull();
  });

  it('is let go after four seconds when it never comes on, and the place is followed again', async () => {
    press(vid(3), 2);
    await flush(JUMP_HOLD_MS - 50);
    expect(useSongJump.getState().want).not.toBeNull();
    await flush(100);
    expect(useSongJump.getState().want).toBeNull();
    say({ ...song([4, 1, 5, 3, 2].map(vid), 1), ...PLAYING });
    expect(w().report.place?.video).toBe(vid(1));
  });

  it('is let go when the owner moves on before it came', () => {
    press(vid(3), 2);
    act(() => void playerLink.send('nextVideo'));
    expect(useSongJump.getState().want).toBeNull();
  });

  it('that is on already is over by its index, as the player does not name it again', async () => {
    press(vid(4), 3);
    expect(jumps()).toEqual([cmd('playVideoAt', [0])]);
    say(PLAYING);
    expect(useSongJump.getState().want).not.toBeNull();
    await flush(RESUME_INDEX_MS);
    say({ currentTime: 2 });
    expect(useSongJump.getState().want).toBeNull();
    say({ currentTime: 12, duration: 60 });
    await flush(1100);
    say({ currentTime: 13 });
    expect(w().report.place).toEqual({ video: vid(4), at: 13 });
  });

  it('plays again from a pause', () => {
    act(() => w().setPaused(true));
    press(vid(1), 0);
    expect(w().paused).toBe(false);
    expect(jumps()).toEqual([cmd('playVideoAt', [1])]);
  });

  it('that the player does not hold is named on its row for a while, and what plays is left alone', async () => {
    press(vid(9), 8);
    expect(jumps()).toEqual([]);
    expect(useSongJump.getState().missing).toEqual({ key: KEY, video: vid(9), place: 8 });
    expect(w().playing?.id).toBe(PL.id);
    expect(w().paused).toBe(false);
    await flush(MISSING_MS + 10);
    expect(useSongJump.getState().missing).toBeNull();
  });

  it('is dropped by a call, which stops the video, and every start is refused until the call ends', () => {
    act(() => w().setPaused(true));
    act(() => useSignalStore.setState({ call: { kind: 'teams', since: 0, camera: false } as never }));
    expect(w().playing).toBeNull();
    expect(playSong(PL.id, PL.label, vid(1), 0)).toBe(false);
    expect(playList(PL.id, PL.label, true)).toBe(false);
    expect(playOwnSong(OWN, vid(1))).toBe(false);
    expect(w().playing).toBeNull();
    expect(useSongJump.getState().want).toBeNull();
  });
});

describe('a song of a playlist that is not on', () => {
  it('starts the playlist silent and jumps once, when the ids come', async () => {
    press(vid(4), 3);
    load();
    expect(w().playing?.id).toBe(PL.id);
    say({}, 'onReady');
    say(PLAYING);
    expect(jumps()).toEqual([]);
    expect(lastSound()).toBe(cmd('mute'));
    say({ ...song(IDS, 0), ...PLAYING });
    expect(jumps()).toEqual([cmd('playVideoAt', [3])]);
    expect(lastSound()).toBe(cmd('mute'));
    // The first song never becomes the playlist's place.
    expect(w().report.place).toBeNull();
    say({ ...song(IDS, 3), ...PLAYING });
    expect(lastSound()).toBe(cmd('unMute'));
    expect(w().muted).toBe(false);
    expect(w().report.place?.video).toBe(vid(4));
    say({ ...song(IDS, 3), ...PLAYING });
    expect(jumps()).toHaveLength(1);
  });

  it('is not over while the report at its index still names the song before: no sound, no shuffle', () => {
    act(() => void playList(PL.id, PL.label, true));
    vi.spyOn(Math, 'random').mockReturnValue(0.7);
    press(vid(4), 3);
    load();
    say({ ...song(IDS, 0), ...PLAYING });
    expect(jumps()).toEqual([cmd('playVideoAt', [3])]);
    say({ playlist: IDS, playlistIndex: 3, videoData: { video_id: vid(1), title: 'Song before' }, ...PLAYING });
    expect(lastSound()).toBe(cmd('mute'));
    expect(sent().some((m) => m.includes('setShuffle'))).toBe(false);
    expect(useSongJump.getState().want).not.toBeNull();
    say({ videoData: { video_id: vid(4), title: 'Song 4' } });
    expect(lastSound()).toBe(cmd('unMute'));
    expect(sent().filter((m) => m.includes('setShuffle'))).toEqual([cmd('setShuffle', [true])]);
    expect(useSongJump.getState().want).toBeNull();
  });

  it('counts by its index alone only when no video is named, and only after it has played there a while', async () => {
    press(vid(4), 3);
    load();
    say({ playlist: IDS, playlistIndex: 0, ...PLAYING });
    say({ playlistIndex: 3 });
    await flush(RESUME_INDEX_MS + 100);
    say({ playlistIndex: 3 });
    expect(lastSound()).toBe(cmd('mute'));
    say(PLAYING);
    expect(lastSound()).toBe(cmd('mute'));
    await flush(RESUME_INDEX_MS - 200);
    expect(useSongJump.getState().want).not.toBeNull();
  });

  it('that the list holds twice is on only at the row asked for', () => {
    const TWICE = [7, 1, 2, 7].map(vid);
    press(vid(7), 3);
    load();
    say({ ...song(TWICE, 0), ...PLAYING });
    expect(jumps()).toEqual([cmd('playVideoAt', [3])]);
    say({ ...song(TWICE, 0), ...PLAYING });
    expect(lastSound()).toBe(cmd('mute'));
    say({ ...song(TWICE, 3), ...PLAYING });
    expect(lastSound()).toBe(cmd('unMute'));
  });

  it('wins over a resume asked for in the same moment, before the player is there', () => {
    act(() => {
      w().play(PL, { video: vid(5), at: 30, shuffle: false });
      playSong(PL.id, PL.label, vid(2), 1);
    });
    load();
    say({ ...song(IDS, 0), ...PLAYING });
    say({ ...song(IDS, 1), ...PLAYING, duration: 60 });
    expect(jumps()).toEqual([cmd('playVideoAt', [1])]);
    expect(sent().some((m) => m.includes('seekTo'))).toBe(false);
    expect(lastSound()).toBe(cmd('unMute'));
    expect(w().report.place?.video).toBe(vid(2));
  });

  it('is silent for four seconds at most, and still jumps when the ids come late', async () => {
    press(vid(4), 3);
    load();
    say(PLAYING);
    await flush(JUMP_HOLD_MS - 50);
    expect(lastSound()).toBe(cmd('mute'));
    await flush(100);
    expect(lastSound()).toBe(cmd('unMute'));
    say({ ...song(IDS, 0), ...PLAYING });
    expect(jumps()).toEqual([cmd('playVideoAt', [3])]);
  });

  it('lets the sound go after four seconds when the player never says the song is on', async () => {
    press(vid(4), 3);
    load();
    say({ ...song(IDS, 0), ...PLAYING });
    await flush(JUMP_HOLD_MS + 50);
    expect(lastSound()).toBe(cmd('unMute'));
    expect(useSongJump.getState().want).toBeNull();
  });

  it('keeps the owner’s own mute through the wait', () => {
    press(vid(4), 3);
    load();
    act(() => w().setMuted(true));
    say({ ...song(IDS, 0), ...PLAYING });
    say({ ...song(IDS, 3), ...PLAYING });
    expect(lastSound()).toBe(cmd('mute'));
    expect(w().muted).toBe(true);
  });

  it('is not heard early when the sound is turned on during the wait', () => {
    press(vid(4), 3);
    load();
    act(() => w().setMuted(true));
    act(() => w().setMuted(false));
    expect(lastSound()).toBe(cmd('mute'));
  });

  it('that the player does not hold leaves the playlist playing from its top, with sound', () => {
    press(vid(9), 8);
    load();
    say({ ...song(IDS, 0), ...PLAYING });
    expect(jumps()).toEqual([]);
    expect(lastSound()).toBe(cmd('unMute'));
    expect(useSongJump.getState().missing?.video).toBe(vid(9));
  });

  it('waits for play when it was paused first', () => {
    press(vid(4), 3);
    load();
    act(() => w().setPaused(true));
    say(song(IDS, 0));
    expect(jumps()).toEqual([]);
    act(() => w().setPaused(false));
    expect(jumps()).toEqual([cmd('playVideoAt', [3])]);
  });
});

describe('the held song is dropped', () => {
  const ids = () => say({ ...song(IDS, 0), ...PLAYING });

  it('by a stop', () => {
    press(vid(4), 3);
    act(() => w().stop());
    expect(useSongJump.getState().want).toBeNull();
  });

  it('by another play', () => {
    press(vid(4), 3);
    act(() => w().play(OTHER));
    expect(useSongJump.getState().want).toBeNull();
    load();
    ids();
    expect(jumps()).toEqual([]);
    expect(lastSound()).toBe(cmd('unMute'));
  });

  it('by the same playlist pressed again, and the sound comes on', () => {
    press(vid(4), 3);
    load();
    act(() => w().play(PL));
    expect(useSongJump.getState().want).toBeNull();
    ids();
    expect(jumps()).toEqual([]);
    expect(lastSound()).toBe(cmd('unMute'));
  });

  it('by a second press: the last one wins', () => {
    press(vid(4), 3);
    load();
    press(vid(2), 1);
    ids();
    expect(jumps()).toEqual([cmd('playVideoAt', [1])]);
  });

  it('by a page reload: nothing of it is stored', () => {
    press(vid(4), 3);
    expect(JSON.stringify({ ...localStorage })).not.toContain(vid(4) + '","place"');
    expect(Object.values({ ...localStorage }).some((v) => String(v).includes('"want"'))).toBe(false);
  });
});

describe('a pressed song and a resume', () => {
  const place = { video: vid(5), at: 90, shuffle: false };

  it('a press ends the resume under way: only the pressed song is gone to', () => {
    act(() => w().play(PL, place));
    load();
    say(PLAYING);
    press(vid(2), 1);
    say({ ...song(IDS, 0), ...PLAYING, duration: 200 });
    say({ ...song(IDS, 1), ...PLAYING, duration: 200 });
    expect(jumps()).toEqual([cmd('playVideoAt', [1])]);
    expect(sent().some((m) => m.includes('seekTo'))).toBe(false);
    expect(lastSound()).toBe(cmd('unMute'));
    expect(w().report.place?.video).toBe(vid(2));
  });

  it('a press lets go of a place held for a song beyond the ids', () => {
    const long = Array.from({ length: 195 }, (_, i) => `longvideo${String(i).padStart(2, '0')}`.slice(0, 11).padEnd(11, 'x'));
    const ids = long.map((_, i) => `lv${String(i).padStart(9, '0')}`);
    act(() => w().play(PL, place));
    load();
    say({ ...song(ids, 0), ...PLAYING });
    expect(w().report.place).toBeNull();
    press(ids[7]!, 7);
    say({ ...song(ids, 7), ...PLAYING });
    expect(w().report.place?.video).toBe(ids[7]);
  });
});

describe('Play and Shuffle', () => {
  it('Play starts from the top, again when it is on', () => {
    act(() => void playList(PL.id, PL.label));
    const was = w().restart;
    act(() => void playList(PL.id, PL.label));
    expect(w().restart).toBe(was + 1);
    expect(useSongJump.getState().want).toBeNull();
  });

  it('Shuffle starts on one picked at random, then turns the player’s own shuffle on', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    act(() => void playList(PL.id, PL.label, true));
    load();
    say({ ...song(IDS, 0), ...PLAYING });
    expect(jumps()).toEqual([cmd('playVideoAt', [2])]);
    expect(useEmbedModes.getState().shuffle).toBe(false);
    say({ ...song(IDS, 2), ...PLAYING });
    expect(sent()).toContain(cmd('setShuffle', [true]));
    expect(useEmbedModes.getState().shuffle).toBe(true);
    expect(lastSound()).toBe(cmd('unMute'));
  });

  it('a playlist that is not in the Watch list plays too, and is not saved', () => {
    act(() => void playList('PLnotSavedMock0009', 'Found list'));
    expect(w().playing).toMatchObject({ kind: 'playlist', id: 'PLnotSavedMock0009', label: 'Found list' });
    expect(w().saved).toHaveLength(3);
  });
});

describe('a playlist made on the wall', () => {
  it('plays from the pressed song and jumps within it, leaving the page open', async () => {
    act(() => void playOwnSong(OWN, vid(3)));
    await flush(1000);
    expect(w().playing?.id).toBe(vid(3));
    expect(useOwnPlay.getState().follow).toBe(false);
    act(() => void playOwnSong(OWN, vid(5)));
    await flush(2000);
    expect(w().playing?.id).toBe(vid(5));
    expect(useOwnPlay.getState().listId).toBe(OWN);
  });
});
