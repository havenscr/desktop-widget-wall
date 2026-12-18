import { searchField } from '../music/searchTestUtil';
import { useWorkLayerStore } from '../work/layerStore';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { coverColours, floorColour, liveTint, resetCoverTint, setCoverTint, TINT_FADE_MS, TINT_MIN_LIGHT } from '../../music/coverTint';
import { PLAY_TINT } from '../../horizon/echo';
import type { SpotifyItem, SpotifyTrack } from '../../music/spotify';
import { resetNowPlaying } from '../../music/store';
import { resetTools, useToolsStore } from '../../tools/store';
import { NOT_YOURS_LINE, PAGE_OFF_LINE, resetPublicPage, usePublicPage, WHILE_PLAYS, isNowPlaying, kindLine, LISTEN_SOURCE_KEY, problemLine, resetListenSource, spotifyProblem, spotifyRetryable, tileLine, SEARCH_WAIT_MS, trackLength, UP_NEXT_NONE_LINE, upNextPlan, useListenSource, useSpotifyNow, SOUND_ONLY_OFF_LINE } from './model';
import { useNowPlayingStore } from '../../music/store';
import { hideTip } from '../../ui/HoverTip';
import { HoverTipLayer } from '../../ui/HoverTip';
import { useSpotifyStatusPoll } from './status';
import { Unwind } from '../../screens/Unwind';
import { useWatchStore } from '../watch/store';
import { resetSoundOnly, useSoundOnly } from '../../settings/extras';
import { finishPlay, SpotifyCard } from './SpotifyCard';
import { resetSpotifyStatus, useSpotifyStatus } from './status';
import { PLAYER_GONE_LINE, UpNext } from './UpNext';

// Fake timers step only as far as each test needs; a loaded machine still gets room.
vi.setConfig({ testTimeout: 20_000 });

const id = (n: number) => String(n).padStart(22, '0');
const item = (n: number, kind: SpotifyItem['kind'] = 'playlist', name = `List ${n}`): SpotifyItem => ({ id: id(n), kind, name, imageUrl: `data:image/png;base64,big${n}`, thumbUrl: `data:image/png;base64,t${n}`, subtitle: kind === 'playlist' ? 'Playlist' : 'Some Artist', count: kind === 'track' ? null : 20 });
const track = (n: number, playable = true): SpotifyTrack => ({ id: playable ? id(500 + n) : null, name: `Song ${n}`, artists: 'Some Artist', album: 'Some Album', durationMs: 185_000, imageUrl: null, thumbUrl: n === 2 ? null : `data:image/png;base64,c${n}`, playable });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetSoundOnly();
  resetListenSource();
  resetSpotifyStatus();
  resetTools();
  resetPublicPage();
  useSpotifyNow.setState({ id: null });
});
afterEach(() => {
  hideTip(true);
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  resetCoverTint();
});
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const signedIn = () => useSpotifyStatus.setState({ status: { setup: true, signedIn: true, reason: null }, failed: false });

it('maps the bridge errors to problems', () => {
  expect(spotifyProblem(new Error('not set up'))).toBe('notsetup');
  expect(spotifyProblem('sign in again')).toBe('needsSignIn');
  expect(spotifyProblem('busy')).toBe('busy');
  expect(spotifyProblem('starting')).toBe('starting');
  expect(spotifyProblem('choose')).toBe('choose');
  expect(spotifyProblem('restricted')).toBe('restricted');
  expect(spotifyProblem('no device')).toBe('nodevice');
  expect(spotifyProblem(new Error('down'))).toBe('down');
  expect(spotifyProblem('server-503')).toBe('server:503');
  expect(spotifyProblem('status-400')).toBe('status:400');
  expect(spotifyProblem('refused-scope')).toBe('refusedScope');
  expect(spotifyProblem('refused-not-allowed-user')).toBe('refusedNotAllowedUser');
  expect(spotifyProblem('refused-premium')).toBe('refusedPremium');
  expect(spotifyProblem('refused-market')).toBe('refusedMarket');
  expect(spotifyProblem('refused-bad-request')).toBe('refusedBadRequest');
  expect(spotifyProblem('refused-other')).toBe('refused');
  expect(spotifyProblem('not installed')).toBe('notinstalled');
  expect(spotifyProblem('cancelled')).toBe('cancelled');
  expect(problemLine('cancelled')).toBe('');
  expect(spotifyProblem(42)).toBe('failed');
});

it('explains fixed refusal reasons without exposing service text', () => {
  const cases = [
    ['refused-scope', "Spotify says the wall's sign-in lacks a permission for this. Sign out of Spotify in Tools and sign in again."],
    ['refused-not-allowed-user', "Spotify says this account is not on the app's user list. Add it in Spotify's developer dashboard under User management."],
    ['refused-premium', 'Spotify says this needs a Premium account.'],
    ['refused-market', 'Spotify says this is not available in your country.'],
    ['refused-bad-request', 'Spotify refused this list.'],
    ['refused-other', 'Spotify refused this list.'],
    ['refused', 'Spotify refused this list.'],
  ] as const;
  for (const [answer, line] of cases) expect(problemLine(spotifyProblem(answer))).toBe(line);
  for (const problem of ['refusedScope', 'refusedNotAllowedUser', 'refusedPremium', 'refusedMarket', 'notYours'] as const) expect(spotifyRetryable(problem)).toBe(false);
  for (const problem of ['refused', 'refusedBadRequest', 'busy', 'down'] as const) expect(spotifyRetryable(problem)).toBe(true);
});

it('shows startup only for Rust starting and clears it on success or failure', async () => {
  const notes: string[]=[]; let calls=0;
  mocks.set('wall2_spotify_start_status',()=> ++calls===1?{starting:true,result:null}:{starting:false,result:'played'});
  mocks.set('get_now_playing',()=>null);
  const success=finishPlay('starting',()=>notes.push('Starting Spotify'));
  expect(notes).toEqual(['Starting Spotify']); await flush(1000); await success;
  await expect(finishPlay('starting',()=>notes.push('Starting Spotify'))).resolves.toBe(true);
  mocks.set('wall2_spotify_start_status',()=>({starting:false,result:'no device'}));
  await expect(finishPlay('starting',()=>notes.push('Starting Spotify'))).rejects.toThrow('no device');
  await expect(finishPlay('played',()=>notes.push('wrong'))).resolves.toBe(true);
  expect(notes).not.toContain('wrong');
});

