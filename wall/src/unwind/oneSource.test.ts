import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { SpotifyPlayback } from '../music/spotify';
import { beforeSpotify, beforeVideo, KNOWN_PLAYBACK_MS, LOOKUP_TIMEOUT_MS, noteSpotifyPlayback, playsHere, resetKnownPlayback, STATUS_RETRY_MS } from './oneSource';
import { useSpotifyStart } from './spotify/model';
import { resetSpotifyStatus, useSpotifyStatus } from './spotify/status';
import { playFrom, resetQueue } from './ytmusic/queue';
import type { YtVideo } from '../music/youtube';
import { resetWatch, useWatchStore } from './watch/store';

const playback = (over: Partial<SpotifyPlayback> = {}, kind = 'Computer', thisPc = kind.toLowerCase() === 'computer'): SpotifyPlayback => ({ playing: true, device: { name: 'Desk', kind, thisPc }, track: null, progressMs: 0, shuffle: false, ...over });
const settle = () => new Promise((r) => setTimeout(r, 0));
let pauses = 0;
let cancels = 0;
let pausedDevices: (string | undefined)[] = [];
let reply: SpotifyPlayback | null = null;
const VIDEO = { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' } as const;

beforeEach(() => {
  pauses = 0;
  cancels = 0;
  reply = playback();
  localStorage.clear();
  resetWatch();
  resetSpotifyStatus();
  resetKnownPlayback();
  resetQueue();
  useSpotifyStart.setState({ starting: false });
  pausedDevices = [];
  mocks.set('wall2_media_playing', () => []);
  mocks.set('wall2_spotify_cancel_start', () => void cancels++);
  mocks.set('wall2_spotify_playback', () => reply);
  mocks.set('wall2_spotify_pause', (a: unknown) => {
    pauses++;
    pausedDevices.push((a as { deviceId?: string } | undefined)?.deviceId);
  });
});
afterEach(() => mocks.clear());

describe('a video starts', () => {
  it('pauses Spotify when it plays on this computer', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    beforeVideo();
    await settle();
    expect(pauses).toBe(1);
  });

  it('leaves Spotify alone on a speaker, a phone, when paused, or when Spotify is not set up', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    reply = playback({}, 'Speaker');
    beforeVideo();
    reply = playback({}, 'Smartphone');
    beforeVideo();
    reply = playback({ playing: false });
    beforeVideo();
    reply = null;
    beforeVideo();
    useSpotifyStatus.setState({ status: { setup: false, signedIn: false, reason: null }, failed: false });
    reply = playback();
    beforeVideo();
    await settle();
    expect(pauses).toBe(0);
  });

  it('asks for the status first when the wall opened on Watch and has none yet, then pauses', async () => {
    let statusReads = 0;
    mocks.set('wall2_spotify_status', () => {
      statusReads += 1;
      return { setup: true, signedIn: true, reason: null };
    });
    beforeVideo();
    await settle();
    await settle();
    expect(statusReads).toBe(1);
    expect(pauses).toBe(1);
  });

  it('with no status yet and Spotify not signed in, asks once and leaves it alone', async () => {
    let statusReads = 0;
    mocks.set('wall2_spotify_status', () => {
      statusReads += 1;
      return { setup: true, signedIn: false, reason: null };
    });
    beforeVideo();
    await settle();
    await settle();
    expect(statusReads).toBe(1);
    expect(pauses).toBe(0);
  });

  it('two quick starts with no status share one status read', async () => {
    let statusReads = 0;
    let answer: (v: unknown) => void = () => {};
    mocks.set('wall2_spotify_status', () => {
      statusReads += 1;
      return new Promise((r) => (answer = r));
    });
    beforeVideo();
    beforeVideo();
    answer({ setup: true, signedIn: true, reason: null });
    await settle();
    await settle();
    await settle();
    expect(statusReads).toBe(1);
  });

  it('a failed status read is not repeated on every start, only after a minute', async () => {
    vi.useFakeTimers();
    try {
      let statusReads = 0;
      mocks.set('wall2_spotify_status', () => {
        statusReads += 1;
        throw new Error('down');
      });
      beforeVideo();
      await vi.advanceTimersByTimeAsync(0);
      beforeVideo();
      beforeVideo();
      await vi.advanceTimersByTimeAsync(0);
      expect(statusReads).toBe(1);
      await vi.advanceTimersByTimeAsync(STATUS_RETRY_MS + 1);
      beforeVideo();
      await vi.advanceTimersByTimeAsync(0);
      expect(statusReads).toBe(2);
      expect(pauses).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a status read that hangs is given up on, and a fresh known read still pauses at once', async () => {
    vi.useFakeTimers();
    try {
      mocks.set('wall2_spotify_status', () => new Promise(() => undefined));
      beforeVideo();
      await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS + 1);
      expect(pauses).toBe(0);
      noteSpotifyPlayback(playback());
      beforeVideo();
      await vi.advanceTimersByTimeAsync(0);
      expect(pauses).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is not held up by Spotify: the video is already playing when the answer comes', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    mocks.set('wall2_spotify_playback', () => new Promise(() => undefined));
    useWatchStore.getState().playPinned({ kind: 'video', id: 'Ab3dEfGh1jK' }, 'x');
    expect(useWatchStore.getState().playing?.id).toBe('Ab3dEfGh1jK');
  });

  it('is asked by every way a video starts', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    useWatchStore.getState().playPinned({ kind: 'video', id: 'Ab3dEfGh1jK' }, 'x');
    await settle();
    useWatchStore.getState().stop();
    useWatchStore.getState().playMusic('Cd3dEfGh1jK', 'y');
    await settle();
    useWatchStore.getState().stop();
    useWatchStore.getState().playOwnVideo('Ef3dEfGh1jK', 'z');
    await settle();
    expect(pauses).toBe(3);
  });

  it('is asked when a paused video resumes, from any caller of setPaused, and not when it already plays', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    useWatchStore.setState({ playing: { ...VIDEO }, paused: true });
    useWatchStore.getState().setPaused(false);
    await settle();
    expect(pauses).toBe(1);
    expect(useWatchStore.getState().paused).toBe(false);
    useWatchStore.getState().setPaused(false);
    useWatchStore.getState().setPaused(true);
    await settle();
    expect(pauses).toBe(1);
  });

  it('is not asked again by an auto-advance to the next track while a video plays', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    let lookups = 0;
    mocks.set('wall2_spotify_playback', () => {
      lookups++;
      return playback({}, 'Speaker');
    });
    useWatchStore.getState().playMusic('Cd3dEfGh1jK', 'y');
    await settle();
    expect(lookups).toBe(1);
    useWatchStore.getState().playMusic('Ef3dEfGh1jK', 'z');
    useWatchStore.getState().playMusic('Ef3dEfGh1jK', 'z');
    await settle();
    expect(lookups).toBe(1);
  });

  it('never pauses Spotify on another computer, and does on this one', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    reply = playback({}, 'Computer', false);
    beforeVideo();
    await settle();
    expect(pauses).toBe(0);
    reply = playback({}, 'Computer', true);
    beforeVideo();
    await settle();
    expect(pauses).toBe(1);
  });
});

