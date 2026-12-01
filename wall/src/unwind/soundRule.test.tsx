import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { pcSpeaker } from '../home/pcSpeaker';
import type { SonosSpeaker, SonosSummary } from '../home/soundModel';
import type { SpotifyPlayback } from '../music/spotify';
import { resetNowPlaying } from '../music/store';
import { usePlaceStore } from '../state/places';
import { HoverTipLayer, resetTip } from '../ui/HoverTip';
import { useListenSource, resetListenSource } from './spotify/model';
import { playWhole } from './spotify/playItem';
import { resetSpotifyStatus, useSpotifyStatus } from './spotify/status';
import { SPOTIFY_VOLUME_POLL_MS } from './spotify/useSpotifyVolume';
import { resetPins } from './watch/pins';
import { resetSleep } from './watch/sleep';
import { resetWatch, useWatchStore } from './watch/store';
import { UnwindView } from './watch/testView';

vi.setConfig({ testTimeout: 20_000 });

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const spk = (name: string): SonosSpeaker => ({ name, state: 'playing', volume: 40, input: 'lineIn', group: 'G1', online: true });
const sonos = { speakers: [spk('Office Speaker')], groups: [], presets: [], music: [], controls: [], scenes: [], sleepTimers: [], nowPlaying: null, currentGroup: null, readAtMs: Date.now(), canSkip: false } as unknown as SonosSummary;
const playback = (over: Partial<SpotifyPlayback> = {}, device: Partial<NonNullable<SpotifyPlayback['device']>> = {}): SpotifyPlayback => ({ playing: true, device: { name: 'Desk', kind: 'Computer', thisPc: true, volume: 33, ...device }, track: null, progressMs: 0, shuffle: false, ...over });

let calls: { name: string; args: unknown }[] = [];
let reply: SpotifyPlayback | null = null;
const names = () => calls.map((c) => c.name);
const slider = () => document.querySelector('.u-qvol input') as HTMLInputElement;
const sound = () => document.querySelector('.u-snd') as HTMLButtonElement;

async function show(tab: 'listen' | 'watch') {
  useWatchStore.getState().setTab(tab);
  const r = render(
    <>
      <UnwindView />
      <HoverTipLayer />
    </>,
  );
  await flush(100);
  return r;
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  calls = [];
  reply = null;
  resetWatch();
  resetPins();
  resetSleep();
  resetListenSource();
  resetSpotifyStatus();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  const watch = (name: string) => (a: unknown) => void calls.push({ name, args: a });
  mocks.set('get_now_playing', () => null);
  mocks.set('wall2_sonos_summary', () => sonos);
  mocks.set('wall2_sonos_volume', watch('wall2_sonos_volume'));
  mocks.set('set_audio_session_volume', watch('set_audio_session_volume'));
  mocks.set('get_audio_sessions', () => ({ master: { volume: 50, muted: false }, sessions: [{ id: '1:Spotify.exe', name: 'Spotify.exe', volume: 70, muted: false }] }));
  mocks.set('wall2_spotify_status', () => ({ setup: true, signedIn: true, reason: null }));
  mocks.set('wall2_spotify_playback', () => reply);
  mocks.set('wall2_spotify_volume', watch('wall2_spotify_volume'));
  mocks.set('wall2_spotify_pause', watch('wall2_spotify_pause'));
  useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });
});
afterEach(() => {
  resetTip();
  resetSleep();
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  localStorage.clear();
});

describe('the pick', () => {
  it('stays what Home reads: the first online, playing line-in speaker', () => {
    expect(pcSpeaker(sonos)?.name).toBe('Office Speaker');
  });
});