it('takes three colours from a cover, held inside the contrast floor', () => {
  // Left third black, middle white, right pure red.
  const w = 3;
  const data = new Uint8ClampedArray(w * 4);
  data.set([0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255]);
  const t = coverColours(data, w, 1);
  const light = (c: number[]) => (Math.max(...c) + Math.min(...c)) / 2 / 255;
  expect(light(t.left)).toBeGreaterThanOrEqual(TINT_MIN_LIGHT - 0.01);
  expect(light(t.centre)).toBeLessThanOrEqual(0.81);
  expect(t.right[0]).toBeGreaterThan(t.right[1]);
  expect(floorColour([10, 10, 10])).not.toEqual([10, 10, 10]);
});

it('cross-fades the lines to the cover over about 2 seconds, at once with reduced motion, and back to teal', () => {
  expect(liveTint(0).centre).toEqual(PLAY_TINT.centre);
  const red = { left: [255, 0, 0], centre: [255, 0, 0], right: [255, 0, 0] };
  setCoverTint(red, 1000);
  const mid = liveTint(1000 + TINT_FADE_MS / 2).centre[0];
  expect(mid).toBeGreaterThan(PLAY_TINT.centre[0]);
  expect(mid).toBeLessThan(255);
  expect(liveTint(1000 + TINT_FADE_MS).centre).toEqual([255, 0, 0]);
  setCoverTint(null, 5000, true);
  expect(liveTint(5000).centre).toEqual(PLAY_TINT.centre);
});

it('keeps the player switch per display, with a hint, and shows YouTube Music with its Open button', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  const open = vi.fn();
  mocks.set('wall2_open_link', (a) => open(a));
  render(<SpotifyCard />);
  await flush();
  // On the Spotify side the "Play on" chip takes the place of the hint (it stays where Spotify cannot be browsed).
  expect(screen.queryByText('Which player the wall follows')).toBeNull();
  expect(screen.getByRole('button', { name: /^Play on/ })).toBeTruthy();
  await act(async () => screen.getByRole('radio', { name: 'YouTube Music' }).click());
  expect(screen.getByText('Which player the wall follows')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Play on/ })).toBeNull();
  expect(localStorage.getItem(LISTEN_SOURCE_KEY)).toBe('youtube');
  expect(useListenSource.getState().source).toBe('youtube');
  await act(async () => screen.getByRole('button', { name: 'Open YouTube Music' }).click());
  expect(open).toHaveBeenCalledWith({ kind: 'youtube-music' });
  expect(screen.queryByRole('searchbox')).toBeNull();
});

it('with YouTube as sound only off, Listen offers no YouTube source, falls back to Spotify and points to Tools', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  localStorage.setItem(LISTEN_SOURCE_KEY, 'youtube');
  resetListenSource();
  render(<SpotifyCard />);
  await flush();
  expect(useListenSource.getState().source).toBe('youtube');
  expect(screen.getByRole('radio', { name: 'YouTube Music' })).toBeTruthy();
  await act(async () => useSoundOnly.getState().setOn(false));
  await flush();
  expect(useListenSource.getState().source).toBe('spotify');
  expect(screen.queryByRole('radio', { name: 'YouTube Music' })).toBeNull();
  expect(screen.getByText(SOUND_ONLY_OFF_LINE)).toBeTruthy();
  expect(SOUND_ONLY_OFF_LINE).toContain('Tools, Unofficial extras');
  // The stored choice is kept for when the switch is on again; a pick of YouTube while off changes nothing.
  useListenSource.getState().setSource('youtube');
  expect(useListenSource.getState().source).toBe('spotify');
  expect(localStorage.getItem(LISTEN_SOURCE_KEY)).toBe('youtube');
  await act(async () => useSoundOnly.getState().setOn(true));
  await flush();
  expect(screen.getByRole('radio', { name: 'YouTube Music' })).toBeTruthy();
});

it('pages a long playlist as it scrolls, inside the card', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => [item(1)]);
  const pages: number[] = [];
  mocks.set('wall2_spotify_tracks', (a) => {
    const page = Number(a?.page ?? 0);
    pages.push(page);
    return { items: Array.from({ length: 50 }, (_, n) => track(page * 50 + n + 1)), total: 2000, more: true };
  });
  render(<SpotifyCard />);
  await flush();
  await act(async () => (document.querySelector('.sp-tile') as HTMLButtonElement).click());
  await flush();
  expect(document.querySelector('.sp-shead')?.textContent).toContain('2,000 songs');
  const list = document.querySelector('.sp-tracks') as HTMLElement;
  Object.defineProperty(list, 'scrollHeight', { value: 2000, configurable: true });
  Object.defineProperty(list, 'clientHeight', { value: 300, configurable: true });
  list.scrollTop = 1600;
  fireEvent.scroll(list);
  await flush();
  expect(pages).toEqual([0, 1]);
  expect(document.querySelectorAll('.sp-track')).toHaveLength(100);
});

it('a playlist opened in the resting card puts Back in the header row, with focus on it, and none in the content', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => [item(1)]);
  render(<SpotifyCard />);
  await flush();
  const tile = document.querySelector('.sp-tile') as HTMLButtonElement;
  await act(async () => tile.click());
  await flush();
  const top = document.querySelector('.sp-top') as HTMLElement;
  const back = top.querySelector('button[aria-label="Close playlist"]') as HTMLButtonElement;
  expect(back).toBeTruthy();
  expect(top.querySelectorAll('[role="radio"]')).toHaveLength(2);
  expect(document.querySelector('.sp-songs .sp-back')).toBeNull();
  expect(document.activeElement).toBe(back);
  await act(async () => back.click());
  await flush();
  expect(document.querySelector('.sp-songs')).toBeNull();
  expect(document.querySelector('.sp-tile')).toBeTruthy();
});