describe('a slow or hung Spotify lookup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    mocks.set('wall2_spotify_playback', () => new Promise(() => undefined));
  });
  afterEach(() => vi.useRealTimers());

  it('pauses at once from a recent read that says it plays here, without waiting for the lookup', async () => {
    noteSpotifyPlayback(playback());
    beforeVideo();
    await vi.advanceTimersByTimeAsync(0);
    expect(pauses).toBe(1);
  });

  it('does not trust an old read, a read of another device, or a read of a pause', async () => {
    noteSpotifyPlayback(playback());
    await vi.advanceTimersByTimeAsync(KNOWN_PLAYBACK_MS + 1);
    beforeVideo();
    noteSpotifyPlayback(playback({}, 'Speaker'));
    beforeVideo();
    noteSpotifyPlayback(playback({ playing: false }));
    beforeVideo();
    await vi.advanceTimersByTimeAsync(0);
    expect(pauses).toBe(0);
  });

  it('tries a lookup that hangs once more, and pauses when the retry answers', async () => {
    let n = 0;
    mocks.set('wall2_spotify_playback', () => (++n === 1 ? new Promise(() => undefined) : playback()));
    beforeVideo();
    await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS + 10);
    expect(n).toBe(2);
    expect(pauses).toBe(1);
  });

  it('tries a failed lookup once more, and then gives up quietly', async () => {
    let n = 0;
    mocks.set('wall2_spotify_playback', () => {
      n++;
      throw new Error('down');
    });
    beforeVideo();
    await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS * 3);
    expect(n).toBe(2);
    expect(pauses).toBe(0);
  });

  it('pauses when a slow lookup answers within the limit that Spotify plays here', async () => {
    mocks.set('wall2_spotify_playback', () => new Promise((r) => setTimeout(() => r(playback()), LOOKUP_TIMEOUT_MS - 500)));
    beforeVideo();
    await vi.advanceTimersByTimeAsync(LOOKUP_TIMEOUT_MS);
    expect(pauses).toBe(1);
  });
});

