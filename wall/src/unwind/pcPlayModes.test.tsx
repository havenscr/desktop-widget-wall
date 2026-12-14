import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { NowPlayingInfo } from '../music/model';
import { POLL_MS, resetNowPlaying } from '../music/store';
import { usePlaceStore } from '../state/places';
import { hideTip } from '../ui/HoverTip';
import { resetLastPlayed } from './lastPlayed';
import { PC_SETTLE_MS, repeatFromSession, sessionModes } from './pcPlayModes';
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
    mocks.set('get_now_playing', () => state);
    mocks.set('media_toggle_shuffle', (args) => {
      if (fail) throw new Error('gone');
      sent.push({ cmd: 'shuffle', ...args });
      if (applies) state = { ...state, shuffle_active: args?.on === true };
      return args?.on === true;
    });
    mocks.set('media_set_repeat_mode', (args) => {
      if (fail) throw new Error('gone');
      sent.push({ cmd: 'repeat', ...args });
      if (applies) state = { ...state, repeat_mode: args?.mode as NowPlayingInfo['repeat_mode'] };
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

  it('two quick presses end on the last one', async () => {
    await show();
    fireEvent.click(repeatBtn());
    fireEvent.click(repeatBtn());
    fireEvent.click(shuffleBtn());
    fireEvent.click(shuffleBtn());
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: this one');
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('false');
    await flush(PC_SETTLE_MS + 100);
    expect(sent.map((s) => s.mode ?? s.on)).toEqual(['list', 'track', true, false]);
    expect(repeatBtn().getAttribute('aria-label')).toBe('Repeat: this one');
    expect(shuffleBtn().getAttribute('aria-pressed')).toBe('false');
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