it('a followed playlist keeps Play when Spotify refuses its song list', async () => {
  usePublicPage.setState({ on: false }); // the saved-playlist tests cover the public page
  signedIn(); mocks.set('wall2_spotify_playlists',()=>[item(1)]); mocks.set('wall2_spotify_tracks',()=>{throw new Error('not yours')}); mocks.set('wall2_spotify_play',()=> 'played');
  render(<SpotifyCard />); await flush(); await act(async()=> (document.querySelector('.sp-tile') as HTMLButtonElement).click()); await flush();
  expect(screen.queryByText(NOT_YOURS_LINE)).toBeNull();
  expect(screen.getByText(PAGE_OFF_LINE)).toBeTruthy();
  expect(screen.getByText(WHILE_PLAYS)).toBeTruthy();
  // Retry never helps for a playlist that is not his, so it is not offered.
  expect(screen.queryByRole('button',{name:'Retry'})).toBeNull();
  expect(screen.getByRole('button',{name:'Play'})).toBeTruthy();
});

it('points to Tools when signed out, and says not set up when Spotify is not set up', async () => {
  useSpotifyStatus.setState({ status: { setup: true, signedIn: false, reason: null } });
  const r = render(<SpotifyCard />);
  await flush();
  await act(async () => screen.getByRole('button', { name: 'Open Tools' }).click());
  expect(useToolsStore.getState().open).toBe(true);
  r.unmount();
  useSpotifyStatus.setState({ status: { setup: false, signedIn: false, reason: 'not set up' } });
  render(<SpotifyCard />);
  await flush();
  expect(screen.getByText(/Spotify is not set up on this wall/)).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Spotify, not set up' })).toBeTruthy();
});

it('Up next hides when nothing is queued', async () => {
  signedIn();
  mocks.set('wall2_spotify_queue', () => ({ current: null, next: [] }));
  render(<UpNext />);
  await flush();
  expect(document.querySelector('.u-next')).toBeNull();
});

