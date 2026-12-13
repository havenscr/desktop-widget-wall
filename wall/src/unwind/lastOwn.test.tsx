import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { playerName } from '../music/players';
import { resetNowPlaying } from '../music/store';
import { usePacificTime } from '../ribbon/testZone';
import { Unwind } from '../screens/Unwind';
import { usePlaceStore } from '../state/places';
import { canPlayLastOwn, LAST_OWN_KEY, loadLastOwn, playLastOwn, readLastOwn, saveLastOwnAt } from './lastOwn';
import { resetLastPlayed, useLastPlayed } from './lastPlayed';
import { isWallPlayer, shownSource } from './ownSource';
import { resetSpotifyStatus, useSpotifyStatus } from './spotify/status';
import { useSpotifySeen } from './spotifySource';
import { saveSaved } from './watch/saved';
import { resetWatch, useWatchStore } from './watch/store';

usePacificTime();

const ITEM = { kind: 'video' as const, id: 'abcdefghijk', label: 'Night drive mix' };
const own = (from: 'watch' | 'music' | 'own' = 'watch') => ({ ...ITEM, from });

const { play: realPlay, playMusic: realPlayMusic, playPinned: realPlayPinned } = useWatchStore.getState();

beforeEach(() => {
  useWatchStore.setState({ play: realPlay, playMusic: realPlayMusic, playPinned: realPlayPinned });
  vi.useFakeTimers();
  localStorage.clear();
  resetWatch();
  resetLastPlayed();
  useSpotifySeen.setState({ seen: null });
  resetSpotifyStatus();
  usePlaceStore.setState({ active: 'unwind', from: 'work', zenDream: false });
  mocks.set('get_now_playing', () => ({ playback_status: 'unknown' }));
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  resetLastPlayed();
});
const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};
const record = (source: string) => ({ title: 'Night drive mix', artist: 'Some Channel', source });

it('names the web view in no case or form', () => {
  for (const n of ['msedgewebview2', 'MSEDGEWEBVIEW2', 'MsEdgeWebView2.exe']) {
    expect(isWallPlayer(n)).toBe(true);
    expect(shownSource(n).toLowerCase()).not.toContain('webview');
  }
  expect(shownSource('Spotify')).toBe('Spotify');
  expect(isWallPlayer('msedge')).toBe(false);
});

it('own video known: says "on the wall" and Play starts that item through the Watch play path', async () => {
  useWatchStore.setState({ saved: [ITEM] });
  resetLastPlayed(record('msedgewebview2'), own('watch'));
  const play = vi.spyOn(useWatchStore.getState(), 'play').mockImplementation(() => {});
  useWatchStore.setState({ play });
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on the wall')).toBeTruthy();
  expect(document.body.textContent?.toLowerCase()).not.toContain('msedgewebview2');
  expect((screen.getByLabelText('Play') as HTMLButtonElement).disabled).toBe(false);
  await act(async () => screen.getByLabelText('Play').click());
  expect(play).toHaveBeenCalledWith({ kind: 'video', id: 'abcdefghijk' });
  await act(async () => screen.getByRole('button', { name: 'Play again' }).click());
  expect(play).toHaveBeenCalledTimes(2);
  expect((screen.getByLabelText('Previous') as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByLabelText('Next') as HTMLButtonElement).disabled).toBe(true);
});

it('own song with no cover of its own shows its video picture; the note stays only with no saved item', async () => {
  resetLastPlayed(record('msedgewebview2'), own('music'));
  render(<Unwind />);
  await flush();
  expect(document.querySelector('.u-art img')?.getAttribute('src')).toBe('https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg');
  cleanup();
  resetLastPlayed(record('msedgewebview2'), null);
  render(<Unwind />);
  await flush();
  expect(document.querySelector('.u-art img')).toBeNull();
});

it('a record of another title keeps the note: the own item that failed does not lend its picture', async () => {
  // The record names one song; the own item is another that the player refused (bad), so the card shows the record's title.
  resetLastPlayed(record('msedgewebview2'), { ...own('music'), id: 'zzzzzzzzzzz', label: 'Other song', bad: true });
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Night drive mix')).toBeTruthy();
  expect(document.querySelector('.u-art img')).toBeNull();
});

