import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { pcSpeaker } from '../home/pcSpeaker';
import { NEEDS_CONFIRM, SONOS_REFRESH_MS, type SonosSpeaker, type SonosSummary } from '../home/soundModel';
import { SPEAKER_HOLD_MS } from './useSpeakerVolume';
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

/** Sends that wait: each one answers when the test says so. */
interface Held {
  args: Record<string, unknown>;
  ok: () => void;
  fail: (text: string) => void;
}
let held: Held[] = [];
function deferVolume() {
  held = [];
  mocks.set(
    'wall2_sonos_volume',
    (a) =>
      new Promise<void>((resolve, reject) => {
        held.push({ args: a as Record<string, unknown>, ok: () => resolve(), fail: (t) => reject(new Error(t)) });
      }),
  );
}
const settled = async (fn: () => void) => {
  await act(async () => fn());
  await flush();
};
const SP = { kind: 'speaker', id: 'Office Speaker' };

describe('writes that overlap and answer late', () => {
  it('an earlier send that fails after a newer one succeeded leaves the slider on the newer level', async () => {
    deferVolume();
    await show();
    await drag(30);
    await drag(20);
    expect(held.map((h) => h.args)).toEqual([
      { target: SP, level: 30 },
      { target: SP, level: 20 },
    ]);
    await settled(() => held[1].ok());
    await settled(() => held[0].fail('timed-out'));
    expect(value()).toBe('20');
    expect(slider().value).toBe('20');
  });

  it('a late success of the earlier send changes nothing either', async () => {
    deferVolume();
    await show();
    await drag(30);
    await drag(20);
    await settled(() => held[0].ok());
    expect(value()).toBe('20');
    await settled(() => held[1].fail('timed-out'));
    // The newest send failed: back to the last level known to be at the speaker.
    expect(value()).toBe('40');
  });

  it('a send error puts the slider back on the level it was at', async () => {
    deferVolume();
    await show();
    await drag(25);
    await settled(() => held[0].fail('timed-out'));
    expect(value()).toBe('40');
    expect(slider().value).toBe('40');
  });

  it('when the service answers needs-confirm, asks, and Yes sends again with confirm', async () => {
    mocks.set('wall2_sonos_volume', async (a) => {
      const args = a as Record<string, unknown>;
      volumeCalls.push(args);
      if (!args.confirm) throw new Error(NEEDS_CONFIRM);
    });
    await show();
    await drag(30);
    expect(volumeCalls).toEqual([{ target: SP, level: 30 }]);
    expect(document.querySelector('.u-confirm')).not.toBeNull();
    expect(value()).toBe('30');
    await settled(() => (document.querySelector('.u-confirm-yes') as HTMLButtonElement).click());
    expect(volumeCalls.at(-1)).toEqual({ target: SP, level: 30, confirm: true });
    expect(document.querySelector('.u-confirm')).toBeNull();
  });
});

describe('the gesture', () => {
  it('arrow keys send once they settle, and blur sends at once', async () => {
    deferVolume();
    await show();
    slider().focus();
    fireEvent.keyDown(slider(), { key: 'ArrowLeft' });
    fireEvent.keyDown(slider(), { key: 'ArrowLeft' });
    await flush(300);
    expect(held).toHaveLength(0);
    await flush(200);
    expect(held.map((h) => h.args)).toEqual([{ target: SP, level: 30 }]);
    await settled(() => held[0].ok());
    fireEvent.keyDown(slider(), { key: 'ArrowLeft' });
    fireEvent.blur(slider());
    await flush();
    expect(held.map((h) => h.args.level)).toEqual([30, 25]);
  });

  it('press and hold: a read that arrives while the pointer is moving does not move the slider', async () => {
    await show();
    fireEvent.pointerDown(slider());
    for (let i = 0; i < 7; i += 1) {
      fireEvent.change(slider(), { target: { value: i % 2 ? '16' : '15' } });
      await flush(4000);
    }
    fireEvent.change(slider(), { target: { value: '16' } });
    await flush(2500);
    expect(value()).toBe('16');
    fireEvent.pointerUp(slider());
    await flush();
    expect(volumeCalls).toEqual([{ target: SP, level: 16 }]);
  });

  it('pointer cancel and lost capture send the level once; with nothing changed they send nothing', async () => {
    await show();
    fireEvent.pointerDown(slider());
    fireEvent.pointerCancel(slider());
    await flush();
    expect(volumeCalls).toEqual([]);
    fireEvent.pointerDown(slider());
    fireEvent.change(slider(), { target: { value: '10' } });
    fireEvent.pointerCancel(slider());
    fireEvent.lostPointerCapture(slider());
    await flush();
    expect(volumeCalls).toEqual([{ target: SP, level: 10 }]);
  });

  it('never holds the slider for good: a lost pointer release lets the next read through', async () => {
    await show();
    fireEvent.pointerDown(slider());
    fireEvent.change(slider(), { target: { value: '15' } });
    speakers = [spk('Office Speaker', { volume: 33 })];
    await flush(SONOS_REFRESH_MS);
    expect(value()).toBe('33');
  });

  it('keeps the slider on the level sent while stale reads arrive, and takes a read once it shows that level', async () => {
    await show();
    await drag(30);
    // The read right after the send still says 40: ignored.
    await flush(1000);
    expect(volumeCalls).toHaveLength(1);
    expect(value()).toBe('30');
    speakers = [spk('Office Speaker', { volume: 30 })];
    await flush(SPEAKER_HOLD_MS);
    expect(value()).toBe('30');
    speakers = [spk('Office Speaker', { volume: 12 })];
    await flush(SONOS_REFRESH_MS);
    expect(value()).toBe('12');
  });
});