describe('the Unwind slider never reaches a speaker or the Windows mixer', () => {
  it('on Watch, with a Sonos speaker playing the PC, it drives the video level only', async () => {
    await show('watch');
    expect(slider().getAttribute('aria-label')).toBe('Volume of Watch');
    fireEvent.change(slider(), { target: { value: '25' } });
    fireEvent.pointerUp(slider());
    await flush(1000);
    expect(useWatchStore.getState().volume).toBe(25);
    expect(calls).toEqual([]);
  });

  it('on Listen with nothing playing, it shows and drives the video level', async () => {
    useWatchStore.getState().setVolume(60);
    await show('listen');
    expect(slider().value).toBe('60');
    fireEvent.change(slider(), { target: { value: '45' } });
    await flush(1000);
    expect(useWatchStore.getState().volume).toBe(45);
    expect(calls).toEqual([]);
  });

  it('with an app session playing in Windows and Spotify not set up, it still leaves the mixer alone', async () => {
    resetSpotifyStatus();
    mocks.set('wall2_spotify_status', () => ({ setup: false, signedIn: false, reason: null }));
    mocks.set('get_now_playing', () => ({ title: 'Song', artist: 'A', playback_status: 'playing', source_app: 'Spotify' }));
    await show('listen');
    await flush(3500);
    fireEvent.change(slider(), { target: { value: '15' } });
    await act(async () => sound().click());
    await flush(1000);
    expect(names()).toEqual([]);
  });
});

describe('the slider while Spotify plays on this computer', () => {
  it('shows Spotify level, sends the final value about 300 ms after the last move, and never touches the video level', async () => {
    reply = playback();
    useWatchStore.getState().setVolume(80);
    await show('listen');
    expect(slider().value).toBe('33');
    expect(slider().getAttribute('aria-label')).toBe('Volume of Spotify');
    fireEvent.change(slider(), { target: { value: '40' } });
    await flush(100);
    fireEvent.change(slider(), { target: { value: '55' } });
    await flush(200);
    expect(names()).toEqual([]);
    await flush(150);
    expect(calls).toEqual([{ name: 'wall2_spotify_volume', args: { level: 55 } }]);
    expect(useWatchStore.getState().volume).toBe(80);
  });

  it('keeps the moved level on screen, then follows what Spotify reports', async () => {
    reply = playback();
    await show('listen');
    fireEvent.change(slider(), { target: { value: '70' } });
    await flush(400);
    expect(slider().value).toBe('70');
    reply = playback({}, { volume: 62 });
    await flush(SPOTIFY_VOLUME_POLL_MS);
    expect(slider().value).toBe('62');
  });

  it('the sound button silences Spotify and brings it back', async () => {
    reply = playback();
    await show('listen');
    await act(async () => sound().click());
    await flush(400);
    expect(calls[calls.length - 1]).toEqual({ name: 'wall2_spotify_volume', args: { level: 0 } });
  });

  it('a wall video that plays takes the slider back', async () => {
    reply = playback();
    useWatchStore.setState({ playing: { kind: 'video', id: 'Ab3dEfGh1jK', label: 'x' }, paused: false, volume: 70 });
    await show('listen');
    expect(slider().getAttribute('aria-label')).toBe('Volume of Watch');
    expect(slider().value).toBe('70');
    fireEvent.change(slider(), { target: { value: '65' } });
    await flush(500);
    expect(useWatchStore.getState().volume).toBe(65);
    expect(names()).toEqual([]);
  });
});

describe('the slider while Spotify plays elsewhere', () => {
  it('is disabled with a tip that says where, and sends nothing', async () => {
    reply = playback({}, { name: 'Living room', kind: 'Speaker', thisPc: false, volume: 20 });
    await show('listen');
    expect(slider().disabled).toBe(true);
    fireEvent.mouseEnter(document.querySelector('.u-qvol')!);
    await flush(1000);
    expect(screen.getByText('Spotify plays on Living room. Change the volume there.')).toBeTruthy();
    await act(async () => sound().click());
    await flush(500);
    expect(names()).toEqual([]);
  });

  it('is disabled when the player reports it takes no volume', async () => {
    reply = playback({}, { supportsVolume: false });
    await show('listen');
    expect(slider().disabled).toBe(true);
    expect(useListenSource.getState().source).toBe('spotify');
  });
});

describe('one source at a time', () => {
  it('playing a Spotify item pauses a wall video that plays', async () => {
    useWatchStore.setState({ playing: { kind: 'video', id: 'Ab3dEfGh1jK', label: 'x' }, paused: false });
    mocks.set('wall2_spotify_devices', () => []);
    mocks.set('wall2_spotify_play', () => 'played');
    const item = { id: 'x'.repeat(22), name: 'List', kind: 'playlist' as const, imageUrl: null, thumbUrl: null, subtitle: null, count: null };
    await act(async () => void playWhole(item, false, () => undefined).catch(() => undefined));
    expect(useWatchStore.getState().paused).toBe(true);
  });
});