it('a song picture that fails shows the note, and a new picture address is tried again', async () => {
  resetLastPlayed(record('msedgewebview2'), own('music'));
  render(<Unwind />);
  await flush();
  const first = document.querySelector('.u-art img');
  expect(first?.getAttribute('src')).toBe('https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg');
  await act(async () => {
    fireEvent.error(first!);
  });
  expect(document.querySelector('.u-art img')).toBeNull();
  expect(document.querySelector('.u-art svg')).not.toBeNull();
  await act(async () => {
    resetLastPlayed(record('msedgewebview2'), { ...own('music'), id: 'bbbbbbbbbbb' });
  });
  await flush();
  expect(document.querySelector('.u-art img')?.getAttribute('src')).toBe('https://i.ytimg.com/vi/bbbbbbbbbbb/mqdefault.jpg');
});

it('a library pick is started again with the music play path', async () => {
  resetLastPlayed(record('MSEDGEWEBVIEW2'), own('music'));
  const playMusic = vi.fn(() => true);
  useWatchStore.setState({ playMusic });
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on the wall')).toBeTruthy();
  await act(async () => screen.getByLabelText('Play').click());
  expect(playMusic).toHaveBeenCalledWith('abcdefghijk', 'Night drive mix');
});

it('own video unknown: same eyebrow, no dead Play, and the line says to pick it in Watch', async () => {
  resetLastPlayed(record('MsEdgeWebView2.exe'), null);
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on the wall')).toBeTruthy();
  expect(screen.getByText('Pick it in Watch to play again')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
  expect((screen.getByLabelText('Play') as HTMLButtonElement).disabled).toBe(true);
  expect(document.body.textContent?.toLowerCase()).not.toContain('webview');
});

it('a Watch video that is not saved (a search result) is still playable; an unsaved Twitch channel is not', async () => {
  resetLastPlayed(record('msedgewebview2'), own('watch'));
  render(<Unwind />);
  await flush();
  expect(screen.getByRole('button', { name: 'Play again' })).toBeTruthy();
  expect(screen.queryByText('Pick it in Watch to play again')).toBeNull();
  cleanup();
  resetLastPlayed(record('msedgewebview2'), { kind: 'twitch', id: 'pixel_harbor', label: 'Pixel Harbor', from: 'watch' });
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Pick it in Watch to play again')).toBeTruthy();
});

it('canPlayLastOwn: unsaved video, live and playlist pass with a valid id; a bad id and an unsaved Twitch do not', () => {
  expect(canPlayLastOwn({ ...own('watch'), kind: 'live' }, [])).toBe(true);
  expect(canPlayLastOwn({ kind: 'playlist', id: 'PLnightDrive0001', label: 'Night Drive', from: 'watch' }, [])).toBe(true);
  expect(canPlayLastOwn({ ...own('watch'), id: 'x' }, [])).toBe(false);
  const tw = { kind: 'twitch' as const, id: 'pixel_harbor', label: 'Pixel Harbor', from: 'watch' as const };
  expect(canPlayLastOwn(tw, [])).toBe(false);
  expect(canPlayLastOwn(tw, [{ kind: 'twitch', id: 'pixel_harbor' }])).toBe(true);
});

it('the position round-trips through storage and bad values are dropped', () => {
  const ok = readLastOwn(JSON.stringify({ ...own('watch'), at: 754.9 }));
  expect(ok?.at).toBe(754);
  expect(readLastOwn(JSON.stringify({ ...own('watch'), at: -3 }))?.at).toBeUndefined();
  expect(readLastOwn(JSON.stringify({ ...own('watch'), at: 'soon' }))?.at).toBeUndefined();
  expect(readLastOwn(JSON.stringify({ ...own('watch'), at: 999999 }))?.at).toBeUndefined();
  saveLastOwnAt({ ...own('watch') }, 120);
  expect(loadLastOwn()?.at).toBe(120);
  saveLastOwnAt({ ...own('watch'), at: 120 }, 0);
  expect(loadLastOwn()?.at).toBeUndefined();
});

it('Resume on an unsaved item plays it pinned from its position; a saved item goes through play', () => {
  const playPinned = vi.fn(() => true);
  const play = vi.fn();
  useWatchStore.setState({ playPinned, play });
  expect(playLastOwn({ ...own('watch'), at: 754 }, { resume: true })).toBe(true);
  expect(playPinned).toHaveBeenCalledWith({ kind: 'video', id: 'abcdefghijk' }, 'Night drive mix', 754);
  saveSaved([{ kind: 'video', id: 'abcdefghijk', label: 'Night drive mix' }]);
  useWatchStore.getState().load();
  playLastOwn({ ...own('watch'), at: 754 }, { resume: true });
  expect(play).toHaveBeenCalledWith({ kind: 'video', id: 'abcdefghijk' }, 754);
  playPinned.mockClear();
  playLastOwn({ ...own('watch'), at: 754 });
  expect(play).toHaveBeenLastCalledWith({ kind: 'video', id: 'abcdefghijk' });
});

it('the card says Resume once a position is past 5 seconds', async () => {
  resetLastPlayed(record('msedgewebview2'), { ...own('watch'), at: 754 });
  render(<Unwind />);
  await flush();
  expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
  expect(screen.queryByText('Pick it in Watch to play again')).toBeNull();
});

const KEY = { kind: 'video' as const, id: 'abcdefghijk' };
const watchSt = () => useWatchStore.getState();
const play = (at?: number) => watchSt().playPinned(KEY, 'Night drive mix', at);
const rep = (r: Parameters<ReturnType<typeof watchSt>['setReport']>[0]) => watchSt().setReport(r);
const atNow = () => useLastPlayed.getState().own?.at;

it('position: written on pause once the picture played', () => {
  play();
  expect(atNow()).toBeUndefined();
  rep({ started: true, time: 300, duration: 1800 });
  watchSt().setPaused(true);
  expect(atNow()).toBe(300);
  expect(loadLastOwn()?.at).toBe(300);
});

it('position: 0 near the end, and on stop', () => {
  play();
  rep({ started: true, time: 300, duration: 1800 });
  watchSt().setPaused(true);
  watchSt().setPaused(false);
  rep({ time: 1795 });
  watchSt().stop();
  expect(atNow()).toBeUndefined();
});

it('position: a resume starts at its time and stop saves the later one', () => {
  play(600);
  expect(atNow()).toBe(600);
  expect(watchSt().startAt).toBe(600);
  rep({ started: true, time: 650, duration: 1800 });
  watchSt().stop();
  expect(atNow()).toBe(650);
  expect(watchSt().startAt).toBeNull();
});

it('position: a player error drops it and marks the item refused, in storage too', () => {
  play(650);
  rep({ error: 100 });
  expect(atNow()).toBeUndefined();
  expect(useLastPlayed.getState().bad).toBe('video:abcdefghijk');
  expect(loadLastOwn()?.bad).toBe(true);
  expect(canPlayLastOwn(loadLastOwn(), [])).toBe(false);
  watchSt().stop();
  expect(atNow()).toBeUndefined();
});

it('position: no write before 15 seconds, one write after', () => {
  vi.setSystemTime(1_000_000);
  play();
  rep({ started: true, time: 1, duration: 1800 });
  vi.setSystemTime(1_000_000 + 14_000);
  rep({ time: 14 });
  expect(atNow()).toBeUndefined();
  vi.setSystemTime(1_000_000 + 15_000);
  rep({ time: 15 });
  expect(atNow()).toBe(15);
  vi.setSystemTime(1_000_000 + 16_000);
  rep({ time: 16 });
  expect(atNow()).toBe(15);
});

it('position: pagehide and beforeunload write the position', () => {
  play();
  rep({ started: true, time: 120, duration: 1800 });
  window.dispatchEvent(new Event('pagehide'));
  expect(atNow()).toBe(120);
  rep({ time: 200 });
  window.dispatchEvent(new Event('beforeunload'));
  expect(atNow()).toBe(200);
  expect(loadLastOwn()?.at).toBe(200);
});

it('position: a label or metadata change mid-play keeps it', () => {
  play(754);
  rep({ started: true, time: 760, duration: 1800 });
  watchSt().setPaused(true);
  expect(atNow()).toBe(760);
  useWatchStore.setState({ playing: { ...KEY, label: 'Night drive mix (renamed)' } });
  expect(useLastPlayed.getState().own?.label).toBe('Night drive mix (renamed)');
  expect(atNow()).toBe(760);
  expect(watchSt().startAt).toBe(754);
});

it('position: an early 0 before the picture plays never overwrites the resume point', () => {
  play(754);
  rep({ time: 0, duration: 1800 });
  watchSt().setPaused(true);
  expect(atNow()).toBe(754);
  watchSt().setPaused(false);
  rep({ time: 1 });
  watchSt().stop();
  expect(atNow()).toBe(754);
  expect(loadLastOwn()?.at).toBe(754);
});

it('position: the time reaching the asked start counts as played', () => {
  play(754);
  rep({ time: 753, duration: 1800 });
  watchSt().stop();
  expect(atNow()).toBe(753);
});

it('position: video A never writes its time against video B', () => {
  play();
  rep({ started: true, time: 900, duration: 1800 });
  watchSt().playPinned({ kind: 'video', id: 'bbbbbbbbbbb' }, 'Other video');
  expect(useLastPlayed.getState().own?.id).toBe('bbbbbbbbbbb');
  expect(atNow()).toBeUndefined();
  watchSt().setPaused(true);
  expect(atNow()).toBeUndefined();
  watchSt().stop();
  expect(atNow()).toBeUndefined();
  expect(loadLastOwn()?.id).toBe('bbbbbbbbbbb');
  expect(loadLastOwn()?.at).toBeUndefined();
});

it('position: live and Twitch never get a start time', () => {
  const pp = vi.fn(() => true);
  useWatchStore.setState({ playPinned: pp });
  expect(playLastOwn({ kind: 'live', id: 'abcdefghijk', label: 'Live', from: 'watch', at: 500 }, { resume: true })).toBe(true);
  expect(pp).toHaveBeenLastCalledWith({ kind: 'live', id: 'abcdefghijk' }, 'Live');
  useWatchStore.setState({ playPinned: realPlayPinned, saved: [{ kind: 'twitch', id: 'pixel_harbor', label: 'Harbor' }] });
  watchSt().play({ kind: 'twitch', id: 'pixel_harbor' }, 500);
  expect(watchSt().startAt).toBeNull();
  expect(useLastPlayed.getState().own?.at).toBeUndefined();
});

it('an error, then a restart: the item is not offered; replaying it clears the refusal', () => {
  play(300);
  rep({ error: 100 });
  resetLastPlayed(null, loadLastOwn());
  expect(canPlayLastOwn(useLastPlayed.getState().own, [])).toBe(false);
  // Started again without a stop (the error screen's own replay): the picture plays and the refusal is gone.
  play(300);
  rep({ started: true, time: 301, duration: 1800 });
  expect(useLastPlayed.getState().bad).toBeNull();
  expect(loadLastOwn()?.bad).toBeUndefined();
  expect(canPlayLastOwn(loadLastOwn(), [])).toBe(true);
});

it('an error, a stop, then a fresh start of the same item clears the refusal', () => {
  play();
  rep({ error: 100 });
  watchSt().stop();
  expect(canPlayLastOwn(loadLastOwn(), [])).toBe(false);
  play();
  expect(useLastPlayed.getState().bad).toBeNull();
  expect(canPlayLastOwn(loadLastOwn(), [])).toBe(true);
});

it('an outside app is unchanged', async () => {
  resetLastPlayed({ title: 'Tokyo Burnout', artist: 'Tokyo Rose', source: 'Spotify' }, own('watch'));
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on Spotify')).toBeTruthy();
  expect(screen.getByText('Open Spotify to play again')).toBeTruthy();
});

it('a restart: the record is read back from storage and Play works', async () => {
  saveSaved([ITEM]);
  useWatchStore.setState({ saved: [ITEM] });
  useWatchStore.getState().play({ kind: 'video', id: ITEM.id });
  expect(JSON.parse(localStorage.getItem(LAST_OWN_KEY) ?? 'null')).toEqual({ ...ITEM, from: 'watch' });
  // The app restarts: memory is gone, storage stays.
  useWatchStore.getState().stop();
  resetWatch();
  useLastPlayed.setState({ own: loadLastOwn(), last: record('msedgewebview2') });
  expect(useLastPlayed.getState().own).toEqual({ ...ITEM, from: 'watch' });
  render(<Unwind />);
  await flush();
  await act(async () => screen.getByLabelText('Play').click());
  expect(useWatchStore.getState().playing?.id).toBe(ITEM.id);
  expect(useWatchStore.getState().tab).toBe('watch');
});

it('keeps only kind, id, label and path, and refuses bad stored records', () => {
  expect(readLastOwn(JSON.stringify({ ...ITEM, from: 'music', extra: 'x' }))).toEqual({ ...ITEM, from: 'music' });
  expect(readLastOwn('{"kind":"video","id":"short","label":"x","from":"watch"}')).toBeNull();
  expect(readLastOwn('{"kind":"own","id":"abcdefghijkl","label":"x","from":"watch"}')).toBeNull();
  expect(readLastOwn(JSON.stringify({ ...ITEM, from: 'elsewhere' }))).toBeNull();
  expect(readLastOwn('not json')).toBeNull();
  expect(readLastOwn(null)).toBeNull();
});

const RAW = 'com-example-radio7f3a2';
const noRaw = () => {
  const words = [document.body.textContent ?? '', ...[...document.querySelectorAll('[aria-label], [title]')].map((e) => `${e.getAttribute('aria-label')} ${e.getAttribute('title')}`)].join(' ');
  expect(words.toLowerCase()).not.toContain('com-example');
};

it('a raw app id never shows as the eyebrow while it plays', async () => {
  mocks.set('get_now_playing', () => ({ title: 'Harbor Radio', artist: 'Example Host', source_app: RAW.toUpperCase(), source_app_id: RAW.toUpperCase(), playback_status: 'playing' }));
  render(<Unwind />);
  await flush();
  expect(screen.getByText('an app on this PC')).toBeTruthy();
  noRaw();
});

it('a raw app id never shows in the at-rest eyebrow or line', async () => {
  resetLastPlayed({ title: 'Harbor Radio', artist: 'Example Host', source: RAW }, null);
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on an app on this PC')).toBeTruthy();
  expect(screen.getByText('Open an app on this PC to play again')).toBeTruthy();
  noRaw();
});

it('a stopped session under a raw id shows the neutral words too', async () => {
  mocks.set('get_now_playing', () => ({ title: 'Harbor Radio', artist: 'Example Host', source_app_id: RAW, playback_status: 'stopped' }));
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on an app on this PC')).toBeTruthy();
  noRaw();
});

const SPOTIFY_TRACK = { id: 'abc', name: 'Harbor Radio', artists: 'Example Host', album: '', durationMs: 1000, imageUrl: null, thumbUrl: null, playable: true };

const READY = { setup: true, signedIn: true, reason: null };
const spotifyIs = (over: Record<string, unknown> | null) =>
  mocks.set('wall2_spotify_playback', () => (over === null ? null : { playing: true, device: null, track: SPOTIFY_TRACK, progressMs: 0, shuffle: false, ...over }));
const webApp = (over: Record<string, unknown> = {}) =>
  mocks.set('get_now_playing', () => ({ title: 'Harbor Radio', artist: 'Example Host', source_app_id: RAW, playback_status: 'playing', ...over }));
const signedIn = () => {
  mocks.set('wall2_spotify_status', () => READY);
  useSpotifyStatus.setState({ status: READY, failed: false });
};

it('a web app id shows Spotify while Spotify itself says it plays that song', async () => {
  signedIn();
  webApp();
  spotifyIs({});
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Spotify', { selector: '.u-k' })).toBeTruthy();
  noRaw();
});

it('a saved Spotify record never labels a playing song that Spotify does not confirm now', async () => {
  signedIn();
  useSpotifySeen.setState({ seen: { source: playerName(RAW) ?? '', title: 'Harbor Radio', artist: 'Example Host' } });
  webApp();
  spotifyIs(null);
  render(<Unwind />);
  await flush();
  expect(screen.queryByText('Spotify', { selector: '.u-k' })).toBeNull();
});

it('the at-rest eyebrow says Spotify for a song Spotify confirmed for that source, and stays neutral when it cannot', async () => {
  useSpotifySeen.setState({ seen: { source: playerName(RAW) ?? '', title: 'Harbor Radio', artist: 'Example Host' } });
  resetLastPlayed({ title: 'Harbor Radio', artist: 'Example Host', source: playerName(RAW) ?? '' }, null);
  const shown = render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on Spotify')).toBeTruthy();
  shown.unmount();
  useSpotifySeen.setState({ seen: null });
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on an app on this PC')).toBeTruthy();
});

it('the at-rest eyebrow stays neutral when the saved record has no artist or another source', async () => {
  const seen = { source: playerName(RAW) ?? '', title: 'Harbor Radio', artist: 'Example Host' };
  useSpotifySeen.setState({ seen });
  resetLastPlayed({ title: 'Harbor Radio', artist: '', source: playerName(RAW) ?? '' }, null);
  const shown = render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on an app on this PC')).toBeTruthy();
  shown.unmount();
  resetLastPlayed({ title: 'Harbor Radio', artist: 'Example Host', source: 'Other App' }, null);
  render(<Unwind />);
  await flush();
  expect(screen.queryByText('Last played on Spotify')).toBeNull();
});

it('another song from Spotify keeps the neutral words', async () => {
  signedIn();
  webApp({ title: 'Other Song' });
  spotifyIs({});
  render(<Unwind />);
  await flush();
  expect(screen.getByText('an app on this PC')).toBeTruthy();
});

it('a paused Spotify, a null or rejected playback, or another artist keep the neutral words', async () => {
  for (const answer of [{ playing: false }, null, 'reject', { track: { ...SPOTIFY_TRACK, artists: 'Someone Else' } }] as const) {
    cleanup();
    signedIn();
    webApp();
    if (answer === 'reject') mocks.set('wall2_spotify_playback', () => Promise.reject(new Error('down')));
    else spotifyIs(answer);
    useSpotifySeen.setState({ seen: null });
    render(<Unwind />);
    await flush();
    expect(screen.getByText('an app on this PC')).toBeTruthy();
    expect(screen.queryByText('Spotify', { selector: '.u-k' })).toBeNull();
  }
});

it('a paused web app session is never labelled Spotify', async () => {
  signedIn();
  webApp({ playback_status: 'paused' });
  spotifyIs({});
  render(<Unwind />);
  await flush();
  expect(screen.queryByText('Spotify', { selector: '.u-k' })).toBeNull();
});

it('a later session from another app with the same title is not labelled Spotify', async () => {
  signedIn();
  webApp();
  spotifyIs({});
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Spotify', { selector: '.u-k' })).toBeTruthy();
  // Spotify now answers null (it stopped); another web app starts the same title.
  spotifyIs(null);
  webApp({ source_app_id: 'com-other-player91b2c' });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(screen.queryByText('Spotify', { selector: '.u-k' })).toBeNull();
  expect(screen.getByText('an app on this PC')).toBeTruthy();
});

it('does not ask Spotify for playback while it is not set up or signed out', async () => {
  for (const status of [{ setup: false, signedIn: false, reason: 'not set up' }, { setup: true, signedIn: false, reason: null }]) {
    cleanup();
    mocks.set('wall2_spotify_status', () => status);
    useSpotifyStatus.setState({ status, failed: false });
    webApp();
    const asked = vi.fn(() => ({ playing: true, device: null, track: SPOTIFY_TRACK, progressMs: 0, shuffle: false }));
    mocks.set('wall2_spotify_playback', asked);
    render(<Unwind />);
    await flush();
    expect(asked).not.toHaveBeenCalled();
    expect(screen.getByText('an app on this PC')).toBeTruthy();
  }
});

it('shows a known player by its name and anything else by the neutral words', () => {
  expect(shownSource('Spotify')).toBe('Spotify');
  expect(shownSource('spotify')).toBe('spotify');
  expect(shownSource(RAW)).toBe('an app on this PC');
  expect(shownSource('Some Unknown Thing')).toBe('an app on this PC');
  expect(shownSource('')).toBe('');
  expect(shownSource(null)).toBeNull();
});

const WEBVIEW_STOPPED = () => ({ title: 'Night drive mix - YouTube', artist: 'Some Channel', source_app_id: 'msedgewebview2', playback_status: 'stopped' });

it('after a restart a stopped web view session with a title and empty stores is the wall item: Play starts the saved item', async () => {
  useWatchStore.setState({ saved: [ITEM] });
  resetLastPlayed(null, own('watch'));
  mocks.set('get_now_playing', WEBVIEW_STOPPED);
  const key = vi.fn(() => null);
  mocks.set('media_play_pause', key);
  const play = vi.fn();
  useWatchStore.setState({ play });
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Last played on the wall')).toBeTruthy();
  expect(document.body.textContent?.toLowerCase()).not.toContain('webview');
  await act(async () => screen.getByLabelText('Play').click());
  expect(play).toHaveBeenCalledWith({ kind: 'video', id: 'abcdefghijk' });
  expect(key).not.toHaveBeenCalled();
});

it('the same session with a title that is not the saved item is not the wall item', async () => {
  useWatchStore.setState({ saved: [ITEM] });
  resetLastPlayed(null, own('watch'));
  mocks.set('get_now_playing', () => ({ ...WEBVIEW_STOPPED(), title: 'Some other sound' }));
  const play = vi.fn();
  useWatchStore.setState({ play });
  render(<Unwind />);
  await flush();
  expect(screen.queryByText('Last played on the wall')).toBeNull();
  expect(document.body.textContent?.toLowerCase()).not.toContain('webview');
  expect(play).not.toHaveBeenCalled();
});

it('a sound the web view made that is not the item: the card shows the saved item, and Play starts that one', async () => {
  useWatchStore.setState({ saved: [ITEM] });
  resetLastPlayed({ title: 'Alert chime', artist: '', source: 'msedgewebview2' }, own('watch'));
  const play = vi.fn();
  useWatchStore.setState({ play });
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Night drive mix')).toBeTruthy();
  expect(screen.queryByText('Alert chime')).toBeNull();
  await act(async () => screen.getByLabelText('Play').click());
  expect(play).toHaveBeenCalledWith({ kind: 'video', id: 'abcdefghijk' });
});

it('closed after a newer item began: the card shows the saved newer item, never one title with another id', async () => {
  useWatchStore.setState({ saved: [ITEM] });
  resetLastPlayed({ title: 'Earlier video', artist: 'Old Channel', source: 'msedgewebview2' }, own('watch'));
  const play = vi.fn();
  useWatchStore.setState({ play });
  render(<Unwind />);
  await flush();
  expect(screen.getByText('Night drive mix')).toBeTruthy();
  expect(screen.queryByText('Earlier video')).toBeNull();
  expect(screen.queryByText('Old Channel')).toBeNull();
  await act(async () => screen.getByLabelText('Play').click());
  expect(play).toHaveBeenCalledWith({ kind: 'video', id: 'abcdefghijk' });
});

it('a play path that refuses falls to the unknown state', async () => {
  resetLastPlayed(record('msedgewebview2'), own('music'));
  const playMusic = vi.fn(() => false);
  useWatchStore.setState({ playMusic });
  render(<Unwind />);
  await flush();
  await act(async () => screen.getByLabelText('Play').click());
  expect(playMusic).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Pick it in Watch to play again')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
  expect((screen.getByLabelText('Play') as HTMLButtonElement).disabled).toBe(true);
});

it('previous and next stay off in the wall own state, known or not', async () => {
  useWatchStore.setState({ saved: [ITEM] });
  resetLastPlayed(record('msedgewebview2'), own('watch'));
  const { unmount } = render(<Unwind />);
  await flush();
  expect((screen.getByLabelText('Previous') as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByLabelText('Next') as HTMLButtonElement).disabled).toBe(true);
  unmount();
  resetLastPlayed(record('msedgewebview2'), null);
  render(<Unwind />);
  await flush();
  expect((screen.getByLabelText('Previous') as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByLabelText('Next') as HTMLButtonElement).disabled).toBe(true);
});
