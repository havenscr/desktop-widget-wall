import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { SpotifyPlayback } from '../music/spotify';
import { beforeSpotify, beforeVideo, playsHere } from './oneSource';
import { resetSpotifyStatus, useSpotifyStatus } from './spotify/status';
import { resetWatch, useWatchStore } from './watch/store';

const playback = (over: Partial<SpotifyPlayback> = {}, kind = 'Computer'): SpotifyPlayback => ({ playing: true, device: { name: 'Desk', kind }, track: null, progressMs: 0, shuffle: false, ...over });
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
    resetSpotifyStatus();
    reply = playback();
    beforeVideo();
    await settle();
    expect(pauses).toBe(0);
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
    useWatchStore.getState().playMusic('Cd3dEfGh1jK', 'y');
    await settle();
    useWatchStore.getState().playOwnVideo('Ef3dEfGh1jK', 'z');
    await settle();
    expect(pauses).toBe(3);
  });
});

describe('Spotify starts', () => {
  it('pauses a wall video that plays', () => {
    useWatchStore.setState({ playing: { ...VIDEO }, paused: false });
    beforeSpotify();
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
    expect(playsHere(playback({ playing: false }))).toBe(false);
    expect(playsHere(playback({ device: null }))).toBe(false);
    expect(playsHere(null)).toBe(false);
  });
});