/** A promise and the hands that settle it, for answers that land in a chosen order. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
const playingOn = (source: string) => useNowPlayingStore.setState({ info: { title: 'Song 1', artist: 'Some Artist', playback_status: 'playing', source_app: source } as never });

it('says each thing once: the kind with its owner or artist, the count under a tile, track lengths', () => {
  expect(kindLine(item(1))).toBe('Playlist');
  expect(kindLine({ ...item(1), subtitle: 'Playlist, Robin Vale' })).toBe('Playlist by Robin Vale');
  expect(kindLine(item(1, 'album'))).toBe('Album by Some Artist');
  expect(kindLine(item(1, 'track'))).toBe('Song by Some Artist');
  expect(tileLine(item(1))).toBe('20 songs');
  expect(tileLine({ ...item(1), count: null, subtitle: 'Playlist, Robin Vale' })).toBe('Playlist by Robin Vale');
  expect(trackLength(185_000)).toBe('3:05');
  expect(trackLength(3_725_000)).toBe('1:02:05');
});

it('marks the song playing by track id, else by title and artist, never by the title alone', () => {
  expect(isNowPlaying({ id: id(1), name: 'Same', artists: 'A' }, id(1), '', '')).toBe(true);
  expect(isNowPlaying({ id: id(2), name: 'Same', artists: 'A' }, id(1), 'Same', 'A')).toBe(false);
  expect(isNowPlaying({ id: null, name: 'Same', artists: 'Band A' }, null, 'Same', 'Band A')).toBe(true);
  expect(isNowPlaying({ id: null, name: 'Same', artists: 'Band B' }, null, 'Same', 'Band A')).toBe(false);
  expect(isNowPlaying({ id: null, name: 'Same', artists: 'Band A' }, null, 'Same', '')).toBe(false);
});

it('plans an Up next click as skips only, bounded by the queue, and never as a play', () => {
  // The n-th row is n skips, while Spotify is the player in front.
  expect(upNextPlan(0, 3, true)).toEqual({ kind: 'skip', skips: 1 });
  expect(upNextPlan(2, 3, true)).toEqual({ kind: 'skip', skips: 3 });
  // Never more skips than the queue holds.
  expect(upNextPlan(5, 3, true)).toEqual({ kind: 'skip', skips: 3 });
  // Not Spotify in front, or nothing queued: nothing is sent.
  expect(upNextPlan(1, 3, false)).toEqual({ kind: 'none', line: UP_NEXT_NONE_LINE });
  expect(upNextPlan(0, 0, true).kind).toBe('none');
});

it('shows playlists as a grid of cover tiles; resting on one opens its details with Play, Shuffle and Songs', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => [{ ...item(1), subtitle: 'Playlist, Robin Vale' }, { ...item(2), imageUrl: null, thumbUrl: null }]);
  mocks.set('wall2_spotify_playback', () => null);
  const calls: [string, unknown][] = [];
  for (const c of ['wall2_spotify_play', 'wall2_spotify_shuffle']) mocks.set(c, (a) => void calls.push([c, a]));
  mocks.set('wall2_spotify_tracks', () => ({ items: [track(1)], total: 1, more: false }));
  render(
    <>
      <SpotifyCard />
      <HoverTipLayer />
    </>,
  );
  await flush();
  const tiles = document.querySelectorAll('.sp-grid .sp-tile');
  expect(tiles).toHaveLength(2);
  expect(tiles[0].querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,big1');
  // A missing cover is a neutral tile with a note, never a gradient.
  expect(tiles[1].querySelector('img')).toBeNull();
  expect(tiles[0].textContent).toContain('20 songs');
  fireEvent.mouseEnter(tiles[0]);
  await flush(300);
  const card = document.querySelector('.hover-tip .sp-details') as HTMLElement;
  expect(card.textContent).toContain('Playlist by Robin Vale');
  expect(card.textContent).not.toContain('Length');
  expect(card.textContent).not.toContain('Last played');
  // Beside the tile (R2), not above or below it: jsdom gives every box 0 by 0 at the origin, so a
  // side card sits one tail gap (14 px) right of it, top aligned at the stage's edge (12); a
  // centred one would sit at 12 and 14, marked below.
  const placed = card.closest('.hover-tip') as HTMLElement;
  expect([placed.style.left, placed.style.top, placed.dataset.side]).toEqual(['14px', '12px', 'right']);
  await act(async () => (screen.getByRole('button', { name: 'Shuffle' }) as HTMLButtonElement).click());
  await flush();
  expect(calls).toEqual([
    ['wall2_spotify_play', { request: { kind: 'playlist', id: id(1), shuffle: true } }],
  ]);
  fireEvent.mouseEnter(tiles[0]);
  await flush(300);
  await act(async () => (screen.getByRole('button', { name: /^Songs/ }) as HTMLButtonElement).click());
  await flush();
  expect(document.querySelector('.sp-songs')).not.toBeNull();
});

it('a tile takes keyboard focus into its details card: Tab reaches Play, Escape closes it and returns, Tab past Songs moves to the next tile', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => [item(1), item(2)]);
  mocks.set('wall2_spotify_tracks', () => ({ items: [track(1)], total: 1, more: false }));
  render(
    <>
      <SpotifyCard />
      <HoverTipLayer />
    </>,
  );
  await flush();
  const tiles = [...document.querySelectorAll<HTMLButtonElement>('.sp-grid .sp-tile')];
  const cards = () => document.querySelectorAll('.hover-tip .sp-details');
  expect(cards()).toHaveLength(0);
  // Focus alone shows the card, with no hover and no wait.
  await act(async () => tiles[0].focus());
  expect(cards()).toHaveLength(1);
  expect(document.querySelector('.hover-tip .sp-details .sp-dname')?.textContent).toBe('List 1');
  // Tab goes from the tile to the first button in the card.
  fireEvent.keyDown(tiles[0], { key: 'Tab' });
  expect(document.activeElement?.textContent).toBe('Play');
  // Escape closes the card and puts the focus back on the tile, which stays closed.
  fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
  await flush();
  expect(cards()).toHaveLength(0);
  expect(document.activeElement).toBe(tiles[0]);
  // Escape on the tile itself closes an open card too.
  await act(async () => tiles[0].blur());
  await act(async () => tiles[0].focus());
  expect(cards()).toHaveLength(1);
  fireEvent.keyDown(tiles[0], { key: 'Escape' });
  expect(cards()).toHaveLength(0);
  // Tab past the last button (Songs) closes the card and moves on to the next tile, whose card opens.
  await act(async () => tiles[0].blur());
  await act(async () => tiles[0].focus());
  fireEvent.keyDown(tiles[0], { key: 'Tab' });
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('.hover-tip .sp-dbtns button')];
  expect(buttons.map((b) => b.textContent)).toEqual(['Play', 'Shuffle', 'Songs']);
  await act(async () => buttons[2].focus());
  fireEvent.keyDown(buttons[2], { key: 'Tab' });
  expect(document.activeElement).toBe(tiles[1]);
  expect(cards()).toHaveLength(1);
  expect(document.querySelector('.hover-tip .sp-details .sp-dname')?.textContent).toBe('List 2');
  // Shift+Tab from Play goes back to the tile.
  fireEvent.keyDown(tiles[1], { key: 'Tab' });
  fireEvent.keyDown(document.activeElement as Element, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(tiles[1]);
  // A mouse click on a tile after keyboard focus leaves no card open, and opens its songs.
  await act(async () => tiles[0].focus());
  expect(cards()).toHaveLength(1);
  await act(async () => {
    fireEvent.mouseDown(tiles[0]);
    tiles[0].focus();
    tiles[0].click();
  });
  await flush();
  expect(cards()).toHaveLength(0);
  expect(document.querySelector('.sp-songs')).not.toBeNull();
});

it('opens a tile into its songs, plays a song in its list, marks the playing song by id, and goes back on Escape', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => [item(1), item(2)]);
  mocks.set('wall2_spotify_playback', () => ({ playing: true, device: null, track: track(1), progressMs: 0, shuffle: false }));
  const tracks = vi.fn((a?: Record<string, unknown>) => ({ items: [track(1), track(2), track(3, false)], total: 3, more: false, ...a }));
  mocks.set('wall2_spotify_tracks', (a) => tracks(a));
  const plays: unknown[] = [];
  mocks.set('wall2_spotify_play', (a) => void plays.push(a));
  render(<SpotifyCard />);
  await flush();
  await act(async () => (document.querySelector('.sp-tile') as HTMLButtonElement).click());
  await flush();
  expect(tracks).toHaveBeenCalledWith(expect.objectContaining({ kind: 'playlist', id: id(1), page: 0 }));
  expect(document.querySelector('.sp-track.on')?.textContent).toContain('Song 1');
  expect(document.querySelectorAll('.sp-track.on')).toHaveLength(1);
  // The playing song wears the bars (R3); the play mark is only for the others, shown on hover.
  expect(document.querySelector('.sp-track.on .sp-bars')?.getAttribute('aria-label')).toBe('Playing now');
  expect(document.querySelector('.sp-track.on .sp-hov')).toBeNull();
  expect(document.querySelectorAll('.sp-track:not(.on):not(.off) .sp-hov')).toHaveLength(1);
  // Every song is read, so the whole length shows (3 songs of 3:05).
  expect(document.querySelector('.sp-shead')?.textContent).toContain('3 songs · 9 min');
  expect(document.querySelector('.sp-track.off')?.textContent).toContain('Song 3');
  await act(async () => screen.getByText('Song 2').closest('button')!.click());
  expect(plays.at(-1)).toEqual({ request: { kind: 'track', id: id(502), context: { kind: 'playlist', id: id(1) }, offsetId: id(502) } });
  await act(async () => screen.getByText('Song 3').closest('button')!.click());
  expect(plays).toHaveLength(1);
  fireEvent.keyDown(document, { key: 'Escape' });
  await flush();
  expect(document.querySelectorAll('.sp-tile')).toHaveLength(2);
});

it('keeps the list when Spotify is busy and says so; says to open Spotify when no device plays', async () => {
  signedIn();
  let busy = false;
  mocks.set('wall2_spotify_playlists', () => {
    if (busy) throw new Error('busy');
    return [item(1)];
  });
  mocks.set('wall2_spotify_albums', () => {
    throw new Error('busy');
  });
  mocks.set('wall2_spotify_play', () => {
    throw new Error('no device');
  });
  render(
    <>
      <SpotifyCard />
      <HoverTipLayer />
    </>,
  );
  await flush();
  fireEvent.mouseEnter(document.querySelector('.sp-tile')!);
  await flush(300);
  await act(async () => (screen.getByRole('button', { name: 'Play' }) as HTMLButtonElement).click());
  await flush();
  expect(screen.getByText('Spotify opened but did not show up as a player. Press Play in Spotify once, then try again.')).toBeTruthy();
  busy = true;
  await act(async () => screen.getByRole('tab', { name: 'Albums' }).click());
  await flush();
  expect(screen.getByText('Spotify is busy, try in a minute.')).toBeTruthy();
});

it('searches after a pause of 400 ms with two letters, or on Enter, songs as rows and lists as tiles', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  const asked: unknown[] = [];
  mocks.set('wall2_spotify_search', (a) => {
    asked.push(a?.query);
    return { tracks: [item(7, 'track', 'Found Song')], albums: [], playlists: [item(8, 'playlist', 'Found List')] };
  });
  render(<SpotifyCard />);
  await flush();
  const box = (await searchField());
  fireEvent.change(box, { target: { value: 'a' } });
  await flush(500);
  expect(asked).toEqual([]);
  fireEvent.change(box, { target: { value: 'ab' } });
  await flush(300);
  expect(asked).toEqual([]);
  await flush(150);
  expect(asked).toEqual(['ab']);
  expect(document.querySelector('.sp-songlist')?.textContent).toContain('Found Song');
  expect(document.querySelector('.mu-row')?.textContent).toContain('Found List');
});

it('chips show what the search found: counts, one kind as a grid, and "Library" brings back the last place', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  mocks.set('wall2_spotify_albums', () => [item(1, 'album', 'Saved Album')]);
  mocks.set('wall2_spotify_search', () => ({ tracks: [item(7, 'track', 'Found Song')], albums: [item(9, 'album', 'Found Album')], playlists: [item(8, 'playlist', 'Found List')] }));
  render(<SpotifyCard />);
  await flush();
  expect(screen.queryByRole('tab', { name: 'Search' })).toBeNull();
  await act(async () => screen.getByRole('tab', { name: 'Albums' }).click());
  await flush();
  const box = (await searchField());
  fireEvent.change(box, { target: { value: 'synthwave' } });
  await flush(500);
  expect(screen.queryByRole('tab', { name: 'Albums' })).toBeNull();
  expect([...document.querySelectorAll('.mu-chip')].map((c) => c.textContent)).toEqual(['All', 'Playlists1', 'Albums1', 'Songs1']);
  // All: playlists, albums, songs, in that order.
  expect([...document.querySelectorAll('.mu-head-w')].map((e) => e.textContent)).toEqual(['Playlists', 'Albums', 'Songs']);
  await act(async () => screen.getByRole('radio', { name: /Albums/ }).click());
  const grid = document.querySelector('.sp-grid')?.textContent ?? '';
  expect(grid).toContain('Found Album');
  expect(grid).not.toContain('Found List');
  expect(document.querySelector('.sp-songlist')).toBeNull();
  await act(async () => screen.getByRole('button', { name: 'Library' }).click());
  await flush();
  // Leaving the search closes the field (the tabs are back, focus is on the search icon) and drops the words.
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Search Spotify' }));
  expect(screen.getByRole('tab', { name: 'Albums' }).getAttribute('aria-selected')).toBe('true');
  expect(document.querySelector('.sp-grid')?.textContent).toContain('Saved Album');
  mocks.set('wall2_spotify_search', () => ({ tracks: [], albums: [], playlists: [] }));
  const again = await searchField();
  expect(again.value).toBe('');
  fireEvent.change(again, { target: { value: 'nothing here' } });
  await flush(500);
  expect(screen.getByText('Nothing found. Try other words.')).toBeTruthy();
});

it('a failed search keeps no earlier results, and Retry asks the same words again', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  const pending: Record<string, ReturnType<typeof deferred<unknown>>> = {};
  const asked: string[] = [];
  mocks.set('wall2_spotify_search', (a) => {
    asked.push(String(a?.query));
    const d = deferred<unknown>();
    pending[String(a?.query)] = d;
    return d.promise;
  });
  render(<SpotifyCard />);
  await flush();
  const box = (await searchField());
  fireEvent.change(box, { target: { value: 'second' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
  await act(async () => pending.second.reject(new Error('busy')));
  await flush();
  const retry = screen.getByRole('button', { name: 'Retry' });
  await act(async () => retry.click());
  await flush();
  expect(asked).toEqual(['second', 'second']);
  await act(async () => pending.second.resolve({ tracks: [], albums: [item(10, 'album', 'Second Album')], playlists: [] }));
  await flush();
  expect(document.querySelector('.mu-row')?.textContent).toContain('Second Album');
});

it('applies only the newest search: an older answer that lands last is dropped', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  const pending: Record<string, ReturnType<typeof deferred<unknown>>> = {};
  mocks.set('wall2_spotify_search', (a) => {
    const d = deferred<unknown>();
    pending[String(a?.query)] = d;
    return d.promise;
  });
  render(<SpotifyCard />);
  await flush();
  const box = (await searchField());
  fireEvent.change(box, { target: { value: 'ab' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  fireEvent.change(box, { target: { value: 'abc' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  // Newest first, then the older one late: the older must not overwrite the newer list.
  await act(async () => pending.abc.resolve({ tracks: [item(2, 'track', 'Newer')], albums: [], playlists: [] }));
  await act(async () => pending.ab.resolve({ tracks: [item(1, 'track', 'Older')], albums: [], playlists: [] }));
  await flush();
  expect(screen.queryByText('Older')).toBeNull();
  expect(screen.getByText('Newer')).toBeTruthy();
  // A late failure of an older search is dropped too.
  fireEvent.change(box, { target: { value: 'abcd' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  fireEvent.change(box, { target: { value: 'abcde' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  await act(async () => pending.abcde.resolve({ tracks: [item(3, 'track', 'Newest')], albums: [], playlists: [] }));
  await act(async () => pending.abcd.reject(new Error('down')));
  await flush();
  expect(screen.getByText('Newest')).toBeTruthy();
  expect(screen.queryByText('Spotify is not answering right now.')).toBeNull();
});

it('an edit below the minimum, or clearing the field, drops the search in flight', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  const pending: Record<string, ReturnType<typeof deferred<unknown>>> = {};
  mocks.set('wall2_spotify_search', (a) => {
    const d = deferred<unknown>();
    pending[String(a?.query)] = d;
    return d.promise;
  });
  render(<SpotifyCard />);
  await flush();
  let box = (await searchField());
  fireEvent.change(box, { target: { value: 'abc' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  fireEvent.change(box, { target: { value: 'a' } });
  await flush();
  await act(async () => pending.abc.resolve({ tracks: [item(1, 'track', 'Stale Song')], albums: [], playlists: [] }));
  await flush();
  expect(screen.queryByText('Stale Song')).toBeNull();
  expect(document.querySelector('.mu-chip-n')).toBeNull();
  // Clearing the field drops it as well, and the same words can be asked again afterwards.
  fireEvent.change(box, { target: { value: 'abcd' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  fireEvent.change(box, { target: { value: '' } });
  await flush();
  await act(async () => pending.abcd.resolve({ tracks: [item(2, 'track', 'Cleared Song')], albums: [], playlists: [] }));
  await flush();
  expect(screen.queryByText('Cleared Song')).toBeNull();
  // Clearing closed the field; opened again it takes the same words.
  box = await searchField();
  fireEvent.change(box, { target: { value: 'abcd' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  await act(async () => pending.abcd.resolve({ tracks: [item(3, 'track', 'Fresh Song')], albums: [], playlists: [] }));
  await flush();
  expect(screen.getByText('Fresh Song')).toBeTruthy();
});

it('while new words load, the old chips and counts are gone and the searching line shows', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  const pending: Record<string, ReturnType<typeof deferred<unknown>>> = {};
  mocks.set('wall2_spotify_search', (a) => {
    const d = deferred<unknown>();
    pending[String(a?.query)] = d;
    return d.promise;
  });
  render(<SpotifyCard />);
  await flush();
  const box = (await searchField());
  fireEvent.change(box, { target: { value: 'old' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  await act(async () => pending.old.resolve({ tracks: [item(1, 'track', 'Old Song')], albums: [], playlists: [] }));
  await flush();
  expect(document.querySelector('.mu-chip-n')).not.toBeNull();
  fireEvent.change(box, { target: { value: 'newer' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  expect(screen.queryByText('Old Song')).toBeNull();
  expect(document.querySelector('.mu-chip-n')).toBeNull();
  expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
});

it('a result opened at rest leaves Back alone in the header, and Back brings the search field back with its words', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  mocks.set('wall2_spotify_search', () => ({ tracks: [], albums: [], playlists: [item(8, 'playlist', 'Found List')] }));
  mocks.set('wall2_spotify_tracks', () => []);
  render(<SpotifyCard />);
  await flush();
  const box = (await searchField()) as HTMLInputElement;
  fireEvent.change(box, { target: { value: 'found' } });
  await flush(500);
  await act(async () => (document.querySelector('.sp-tile .sp-open, .sp-tile') as HTMLElement).click());
  await flush();
  expect(document.querySelector('.mu-chip')).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(document.querySelector('.sp-top button[aria-label="Close playlist"]')?.querySelector('svg')).toBeTruthy();
  await act(async () => (document.querySelector('.sp-top button[aria-label="Close playlist"]') as HTMLButtonElement).click());
  await flush();
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('found');
});

it('a failed search keeps the last good results under a note, offers Retry, and the same words can be asked again', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  let fail = false;
  const asked: unknown[] = [];
  mocks.set('wall2_spotify_search', (a) => {
    asked.push(a?.query);
    if (fail) throw new Error('busy');
    return { tracks: [item(1, 'track', `Hit for ${String(a?.query)}`)], albums: [], playlists: [] };
  });
  render(<SpotifyCard />);
  await flush();
  const box = (await searchField());
  fireEvent.change(box, { target: { value: 'ab' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  expect(screen.getByText('Hit for ab')).toBeTruthy();
  fail = true;
  fireEvent.change(box, { target: { value: 'abc' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  // The last good results stay, under the busy line, with Retry.
  expect(screen.getByText('Hit for ab')).toBeTruthy();
  expect(document.querySelector('.sp-stale')?.textContent).toContain('Spotify is busy, try in a minute.');
  fail = false;
  await act(async () => screen.getByRole('button', { name: 'Retry' }).click());
  await flush();
  expect(asked).toEqual(['ab', 'abc', 'abc']);
  expect(screen.getByText('Hit for abc')).toBeTruthy();
  expect(document.querySelector('.sp-stale')).toBeNull();
});

it('a failed first search shows the line with Retry, and typing the same words again asks again', async () => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  const asked: unknown[] = [];
  mocks.set('wall2_spotify_search', (a) => {
    asked.push(a?.query);
    throw new Error('down');
  });
  render(<SpotifyCard />);
  await flush();
  const box = (await searchField());
  fireEvent.change(box, { target: { value: 'ab' } });
  await flush(450);
  expect(screen.getByText('Spotify is not answering right now.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  fireEvent.change(box, { target: { value: 'a' } });
  fireEvent.change(box, { target: { value: 'ab' } });
  await flush(450);
  expect(asked).toEqual(['ab', 'ab']);
});

it.each([
  ['refused-other', true],
  ['refused-scope', false],
] as const)('a search failure %s renders Retry only when another read can help', async (answer, retryable) => {
  signedIn();
  mocks.set('wall2_spotify_playlists', () => []);
  mocks.set('wall2_spotify_search', () => { throw new Error(answer); });
  render(<SpotifyCard />);
  await flush();
  const box = (await searchField());
  fireEvent.change(box, { target: { value: 'ab' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
  expect(screen.queryByRole('button', { name: 'Retry' }) !== null).toBe(retryable);
});

describe('a failed search never searches again by itself', () => {
  // The service answers a failure after 100 ms (a busy or down answer takes time), so a loop that
  // re-armed itself on the failure would show up as repeated searches within the 10 seconds.
  const failing = () => {
    mocks.set('wall2_spotify_playlists', () => []);
    const asked: string[] = [];
    let fail = true;
    mocks.set('wall2_spotify_search', (a) => {
      asked.push(String(a?.query));
      return new Promise((resolve, reject) => {
        setTimeout(() => (fail ? reject(new Error('busy')) : resolve({ tracks: [], albums: [], playlists: [] })), 100);
      });
    });
    return { asked, heal: () => void (fail = false) };
  };

  // React renders only when an act scope ends, so the quiet time is stepped: a loop that re-arms
  // itself on a failure shows up as a search per step, not as one big batch.
  const quiet = async (ms: number) => {
    for (let t = 0; t < ms; t += 100) await flush(100);
  };

  it('one typed query, a failure, then ten quiet seconds: exactly one search; Retry, Enter and new words each make one more', async () => {
    signedIn();
    const { asked } = failing();
    render(<SpotifyCard />);
    await flush();
    const box = (await searchField());
    fireEvent.change(box, { target: { value: 'ab' } });
    await flush(SEARCH_WAIT_MS + 50);
    await quiet(10_000);
    expect(asked).toEqual(['ab']);
    expect(screen.getByText('Spotify is busy, try in a minute.')).toBeTruthy();
    await act(async () => screen.getByRole('button', { name: 'Retry' }).click());
    await quiet(10_000);
    expect(asked).toEqual(['ab', 'ab']);
    fireEvent.keyDown(box, { key: 'Enter' });
    await quiet(10_000);
    expect(asked).toEqual(['ab', 'ab', 'ab']);
    fireEvent.change(box, { target: { value: 'abc' } });
    await flush(SEARCH_WAIT_MS + 50);
    await quiet(10_000);
    expect(asked).toEqual(['ab', 'ab', 'ab', 'abc']);
  });
});

describe('Up next clicks', () => {
  const queue = () => mocks.set('wall2_spotify_queue', () => ({ current: track(1), next: [track(2), track(3), track(4), track(5)] }));
  const setup = (playingId: string | null) => {
    signedIn();
    queue();
    mocks.set('wall2_spotify_playback', () => (playingId ? { playing: true, device: null, track: { ...track(1), id: playingId }, progressMs: 0, shuffle: false } : null));
    mocks.set('get_now_playing', () => null);
    const sent: [string, unknown][] = [];
    mocks.set('media_next', (a) => void sent.push(['media_next', a ?? null]));
    mocks.set('wall2_spotify_next', () => void sent.push(['spotify_next', null]));
    mocks.set('wall2_spotify_play', (a) => void sent.push(['play', a]));
    return sent;
  };
  const clickRow = async (i: number) => {
    await act(async () => (document.querySelectorAll('.u-next-row')[i] as HTMLButtonElement).click());
    await flush();
  };

  // Row 3 (index 2) is three skips and never a play, whatever the wall started before: nothing,
  // a list holding both songs, or a list holding neither.
  const threeSkipsAfter = async (listTracks: SpotifyTrack[] | null) => {
    const sent = setup(id(501));
    playingOn('Spotify');
    mocks.set('wall2_spotify_playlists', () => [item(9)]);
    mocks.set('wall2_spotify_tracks', () => ({ items: listTracks ?? [], total: listTracks?.length ?? 0, more: false }));
    render(
      <>
        <SpotifyCard />
        <UpNext />
      </>,
    );
    await flush();
    if (listTracks) {
      // Start a song from the songs view, then go back: the old code remembered this list.
      await act(async () => (document.querySelector('.sp-tile') as HTMLButtonElement).click());
      await flush();
      await act(async () => (document.querySelectorAll('.sp-track')[1] as HTMLButtonElement).click());
      await flush();
      expect(sent.map((x) => x[0])).toEqual(['play']);
      sent.length = 0;
    }
    await clickRow(2);
    // Spotify reports a player: its own command, three times, never the media key and never a play.
    expect(sent).toEqual([
      ['spotify_next', null],
      ['spotify_next', null],
      ['spotify_next', null],
    ]);
  };

  it('sends three skips and no play for row 3 when nothing is remembered', async () => {
    await threeSkipsAfter(null);
  });

  it('sends three skips and no play for row 3 after a list that holds both the playing and the clicked song was played', async () => {
    await threeSkipsAfter([track(1), track(2), track(3), track(4), track(5)]);
  });

  it('sends three skips and no play for row 3 after a list that holds neither song was played', async () => {
    await threeSkipsAfter([track(7), track(8)]);
  });

  it('with no Spotify player reported, every skip of one click is the media key to the session shown when the click began', async () => {
    const sent = setup(null);
    const shown = (key: string) =>
      useNowPlayingStore.setState({ info: { title: 'Song 1', artist: 'Some Artist', playback_status: 'playing', source_app: 'Spotify', source_app_id: 'Spotify.exe', session_key: key } as never });
    shown('Spotify.exe#1');
    // The playback answer lands late; meanwhile the player shows another session.
    const late = deferred<unknown>();
    mocks.set('wall2_spotify_playback', () => late.promise);
    render(<UpNext />);
    await flush();
    await act(async () => (document.querySelectorAll('.u-next-row')[2] as HTMLButtonElement).click());
    shown('Spotify.exe#0');
    await act(async () => late.resolve(null));
    await flush();
    const target = { sessionKey: 'Spotify.exe#1', sourceId: 'Spotify.exe' };
    expect(sent).toEqual([
      ['media_next', target],
      ['media_next', target],
      ['media_next', target],
    ]);
  });

  it('with a Spotify player reported, a click never sends the media key even when another app is in front', async () => {
    const sent = setup(id(501));
    playingOn('Edge');
    render(<UpNext />);
    await flush();
    await clickRow(1);
    expect(sent).toEqual([
      ['spotify_next', null],
      ['spotify_next', null],
    ]);
  });

  it('a skip refused because its player is gone says so, never "Could not read Spotify."', async () => {
    setup(null);
    mocks.set('media_next', () => {
      throw new Error('gone');
    });
    const shown = { title: 'Song 1', artist: 'Some Artist', playback_status: 'playing', source_app: 'Spotify', source_app_id: 'Spotify.exe', session_key: 'Spotify.exe#1' };
    useNowPlayingStore.setState({ info: shown as never });
    render(<UpNext />);
    await flush();
    await clickRow(0);
    expect(screen.getByText(PLAYER_GONE_LINE)).toBeTruthy();
    expect(PLAYER_GONE_LINE).toBe('That player is no longer there.');
    expect(screen.queryByText('Could not read Spotify.')).toBeNull();
  });

  it('any other refused skip keeps its own line', async () => {
    setup(null);
    mocks.set('media_next', () => {
      throw new Error('busy');
    });
    useNowPlayingStore.setState({ info: { title: 'Song 1', artist: 'Some Artist', playback_status: 'playing', source_app: 'Spotify', source_app_id: 'Spotify.exe', session_key: 'Spotify.exe#1' } as never });
    render(<UpNext />);
    await flush();
    await clickRow(0);
    expect(screen.getByText('Spotify is busy, try in a minute.')).toBeTruthy();
  });

  it('with a Spotify player reported, a refused skip of Spotify\'s own command still reads in Spotify\'s words', async () => {
    const sent = setup(id(501));
    mocks.set('wall2_spotify_next', () => {
      throw new Error('Spotify is busy');
    });
    render(<UpNext />);
    await flush();
    await clickRow(0);
    expect(sent).toEqual([]);
    expect(screen.getByText('Spotify is busy, try in a minute.')).toBeTruthy();
  });

  it('sends nothing and says why when another player is in front', async () => {
    const sent = setup(null);
    playingOn('Edge');
    render(<UpNext />);
    await flush();
    await clickRow(0);
    expect(sent).toEqual([]);
    expect(screen.getByText(UP_NEXT_NONE_LINE)).toBeTruthy();
  });

  it('shows the next three with covers, hides with YouTube Music, and signed out says where to sign in', async () => {
    setup(null);
    const r = render(<UpNext />);
    await flush();
    expect([...document.querySelectorAll('.u-next-t')].map((e) => e.textContent)).toEqual(['Song 2', 'Song 3', 'Song 4']);
    // Song 2 has no cover: a neutral tile, never a gradient.
    expect(document.querySelectorAll('.u-next-row')[0].querySelector('img')).toBeNull();
    await act(async () => useListenSource.getState().setSource('youtube'));
    expect(document.querySelector('.u-next')).toBeNull();
    r.unmount();
    await act(async () => useListenSource.getState().setSource('spotify'));
    useSpotifyStatus.setState({ status: { setup: true, signedIn: false, reason: null } });
    render(<UpNext />);
    await flush();
    expect(screen.getByText('Sign in to Spotify in Tools to see what is next')).toBeTruthy();
  });
});

describe('polling stops when nobody can see it', () => {
  const hidden = (on: boolean) => Object.defineProperty(document, 'hidden', { configurable: true, get: () => on });
  afterEach(() => hidden(false));

  it('Up next reads no queue while the page is hidden, and starts when it shows', async () => {
    signedIn();
    const reads = vi.fn(() => ({ current: track(1), next: [track(2)] }));
    mocks.set('wall2_spotify_queue', reads);
    hidden(true);
    render(<UpNext />);
    await flush(60_000);
    expect(reads).not.toHaveBeenCalled();
    hidden(false);
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await flush();
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('the status poll stops while hidden', async () => {
    const reads = vi.fn(() => ({ setup: true, signedIn: true, reason: null }));
    mocks.set('wall2_spotify_status', reads);
    function Poll() {
      useSpotifyStatusPoll();
      return null;
    }
    render(<Poll />);
    await flush();
    expect(reads).toHaveBeenCalledTimes(1);
    hidden(true);
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await flush(180_000);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('nothing of Spotify is read while Unwind shows Watch', async () => {
    const reads: string[] = [];
    for (const c of ['wall2_spotify_status', 'wall2_spotify_queue', 'wall2_spotify_playlists', 'wall2_spotify_playback']) mocks.set(c, () => void reads.push(c));
    mocks.set('get_now_playing', () => null);
    useWatchStore.setState({ tab: 'watch' });
    try {
      render(<Unwind />);
      await flush(120_000);
      expect(reads).toEqual([]);
    } finally {
      useWatchStore.setState({ tab: 'listen' });
    }
  });
});

describe('the card and the work layer', () => {
  it('the pointer in the card marks it at once (ptr), and taking it out clears the mark', async () => {
    signedIn();
    mocks.set('wall2_spotify_playlists', () => [item(1)]);
    render(<SpotifyCard />);
    await flush();
    const card = document.querySelector('.sp-card') as HTMLElement;
    expect(card.classList.contains('ptr')).toBe(false);
    fireEvent.pointerEnter(card);
    expect(card.classList.contains('ptr')).toBe(true);
    expect(card.classList.contains('tall')).toBe(false);
    fireEvent.pointerLeave(card);
    expect(card.classList.contains('ptr')).toBe(false);
  });
  it('the card marks its own close (settle) for 400 ms after it was tall, and focus on the keys row moves into the card', async () => {
    signedIn();
    mocks.set('wall2_spotify_playlists', () => [item(1)]);
    render(
      <div>
        <div className="u-keys">
          <button type="button">Key</button>
        </div>
        <SpotifyCard />
      </div>,
    );
    await flush();
    const card = document.querySelector('.sp-card') as HTMLElement;
    const key = document.querySelector('.u-keys button') as HTMLButtonElement;
    key.focus();
    expect(document.activeElement).toBe(key);
    fireEvent.pointerEnter(card);
    await flush();
    // A pass over the card leaves focus where it was; only the card taking the space moves it.
    expect(document.activeElement).toBe(key);
    await flush(1000);
    expect(card.classList.contains('tall')).toBe(true);
    expect(card.contains(document.activeElement)).toBe(true);
    expect(card.classList.contains('settle')).toBe(false);
    (document.activeElement as HTMLElement).blur();
    fireEvent.pointerLeave(card);
    await flush(600);
    expect(card.classList.contains('tall')).toBe(false);
    expect(card.classList.contains('settle')).toBe(true);
    await flush(401);
    expect(card.classList.contains('settle')).toBe(false);
  });
  it('while a keys row menu holds the timeline, the pointer in the card neither marks it nor opens it', async () => {
    signedIn();
    mocks.set('wall2_spotify_playlists', () => [item(1)]);
    useWorkLayerStore.setState({ held: true });
    try {
      render(<SpotifyCard />);
      await flush();
      const card = document.querySelector('.sp-card') as HTMLElement;
      fireEvent.pointerEnter(card);
      await flush(1000);
      expect(card.classList.contains('ptr')).toBe(false);
      expect(card.classList.contains('tall')).toBe(false);
    } finally {
      useWorkLayerStore.setState({ held: false });
    }
  });
});