describe('mode changes', () => {
  it('a mode change during a drag ends the gesture: nothing goes to the video or to another speaker', async () => {
    await show();
    fireEvent.pointerDown(slider());
    fireEvent.change(slider(), { target: { value: '15' } });
    speakers = [spk('Office Speaker', { input: null })];
    await flush(SONOS_REFRESH_MS);
    expect(slider().closest('.u-qvol')!.hasAttribute('data-speaker')).toBe(false);
    fireEvent.change(slider(), { target: { value: '5' } });
    fireEvent.pointerUp(slider());
    await flush();
    expect(useWatchStore.getState().volume).toBe(100);
    expect(volumeCalls).toEqual([]);
    expect(sessionCalls).toEqual([]);
  });

  it('a different speaker taking over mid-drag does not receive the level', async () => {
    await show();
    fireEvent.pointerDown(slider());
    fireEvent.change(slider(), { target: { value: '15' } });
    speakers = [spk('Studio', { volume: 22 })];
    await flush(SONOS_REFRESH_MS);
    fireEvent.pointerUp(slider());
    await flush();
    expect(volumeCalls).toEqual([]);
    expect(value()).toBe('22');
  });

  it('the ask closes when the speaker leaves, and nothing is sent', async () => {
    await show();
    await drag(60);
    expect(document.querySelector('.u-confirm')).not.toBeNull();
    speakers = [spk('Office Speaker', { input: null })];
    await flush(SONOS_REFRESH_MS);
    expect(document.querySelector('.u-confirm')).toBeNull();
    expect(volumeCalls).toEqual([]);
  });
});

describe('mute and the ask', () => {
  it('unmutes to 20 when no level is known', async () => {
    speakers = [spk('Office Speaker', { volume: 0 })];
    await show();
    await act(async () => button().click());
    await flush();
    expect(volumeCalls).toEqual([{ target: SP, level: 20 }]);
  });

  it('a loud level restored by unmute asks first', async () => {
    deferVolume();
    speakers = [spk('Office Speaker', { volume: 60 })];
    await show();
    await act(async () => button().click());
    await flush();
    await settled(() => held[0].ok());
    expect(held[0].args).toEqual({ target: SP, level: 0 });
    await act(async () => button().click());
    await flush();
    expect(held).toHaveLength(1);
    expect(document.querySelector('.u-confirm .s')!.textContent).toBe('Set Office Speaker to 60? That is louder than 40.');
    await settled(() => (document.querySelector('.u-confirm-yes') as HTMLButtonElement).click());
    expect(held[1].args).toEqual({ target: SP, level: 60, confirm: true });
  });
});

describe('the ask bar', () => {
  it('takes focus on Yes, names its message, and gives focus back to the slider when it closes', async () => {
    await show();
    await drag(60);
    const bar = document.querySelector('.u-confirm') as HTMLElement;
    const yes = bar.querySelector('.u-confirm-yes') as HTMLButtonElement;
    expect(document.activeElement).toBe(yes);
    expect(document.getElementById(bar.getAttribute('aria-describedby')!)!.textContent).toContain('Set Office Speaker to 60');
    await settled(() => (bar.querySelectorAll('button')[1] as HTMLButtonElement).click());
    expect(document.querySelector('.u-confirm')).toBeNull();
    expect(document.activeElement).toBe(slider());
  });
});
