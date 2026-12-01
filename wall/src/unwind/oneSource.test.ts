import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { SpotifyPlayback } from '../music/spotify';
import { beforeSpotify, beforeVideo, KNOWN_PLAYBACK_MS, LOOKUP_TIMEOUT_MS, noteSpotifyPlayback, playsHere, resetKnownPlayback, STATUS_RETRY_MS } from './oneSource';
import { resetSpotifyStatus, useSpotifyStatus } from './spotify/status';
import { resetWatch, useWatchStore } from './watch/store';

const playback = (over: Partial<SpotifyPlayback> = {}, kind = 'Computer', thisPc = kind.toLowerCase() === 'computer'): SpotifyPlayback => ({ playing: true, device: { name: 'Desk', kind, thisPc }, track: null, progressMs: 0, shuffle: false, ...over });
const settle = () => new Promise((r) => setTimeout(r, 0));
let pauses = 0;
let reply: SpotifyPlayback | null = null;
const VIDEO = { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' } as const;

beforeEach(() => {
  pauses = 0;
  reply = playback();
  localStorage.clear();
  resetWatch();
  resetSpotifyStatus();
  resetKnownPlayback();
  mocks.set('wall2_spotify_playback', () => reply);
  mocks.set('wall2_spotify_pause', () => void pauses++);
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