describe('a late lookup', () => {
  it('does not pause Spotify that started again after the video', async () => {
    vi.useFakeTimers();
    try {
      useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
      let release: (p: SpotifyPlayback | null) => void = () => undefined;
      mocks.set('wall2_spotify_playback', () => new Promise<SpotifyPlayback | null>((r) => (release = r)));
      useWatchStore.setState({ playing: { ...VIDEO }, paused: false });
      beforeVideo();
      // The owner presses Spotify play before the lookup answers: the video pauses and Spotify starts.
      beforeSpotify();
      release(playback());
      await vi.advanceTimersByTimeAsync(10);
      expect(pauses).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Spotify starts', () => {
  it('pauses a wall video that plays', () => {
    useWatchStore.setState({ playing: { ...VIDEO }, paused: false });
    beforeSpotify();
    expect(useWatchStore.getState().paused).toBe(true);
  });

  it('hands back an undo that resumes the video it paused, only while nothing changed it', () => {
    useWatchStore.setState({ playing: { ...VIDEO }, paused: false });
    beforeSpotify()();
    expect(useWatchStore.getState().paused).toBe(false);
    const undo = beforeSpotify();
    expect(useWatchStore.getState().paused).toBe(true);
    undo();
    expect(useWatchStore.getState().paused).toBe(false);
    const again = beforeSpotify();
    useWatchStore.setState({ playing: { ...VIDEO, id: 'Zz3dEfGh1jK' } });
    useWatchStore.setState({ paused: true });
    again();
    expect(useWatchStore.getState().paused).toBe(true);
    useWatchStore.setState({ playing: { ...VIDEO }, paused: true });
    beforeSpotify()();
    expect(useWatchStore.getState().paused).toBe(true);
  });

  it('does nothing when no video plays', () => {
    beforeSpotify();
    expect(useWatchStore.getState().paused).toBe(false);
    expect(useWatchStore.getState().playing).toBeNull();
  });
});

describe('where Spotify plays', () => {
  it('counts only a playing computer', () => {
    expect(playsHere(playback())).toBe(true);
    expect(playsHere(playback({}, 'computer'))).toBe(true);
    expect(playsHere(playback({}, 'Speaker'))).toBe(false);
    // Two computers: only the one Rust marked as this PC counts, whatever its kind says.
    expect(playsHere(playback({}, 'Computer', false))).toBe(false);
    expect(playsHere({ ...playback(), device: { name: 'Desk', kind: 'Computer' } })).toBe(false);
    expect(playsHere(playback({ playing: false }))).toBe(false);
    expect(playsHere(playback({ device: null }))).toBe(false);
    expect(playsHere(null)).toBe(false);
  });
});

describe('a Spotify play that fails', () => {
  it('puts the paused video back', async () => {
    const { playWhole } = await import('./spotify/playItem');
    useWatchStore.setState({ playing: { ...VIDEO }, paused: false });
    mocks.set('wall2_spotify_devices', () => []);
    mocks.set('wall2_spotify_play', () => {
      throw new Error('nope');
    });
    await expect(playWhole({ id: 'a'.repeat(22), name: 'x', kind: 'playlist', imageUrl: null, thumbUrl: null, subtitle: null, count: null }, false, () => undefined)).rejects.toBeDefined();
    expect(useWatchStore.getState().paused).toBe(false);
  });
});

describe('the Spotify app installed from Edge (a Web Player device)', () => {
  const edge = (over: Partial<SpotifyPlayback> = {}): SpotifyPlayback => ({
    ...playback({}, 'Computer', false),
    device: { id: 'edge-device-1', name: 'Web Player (Microsoft Edge)', kind: 'Computer', thisPc: false },
    track: { id: 'a'.repeat(22), name: 'Tokyo Burnout', artists: 'Tokyo Rose', album: 'x', durationMs: 1000, imageUrl: null, thumbUrl: null, playable: true },
    ...over,
  });
  const session = (over: Record<string, unknown> = {}) => ({ title: 'Tokyo Burnout', artist: 'Tokyo Rose', ...over });
  const VIDEO_SESSION = { title: 'Night drive mix', artist: 'Some Channel' };
  beforeEach(() => useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false }));

  it('is paused, by its device id, when a playing Windows media session plays the same song', async () => {
    reply = edge();
    mocks.set('wall2_media_playing', () => [session()]);
    beforeVideo();
    await settle();
    expect(pauses).toBe(1);
    expect(pausedDevices).toEqual(['edge-device-1']);
  });

  it('is paused when the wall video is the first playing session and the Spotify song the second', async () => {
    reply = edge();
    mocks.set('wall2_media_playing', () => [VIDEO_SESSION, session()]);
    beforeVideo();
    await settle();
    expect(pauses).toBe(1);
    expect(pausedDevices).toEqual(['edge-device-1']);
  });

  it('is left alone when the playing sessions have another song, another artist, no artist, or none play', async () => {
    reply = edge();
    for (const list of [[session({ title: 'Other' })], [session({ artist: 'Someone Else' })], [session({ artist: '' })], [VIDEO_SESSION], []]) {
      mocks.set('wall2_media_playing', () => list);
      resetKnownPlayback();
      beforeVideo();
      await settle();
    }
    expect(pauses).toBe(0);
  });

  it('is left alone when Spotify itself is paused, even with the same song listed', async () => {
    mocks.set('wall2_media_playing', () => [session()]);
    reply = edge({ playing: false });
    beforeVideo();
    await settle();
    expect(pauses).toBe(0);
  });

  it('is left alone when the list cannot be read', async () => {
    reply = edge();
    mocks.set('wall2_media_playing', () => {
      throw new Error('no sessions');
    });
    beforeVideo();
    await settle();
    expect(pauses).toBe(0);
  });

  it('is left alone on another device kind, even with the same song listed', async () => {
    mocks.set('wall2_media_playing', () => [session()]);
    reply = edge({ device: { id: 'phone-1', name: 'Phone', kind: 'Smartphone', thisPc: false } });
    beforeVideo();
    reply = edge({ device: { id: 'kitchen-1', name: 'Kitchen', kind: 'Speaker', thisPc: false } });
    beforeVideo();
    await settle();
    expect(pauses).toBe(0);
  });

  it('matches a title longer than 80 characters, which Spotify holds cut to 80', () => {
    const long = 'T'.repeat(100);
    const cutTrack = { ...edge().track!, name: long.slice(0, 80) };
    expect(playsHere(edge({ track: cutTrack }), [session({ title: long })])).toBe(true);
    expect(playsHere(edge({ track: cutTrack }), [session({ title: 'T'.repeat(79) + 'X' })])).toBe(false);
  });

  it('matches on the first artist when the artists are joined differently', () => {
    const two = edge({ track: { ...edge().track!, artists: 'Artist A, Artist B' } });
    expect(playsHere(two, [session({ artist: 'Artist A & Artist B' })])).toBe(true);
    expect(playsHere(two, [session({ artist: 'Artist A; Artist B' })])).toBe(true);
    expect(playsHere(two, [session({ artist: 'Artist A' })])).toBe(true);
    expect(playsHere(two, [session({ artist: 'artist a feat. Artist B' })])).toBe(true);
    expect(playsHere(two, [session({ artist: 'Artist C & Artist B' })])).toBe(false);
  });

  it('playsHere counts a session match only when sessions are given', () => {
    expect(playsHere(edge())).toBe(false);
    expect(playsHere(edge(), [session()])).toBe(true);
    expect(playsHere(edge(), [VIDEO_SESSION, session()])).toBe(true);
    expect(playsHere(edge(), [session({ title: 'Other' })])).toBe(false);
  });
});

describe('a pending Spotify cold start', () => {
  it('is cancelled when a video starts', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    useSpotifyStart.setState({ starting: true });
    beforeVideo();
    await settle();
    expect(cancels).toBe(1);
  });

  it('is left alone when none is under way', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    beforeVideo();
    await settle();
    expect(cancels).toBe(0);
  });
});

describe('a pick in the YouTube Music queue while a wall song plays', () => {
  const rows = (n: number): YtVideo[] => Array.from({ length: n }, (_, i) => ({ id: `vid${String(i).padStart(8, '0')}`, title: `Clip ${i}`, channel: 'C', seconds: 200, thumb: null, playable: 'yes' }));
  const LIST = { list: 'songs', playlistId: 'PLtest1' } as const;

  it('pauses Spotify when the owner picks a row, and not when the queue advances by itself', async () => {
    useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
    useWatchStore.getState().playMusic('vid00000000', 'Clip 0');
    await settle();
    expect(pauses).toBe(1);
    reply = playback();
    resetKnownPlayback();
    // The wall song plays; the owner picks another row.
    playFrom(rows(4), 2, LIST);
    await settle();
    expect(pauses).toBe(2);
    // An auto-advance (the store's own playMusic) asks nothing more.
    reply = playback();
    useWatchStore.getState().playMusic('vid00000003', 'Clip 3');
    await settle();
    expect(pauses).toBe(2);
  });
});
