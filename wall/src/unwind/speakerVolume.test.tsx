import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { pcSpeaker } from '../home/pcSpeaker';
import { SONOS_REFRESH_MS, type SonosSpeaker, type SonosSummary } from '../home/soundModel';
import { resetNowPlaying } from '../music/store';
import { usePlaceStore } from '../state/places';
import { HoverTipLayer, resetTip } from '../ui/HoverTip';
import { useReportStore } from '../tools/reports';
import { resetListenSource } from './spotify/model';
import { resetSpotifyStatus } from './spotify/status';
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

const spk = (name: string, over: Partial<SonosSpeaker> = {}): SonosSpeaker => ({ name, state: 'playing', volume: 40, input: 'lineIn', group: 'G1', online: true, ...over });
const summary = (speakers: SonosSpeaker[]) => ({ speakers, groups: [], presets: [], music: [], controls: [], scenes: [], sleepTimers: [], nowPlaying: null, currentGroup: null, readAtMs: Date.now(), canSkip: false }) as unknown as SonosSummary;

let speakers: SonosSpeaker[] = [];
let volumeCalls: Record<string, unknown>[] = [];
let sessionCalls: unknown[] = [];

const slider = () => document.querySelector('.u-qvol input') as HTMLInputElement;
const button = () => document.querySelector('.u-snd') as HTMLButtonElement;
const value = () => document.querySelector('.u-qval')!.textContent;

async function show() {
  useWatchStore.getState().setTab('watch');
  const r = render(
    <>
      <UnwindView />
      <HoverTipLayer />
    </>,
  );
  await flush();
  return r;
}
/** Let go of the slider at a level, as the pointer does. */
async function drag(level: number) {
  fireEvent.change(slider(), { target: { value: String(level) } });
  fireEvent.pointerUp(slider());
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-12T18:30:00-08:00'));
  localStorage.clear();
  localStorage.setItem('wall-watch-volume', '100');
  volumeCalls = [];
  sessionCalls = [];
  speakers = [spk('Office Speaker')];
  resetWatch();
  resetPins();
  resetSleep();
  resetListenSource();
  resetSpotifyStatus();
  useReportStore.setState({ sound: undefined });
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  mocks.set('get_now_playing', () => null);
  mocks.set('set_audio_session_volume', (a) => void sessionCalls.push(a));
  mocks.set('wall2_sonos_summary', () => summary(speakers));
  mocks.set('wall2_sonos_volume', (a) => void volumeCalls.push(a as Record<string, unknown>));
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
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
  it('takes the first online, playing line-in speaker in the summary order', () => {
    const s = summary([spk('Den', { input: null }), spk('Loft', { state: 'paused' }), spk('Porch', { online: false }), spk('Studio'), spk('Hall')]);
    expect(pcSpeaker(s)?.name).toBe('Studio');
    expect(pcSpeaker(summary([spk('Den', { input: 'tv' })]))).toBeNull();
    expect(pcSpeaker(null)).toBeNull();
  });
});

describe('the Unwind volume while a speaker plays the PC', () => {
  it('shows the speaker, its level and a tip that names it, with the video level untouched', async () => {
    await show();
    expect(slider().value).toBe('40');
    expect(value()).toBe('40');
    expect(slider().getAttribute('aria-label')).toBe('Volume of Office Speaker');
    expect(slider().closest('.u-qvol')!.hasAttribute('data-speaker')).toBe(true);
    expect(button().hasAttribute('data-speaker')).toBe(true);
    fireEvent.mouseEnter(slider().closest('.u-qvol')!);
    await flush(1000);
    const t = document.querySelector('.sp-tipline')!;
    expect(t.querySelector('b')!.textContent).toBe('Office Speaker volume, 40');
    expect(t.querySelector('span')!.textContent).toBe('It plays the PC. The video stays at 100; PC volume on Home sets that');
    expect(useWatchStore.getState().volume).toBe(100);
  });

  it('commits to that speaker only, with the same call Home makes, and leaves the video and apps alone', async () => {
    await show();
    await drag(30);
    expect(volumeCalls).toEqual([{ target: { kind: 'speaker', id: 'Office Speaker' }, level: 30 }]);
    expect(useWatchStore.getState().volume).toBe(100);
    expect(sessionCalls).toEqual([]);
  });

  it('sends nothing while dragging', async () => {
    await show();
    fireEvent.change(slider(), { target: { value: '25' } });
    fireEvent.change(slider(), { target: { value: '20' } });
    await flush();
    expect(volumeCalls).toEqual([]);
    expect(value()).toBe('20');
  });

  it('asks first above 40, sends only on Yes with confirm, and Cancel puts the slider back', async () => {
    await show();
    await drag(60);
    expect(volumeCalls).toEqual([]);
    const bar = document.querySelector('.u-confirm')!;
    expect(bar.querySelector('.s')!.textContent).toBe('Set Office Speaker to 60? That is louder than 40.');
    await act(async () => (bar.querySelectorAll('button')[1] as HTMLButtonElement).click());
    expect(document.querySelector('.u-confirm')).toBeNull();
    expect(slider().value).toBe('40');
    expect(volumeCalls).toEqual([]);
    await drag(60);
    await act(async () => (document.querySelector('.u-confirm-yes') as HTMLButtonElement).click());
    await flush();
    expect(volumeCalls).toEqual([{ target: { kind: 'speaker', id: 'Office Speaker' }, level: 60, confirm: true }]);
    expect(document.querySelector('.u-confirm')).toBeNull();
  });

  it('mutes the speaker to 0 and brings it back to its level; the video stays unmuted', async () => {
    await show();
    await act(async () => button().click());
    await flush();
    expect(volumeCalls.at(-1)).toEqual({ target: { kind: 'speaker', id: 'Office Speaker' }, level: 0 });
    expect(useWatchStore.getState().muted).toBe(false);
    expect(button().getAttribute('aria-pressed')).toBe('true');
    await act(async () => button().click());
    await flush();
    expect(volumeCalls.at(-1)).toEqual({ target: { kind: 'speaker', id: 'Office Speaker' }, level: 40 });
  });

  it('goes back to the video level when PC audio leaves the speaker, and again to the speaker when it returns', async () => {
    await show();
    expect(value()).toBe('40');
    speakers = [spk('Office Speaker', { input: null })];
    await flush(SONOS_REFRESH_MS);
    expect(value()).toBe('100');
    expect(slider().closest('.u-qvol')!.hasAttribute('data-speaker')).toBe(false);
    fireEvent.change(slider(), { target: { value: '70' } });
    expect(useWatchStore.getState().volume).toBe(70);
    expect(volumeCalls).toEqual([]);
    speakers = [spk('Office Speaker', { volume: 35 })];
    await flush(SONOS_REFRESH_MS);
    expect(value()).toBe('35');
    speakers = [spk('Office Speaker', { online: false, state: 'offline' })];
    await flush(SONOS_REFRESH_MS);
    expect(value()).toBe('70');
  });

  it('picks the first line-in speaker in summary order and names it in the tip', async () => {
    speakers = [spk('Studio', { volume: 22 }), spk('Office Speaker', { volume: 40 })];
    await show();
    expect(value()).toBe('22');
    fireEvent.mouseEnter(slider().closest('.u-qvol')!);
    await flush(1000);
    expect(document.querySelector('.sp-tipline b')!.textContent).toBe('Studio volume, 22');
  });
});
