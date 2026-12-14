import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { NowPlayingInfo } from '../music/model';
import { POLL_MS, resetNowPlaying } from '../music/store';
import { usePlaceStore } from '../state/places';
import { hideTip } from '../ui/HoverTip';
import { resetLastPlayed } from './lastPlayed';
import { PC_SETTLE_MS, repeatFromSession, resetPcChains, sessionModes } from './pcPlayModes';
import { Player } from './Player';
import { resetListenSource } from './spotify/model';
import { readSpotifyStatus, resetSpotifyStatus } from './spotify/status';
import { resetWatch } from './watch/store';
import { resetQueue } from './ytmusic/queue';
import { resetLibrary } from './ytmusic/store';
import { UNNAMED_SOURCE } from './ownSource';

vi.setConfig({ testTimeout: 20_000 });

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
/** The transport's button names in order (repeat read as Repeat). */
const order = (el: Element) => [...el.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') ?? '').replace(/^Repeat: .*/, 'Repeat'));
const transport = () => document.querySelector('.u-player .u-transport') as HTMLElement;
const repeatBtn = () => within(transport()).getByRole('button', { name: /^Repeat: / });
const shuffleBtn = () => within(transport()).getByRole('button', { name: 'Shuffle' });

/** A browser-installed web app (an invented raw id): the player names it "an app on this PC". */
const APP: NowPlayingInfo = {
  title: 'Harbor Radio',
  artist: 'Example Host',
  playback_status: 'playing',
  source_app: 'com-example-radio7f3a2',
  source_app_id: 'com-example-radio7f3a2',
  session_key: 'com-example-radio7f3a2#0',
  position_seconds: 63,
  duration_seconds: 214,
  shuffle_active: false,
  repeat_mode: 'none',
  can_shuffle: true,
  can_repeat: true,
};

describe('sessionModes', () => {
  it('maps Windows repeat words, and anything else to none', () => {
    expect(repeatFromSession('none')).toBe('off');
    expect(repeatFromSession('list')).toBe('all');
    expect(repeatFromSession('track')).toBe('one');
    expect(repeatFromSession('List')).toBeNull();
    expect(repeatFromSession(null)).toBeNull();
    expect(repeatFromSession(undefined)).toBeNull();
  });

  it('keeps only the parts the session reports and lets the wall change', () => {
    expect(sessionModes(APP)).toEqual({ shuffle: false, repeat: 'off' });
    expect(sessionModes({ ...APP, shuffle_active: true, repeat_mode: 'track' })).toEqual({ shuffle: true, repeat: 'one' });
    expect(sessionModes({ ...APP, shuffle_active: null })).toEqual({ shuffle: null, repeat: 'off' });
    expect(sessionModes({ ...APP, can_repeat: false })).toEqual({ shuffle: false, repeat: null });
    expect(sessionModes({ ...APP, shuffle_active: null, repeat_mode: null })).toBeNull();
    expect(sessionModes({ ...APP, can_shuffle: false, can_repeat: false })).toBeNull();
    // An older reply without the switches cannot change either.
    expect(sessionModes({ ...APP, can_shuffle: undefined, can_repeat: undefined })).toBeNull();
    expect(sessionModes(null)).toBeNull();
  });
});

describe('the top player for an app on this PC', () => {
  let state: NowPlayingInfo;
  let sent: Array<Record<string, unknown>>;
  let fail = false;
  /** When false, the app takes a press but keeps reporting its old state. */
  let applies = true;
  /** Per command, in the order they reach the app: how long it takes to answer, and whether it fails. */
  let delays: number[];
  let fails: boolean[];
  /** The commands in the order the app carried them out. */
  let applied: string[];
  /** How long a now playing read takes; it reports the state as it was when the read was sent. */
  let pollDelay = 0;

  /** The app's answer to one command: after its delay, fail or carry it out. */
  function answer(what: string, apply: () => void): unknown {
    const ms = delays.shift() ?? 0;
    const bad = (fails.shift() ?? false) || fail;
    const done = () => {
      if (bad) throw new Error('gone');
      applied.push(what);
      if (applies) apply();
    };
    if (!ms) return done();
    return new Promise((resolve, reject) =>
      setTimeout(() => {
        try {
          resolve(done());
        } catch (e) {
          reject(e);
        }
      }, ms),
    );
  }

  async function show(info: NowPlayingInfo = state) {
    state = info;
    render(<Player />);
    await flush(10);
    await flush(10);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-14T22:30:00-08:00'));
    localStorage.clear();
    resetWatch();
    resetQueue();
    resetLibrary();
    resetListenSource();
    resetSpotifyStatus();
    usePlaceStore.setState({ active: 'unwind', from: 'work' });
    state = { ...APP };
    sent = [];
    fail = false;
    applies = true;
    delays = [];
    fails = [];
    applied = [];
    pollDelay = 0;
    mocks.set('get_now_playing', () => {
      const snap = state;
      return pollDelay ? new Promise((resolve) => setTimeout(() => resolve(snap), pollDelay)) : snap;
    });
    mocks.set('media_toggle_shuffle', (args) => {
      sent.push({ cmd: 'shuffle', ...args });
      return answer(`shuffle ${String(args?.on)}`, () => {
        state = { ...state, shuffle_active: args?.on === true };
      });
    });
    mocks.set('media_set_repeat_mode', (args) => {
      sent.push({ cmd: 'repeat', ...args });
      return answer(`repeat ${String(args?.mode)}`, () => {
        state = { ...state, repeat_mode: args?.mode as NowPlayingInfo['repeat_mode'] };
      });
    });
  });
  afterEach(() => {
    cleanup();
    hideTip(true);
    vi.useRealTimers();
    mocks.clear();
    resetNowPlaying();
    resetLastPlayed();
    resetQueue();
    resetLibrary();
    resetSpotifyStatus();
    resetPcChains();
    localStorage.clear();
  });

  it('shows both around the skip buttons, cycles repeat off, the whole list, this one, and aims every press at the session shown', async () => {
    await show();
    expect(screen.getByText(UNNAMED_SOURCE)).toBeTruthy();
    expect(order(transport())).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('false');
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: off');
    fireEvent.click(repeatBtn());
    // The flip shows at once.
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
    await flush(PC_SETTLE_MS + 100);
    fireEvent.click(repeatBtn());
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: this one');
    expect(repeatBtn().querySelector('.pm-one')).toBeTruthy();
    await flush(PC_SETTLE_MS + 100);
    fireEvent.click(repeatBtn());
    await flush(PC_SETTLE_MS + 100);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: off');
    fireEvent.click(shuffleBtn());
    await flush(PC_SETTLE_MS + 100);
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('true');
    expect(shuffleBtn().classList.contains('on')).toBe(true);
    const target = { sessionKey: 'com-example-radio7f3a2#0', sourceId: 'com-example-radio7f3a2' };
    expect(sent).toEqual([
      { cmd: 'repeat', mode: 'list', ...target },
      { cmd: 'repeat', mode: 'track', ...target },
      { cmd: 'repeat', mode: 'none', ...target },
      { cmd: 'shuffle', on: true, ...target },
    ]);
  });

  it('reads the app\'s own state, and the next read wins', async () => {
    await show({ ...APP, shuffle_active: true, repeat_mode: 'track' });
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('true');
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: this one');
    // Changed in the app itself: the next read shows it.
    state = { ...state, shuffle_active: false, repeat_mode: 'list' };
    await flush(POLL_MS + 100);
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('false');
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
  });

  it('keeps today\'s three buttons for an app that reports neither', async () => {
    await show({ ...APP, shuffle_active: null, repeat_mode: null });
    expect(order(transport())).toEqual(['Previous', 'Pause', 'Next']);
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
  });

  it('keeps three buttons when the app reports a state but will not take a change', async () => {
    await show({ ...APP, can_shuffle: false, can_repeat: false });
    expect(order(transport())).toEqual(['Previous', 'Pause', 'Next']);
  });

  it('shows only the part the app reports', async () => {
    await show({ ...APP, shuffle_active: null });
    expect(order(transport())).toEqual(['Previous', 'Pause', 'Next', 'Repeat']);
    cleanup();
    await show({ ...APP, repeat_mode: null });
    expect(order(transport())).toEqual(['Shuffle', 'Previous', 'Pause', 'Next']);
  });

  it('a failed call flips the button back', async () => {
    await show();
    fail = true;
    fireEvent.click(repeatBtn());
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
    await flush(10);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: off');
    fireEvent.click(shuffleBtn());
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('true');
    await flush(10);
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('false');
  });

  it('a read straight after a press that still says the old state does not flip it back; the read after the settle wins', async () => {
    await show();
    applies = false;
    fireEvent.click(repeatBtn());
    await flush(10);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
    await flush(PC_SETTLE_MS - 100);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
    // Past the settle, the app's own word stands.
    await flush(200);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: off');
  });

  it('two quick presses end on the last one, and the older press\'s answer does nothing', async () => {
    await show();
    // The first press's answer comes late and fails, after the newer presses were made.
    delays = [300];
    fails = [true];
    fireEvent.click(repeatBtn());
    fireEvent.click(repeatBtn());
    fireEvent.click(shuffleBtn());
    fireEvent.click(shuffleBtn());
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: this one');
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('false');
    await flush(310);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: this one');
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('false');
    await flush(PC_SETTLE_MS + 400);
    expect(sent.map((s) => s.mode ?? s.on)).toEqual(['list', 'track', true, false]);
    expect(applied).toEqual(['repeat track', 'shuffle true', 'shuffle false']);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: this one');
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('false');
  });

  it('sends a session its commands one at a time, so a slow first answer cannot land after a quick second one', async () => {
    await show();
    delays = [500, 10];
    fireEvent.click(shuffleBtn());
    fireEvent.click(shuffleBtn());
    await flush(100);
    // The second waits for the first.
    expect(sent.map((s) => s.on)).toEqual([true]);
    await flush(600);
    expect(sent.map((s) => s.on)).toEqual([true, false]);
    expect(applied).toEqual(['shuffle true', 'shuffle false']);
    expect(state.shuffle_active).toBe(false);
    await flush(PC_SETTLE_MS + 100);
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('false');
  });

  it('a read sent before the press that arrives after the settle does not undo it; a read sent after does', async () => {
    await show();
    // The app takes the press but keeps reporting its old state, and reads take 1.8 s to come back.
    applies = false;
    pollDelay = 1800;
    await flush(POLL_MS);
    // A read is on its way with the state from before the press.
    fireEvent.click(repeatBtn());
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
    // It arrives 1.8 s after it was sent, past the settle.
    await flush(1830);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
    // The read sent after the settle carries the app's own word.
    await flush(1830);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: off');
  });

  it('a failed second press puts back the first press, still on its way, not the old state', async () => {
    await show();
    delays = [500];
    fails = [false, true];
    fireEvent.click(repeatBtn());
    fireEvent.click(repeatBtn());
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: this one');
    await flush(520);
    expect(applied).toEqual(['repeat list']);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
    await flush(PC_SETTLE_MS + 100);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
  });

  it('a press holds only for its own session: another session shows its own state, and the press shows again on the way back', async () => {
    await show();
    // The command takes long, so the press still holds when the shown session changes.
    delays = [5_000];
    fireEvent.click(repeatBtn());
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
    const first = state;
    state = { ...APP, title: 'Morning Show', source_app: 'com-example-other1b2c', source_app_id: 'com-example-other1b2c', session_key: 'com-example-other1b2c#0', repeat_mode: 'track' };
    await flush(POLL_MS);
    expect(screen.getByText('Morning Show')).toBeTruthy();
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: this one');
    state = first;
    await flush(POLL_MS);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: the whole list');
  });

  it('shows no buttons while Spotify is still asked whether it plays this unnamed session', async () => {
    mocks.set('wall2_spotify_status', () => ({ setup: true, signedIn: true, reason: null }));
    mocks.set(
      'wall2_spotify_playback',
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                playing: true,
                device: null,
                track: { id: 't9', name: 'Another Song', artists: 'Someone Else', album: '', durationMs: 200000, imageUrl: null, thumbUrl: null, playable: true },
                progressMs: 0,
                shuffle: false,
                repeatState: 'off',
              }),
            1000,
          ),
        ),
    );
    await act(async () => {
      await readSpotifyStatus();
    });
    await show();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeTruthy();
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
    // Spotify plays another song: the session is an app on this PC after all.
    await flush(1000);
    expect(order(transport())).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
  });

  it('after a pause, a resumed unnamed session shows no buttons until Spotify answers again', async () => {
    mocks.set('wall2_spotify_status', () => ({ setup: true, signedIn: true, reason: null }));
    let asked = 0;
    mocks.set('wall2_spotify_playback', () => {
      asked += 1;
      return new Promise((resolve) =>
        setTimeout(
          () =>
            resolve({
              playing: true,
              device: null,
              track: { id: 't9', name: 'Another Song', artists: 'Someone Else', album: '', durationMs: 200000, imageUrl: null, thumbUrl: null, playable: true },
              progressMs: 0,
              shuffle: false,
              repeatState: 'off',
            }),
          1000,
        ),
      );
    });
    await act(async () => {
      await readSpotifyStatus();
    });
    await show();
    await flush(1000);
    expect(order(transport())).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
    state = { ...state, playback_status: 'paused' };
    await flush(POLL_MS);
    expect(order(transport())).toEqual(['Shuffle', 'Previous', 'Play', 'Next', 'Repeat']);
    // Playing again: Spotify is asked afresh, and the earlier answer does not stand for it.
    state = { ...state, playback_status: 'playing' };
    await flush(1100);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(asked).toBe(2);
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
    await flush(1000);
    expect(order(transport())).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
  });

  it('shows neither while the app is stopped', async () => {
    await show({ ...APP, playback_status: 'stopped' });
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
  });

  it('shows neither for the wall\'s own web view', async () => {
    await show({ ...APP, source_app: 'msedgewebview2', source_app_id: 'msedgewebview2.exe', session_key: 'msedgewebview2.exe#0' });
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
  });

  it('leaves Spotify to its own buttons: none from the session when the account is signed out', async () => {
    mocks.set('wall2_spotify_status', () => ({ setup: true, signedIn: false, reason: null }));
    await act(async () => {
      await readSpotifyStatus();
    });
    await show({ ...APP, source_app: 'Spotify', source_app_id: 'Spotify.exe', session_key: 'Spotify.exe#0' });
    expect(screen.getByRole('button', { name: 'Previous' })).toBeTruthy();
    expect(document.querySelector('.u-player .pm-btn')).toBeNull();
  });

  it('shows the buttons for a known player that reports them too', async () => {
    await show({ ...APP, source_app: 'Media Player', source_app_id: 'Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic', session_key: 'Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic#0' });
    expect(order(transport())).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
  });
});
