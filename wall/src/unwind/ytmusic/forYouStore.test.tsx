import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetNowPlaying } from '../../music/store';
import type { YoutubeStatus, YtDetail, YtMoodAnswer, YtPage, YtPlayed, YtPlaylist } from '../../music/youtube';
import { usePlaceStore } from '../../state/places';
import { HoverTipLayer, hideTip } from '../../ui/HoverTip';
import { resetLastPlayed } from '../lastPlayed';
import { resetListenSource } from '../spotify/model';
import { resetSpotifyStatus } from '../spotify/status';
import { playerLink } from '../watch/PlayerFrame';
import { resetWatch, useWatchStore } from '../watch/store';
import { MOODS, MOOD_TIP, SHELF, SHELF_TALL } from './ForYou';
import { DEFAULT_MOOD, FIRST, MOOD_KEEP_MS, afterPlay, loadForYou, moodBudgetLine, pickMood, useForYou, useMoods, whenWords } from './forYouStore';
import { resetQueue, useYtQueue } from './queue';
import { resetYoutubeStatus } from './status';
import { resetLibrary } from './store';
import { YtMusicSide } from './YtMusicSide';

vi.setConfig({ testTimeout: 20_000 });

const NOW = new Date('2026-11-14T22:30:00-08:00');
const id = (n: number) => `vid${String(n).padStart(8, '0')}`;
const signedIn: YoutubeStatus = { setup: true, signedIn: true, reason: null, searchesLeft: 100 };
const page = <T,>(items: T[]): YtPage<T> => ({ items, next: null });
const playlist = (n: number): YtPlaylist => ({ id: `PLtest${n}`, title: `Mix ${n}`, count: 6, thumb: null });
const nowS = () => Math.floor(NOW.getTime() / 1000);
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const noted: string[] = [];
const asked: string[][] = [];

/** `count` plays, newest first, a day apart; `gone` ids have no details (YouTube no longer answers for them). */
function serve(count: number, gone: number[] = [], closedByUser = true) {
  // The tab opens on Focus by default; most tests are about something else, so they start with that chip closed.
  useMoods.setState({ closedByUser });
  const record: YtPlayed[] = Array.from({ length: count }, (_, i) => ({ id: id(i), at: nowS() - i * 86400 }));
  mocks.set('wall2_youtube_status', () => signedIn);
  mocks.set('wall2_youtube_playlists', () => page([playlist(1)]));
  mocks.set('wall2_youtube_liked', () => page([]));
  mocks.set('wall2_youtube_played', () => record);
  mocks.set('wall2_youtube_videos', (args) => {
    const ids = (args?.ids as string[]) ?? [];
    asked.push(ids);
    return ids.filter((x) => !gone.some((g) => id(g) === x)).map((x): YtDetail => ({ id: x, title: `Played ${Number(x.slice(3))}`, channel: 'Some Channel', seconds: 200 }));
  });
  mocks.set('wall2_youtube_note_play', (args) => void noted.push(args?.id as string));
}

async function openForYou(tall = false) {
  render(
    <>
      <YtMusicSide tall={tall} remote={null} />
      <HoverTipLayer />
    </>,
  );
  await flush(10);
  fireEvent.click(screen.getByRole('tab', { name: 'For you' }));
  await flush(10);
  await flush(10);
}
const tiles = () => [...document.querySelectorAll<HTMLButtonElement>('.yt-foryou .yt-tile')];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  noted.length = 0;
  asked.length = 0;
  resetWatch();
  resetQueue();
  resetLibrary();
  resetListenSource();
  resetSpotifyStatus();
  resetYoutubeStatus();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  playerLink.send = () => true;
  mocks.set('get_now_playing', () => null);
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
  localStorage.clear();
});

describe('the For you tab', () => {
  it('is the first tab, then Music, Playlists and Liked, and shows the eight mood chips', async () => {
    serve(6);
    await openForYou();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['For you', 'Music', 'Playlists', 'Liked', 'Up next']);
    expect(screen.getByRole('tab', { name: 'For you' }).getAttribute('aria-selected')).toBe('true');
    expect([...document.querySelectorAll('.yt-chip')].map((c) => c.textContent)).toEqual([...MOODS]);
    expect(MOODS).toHaveLength(8);
    // The chips work, so the keyboard reaches them and each says what a click does.
    expect([...document.querySelectorAll('.yt-chip')].every((c) => c.getAttribute('tabindex') !== '-1' && c.getAttribute('aria-disabled') === null)).toBe(true);
  });

  describe('the mood chips', () => {
    const chip = (m: string) => screen.getByRole('button', { name: m });
    const moodVideos = (n: number): YtMoodAnswer['items'] => Array.from({ length: n }, (_, i) => ({ id: id(500 + i), title: `Mood song ${i}`, channel: 'Some Channel', seconds: 180, thumb: null, playable: 'yes' as const }));
    const asks: string[] = [];
    function serveMoods(answer: (mood: string) => YtMoodAnswer | Error) {
      serve(3);
      asks.length = 0;
      mocks.set('wall2_youtube_mood', (args) => {
        const mood = String(args?.mood);
        asks.push(mood);
        const a = answer(mood);
        if (a instanceof Error) throw a;
        return a;
      });
    }

    it('shows what a click does in the tip', async () => {
      serveMoods(() => ({ items: [], cached: false, searchesLeft: 10, backAt: null }));
      await openForYou();
      fireEvent.mouseEnter(chip('Focus'));
      await flush(700);
      expect(document.body.textContent).toContain(MOOD_TIP);
      expect(MOOD_TIP).not.toMatch(/later update/);
    });

    it('a click shows that mood as a shelf in the same tile grid, and a second click closes it', async () => {
      serveMoods(() => ({ items: moodVideos(6), cached: false, searchesLeft: 9, backAt: null }));
      await openForYou();
      fireEvent.click(chip('Focus'));
      await flush(10);
      expect(asks).toEqual(['Focus']);
      const shelf = document.querySelector('section[aria-label="Focus"]');
      expect(shelf).toBeTruthy();
      expect([...shelf!.querySelectorAll('.yt-tile .sp-tname2')].map((t) => t.textContent)).toEqual(['Mood song 0', 'Mood song 1', 'Mood song 2', 'Mood song 3']);
      expect(chip('Focus').getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(shelf!.querySelector('.yt-seeall')!);
      expect(shelf!.querySelectorAll('.yt-tile')).toHaveLength(6);
      fireEvent.click(chip('Focus'));
      expect(document.querySelector('section[aria-label="Focus"]')).toBeNull();
      // Opening it again asks nothing more: the answer is kept for the session.
      fireEvent.click(chip('Focus'));
      await flush(10);
      expect(asks).toEqual(['Focus']);
      expect(document.querySelector('section[aria-label="Focus"]')).toBeTruthy();
    });

    it('a kept mood (Rust says cached) shows its videos the same way', async () => {
      serveMoods(() => ({ items: moodVideos(2), cached: true, searchesLeft: 4, backAt: null }));
      await openForYou();
      fireEvent.click(chip('Sleep'));
      await flush(10);
      expect(document.querySelectorAll('section[aria-label="Sleep"] .yt-tile')).toHaveLength(2);
    });

    it('with the budget spent and the mood not kept, the chip shelf says which day it comes back', async () => {
      const back = Math.floor(new Date('2026-11-17T12:00:00-08:00').getTime() / 1000);
      serveMoods(() => ({ items: [], cached: false, searchesLeft: 0, backAt: back }));
      await openForYou();
      fireEvent.click(chip('Party'));
      await flush(10);
      expect(document.querySelector('section[aria-label="Party"] .yt-tile')).toBeNull();
      expect(document.querySelector('section[aria-label="Party"] .yt-state')?.textContent).toBe(moodBudgetLine(back));
      expect(moodBudgetLine(back)).toMatch(/^Out of mood searches this week\. Back on (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\.$/);
    });

    it('a failed search shows the usual YouTube line with Retry, and Retry asks again', async () => {
      let n = 0;
      serveMoods(() => (n++ === 0 ? new Error('quota') : { items: moodVideos(1), cached: false, searchesLeft: 8, backAt: null }));
      await openForYou();
      fireEvent.click(chip('Chill'));
      await flush(10);
      expect(screen.getByText('Searches are used up until midnight Pacific.')).toBeTruthy();
      expect(document.querySelector('section[aria-label="Chill"] .sp-btn')).toBeNull();
      n = 0;
      serveMoods(() => new Error('down'));
      fireEvent.click(chip('Relax'));
      await flush(10);
      mocks.set('wall2_youtube_mood', () => ({ items: moodVideos(1), cached: false, searchesLeft: 8, backAt: null }));
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await flush(10);
      expect(document.querySelectorAll('section[aria-label="Relax"] .yt-tile')).toHaveLength(1);
    });

    it('reuses an answer for 7 days only, then asks Rust again', async () => {
      serveMoods(() => ({ items: moodVideos(2), cached: false, searchesLeft: 9, backAt: null }));
      await openForYou();
      await act(async () => { await pickMood('Focus'); });
      await act(async () => { await pickMood('Focus'); });
      await act(async () => { await pickMood('Focus'); });
      expect(asks).toEqual(['Focus']);
      await flush(MOOD_KEEP_MS - 1000);
      await act(async () => { await pickMood('Focus'); await pickMood('Focus'); });
      expect(asks).toEqual(['Focus']);
      await flush(2000);
      await act(async () => { await pickMood('Focus'); await pickMood('Focus'); await pickMood('Focus'); });
      expect(asks).toEqual(['Focus', 'Focus']);
    });

    it('a spent shelf asks Rust again once its back-at time has come', async () => {
      const back = nowS() + 3600;
      serveMoods(() => ({ items: [], cached: false, searchesLeft: 0, backAt: back }));
      await openForYou();
      await act(async () => { await pickMood('Party'); await pickMood('Party'); await pickMood('Party'); });
      expect(asks).toEqual(['Party']);
      await flush(3_599_000);
      await act(async () => { await pickMood('Party'); await pickMood('Party'); });
      expect(asks).toEqual(['Party']);
      await flush(2000);
      await act(async () => { await pickMood('Party'); await pickMood('Party'); await pickMood('Party'); });
      expect(asks).toEqual(['Party', 'Party']);
    });

    it('a second click on an open chip closes it even when the shelf failed', async () => {
      serveMoods(() => new Error('down'));
      await openForYou();
      fireEvent.click(chip('Chill'));
      await flush(10);
      expect(useMoods.getState().byMood.Chill?.problem).toBeTruthy();
      fireEvent.click(chip('Chill'));
      await flush(10);
      expect(useMoods.getState().open).toBeNull();
      expect(document.querySelector('section[aria-label="Chill"]')).toBeNull();
      expect(asks).toEqual(['Chill']);
    });

    it('says Back later today when the back-at time is today', () => {
      const today = Math.floor(Date.now() / 1000) + 600;
      expect(moodBudgetLine(today)).toBe('Out of mood searches this week. Back later today.');
      expect(moodBudgetLine(today + 3 * 86400)).toMatch(/Back on [A-Z][a-z]+day\.$/);
    });

    it('a tile plays that video on the wall', async () => {
      serveMoods(() => ({ items: moodVideos(3), cached: false, searchesLeft: 9, backAt: null }));
      await openForYou();
      fireEvent.click(chip('Workout'));
      await flush(10);
      fireEvent.click(document.querySelectorAll<HTMLButtonElement>('section[aria-label="Workout"] .yt-tile')[1]);
      await flush(10);
      expect(useYtQueue.getState().entries[useYtQueue.getState().pos]?.id).toBe(id(501));
    });
  });

  describe('the default mood', () => {
    const chip = (m: string) => screen.getByRole('button', { name: m });
    const items = (n: number): YtMoodAnswer['items'] => Array.from({ length: n }, (_, i) => ({ id: id(700 + i), title: `Focus song ${i}`, channel: 'Some Channel', seconds: 180, thumb: null, playable: 'yes' as const }));
    const asks: string[] = [];
    function serveDefault(answer: () => YtMoodAnswer) {
      serve(3, [], false);
      asks.length = 0;
      mocks.set('wall2_youtube_mood', (args) => {
        asks.push(String(args?.mood));
        return answer();
      });
    }
    const ok = (): YtMoodAnswer => ({ items: items(5), cached: false, searchesLeft: 9, backAt: null });

    it('is Focus, and the tab opens it on first show with one search', async () => {
      expect(DEFAULT_MOOD).toBe('Focus');
      serveDefault(ok);
      await openForYou();
      expect(asks).toEqual(['Focus']);
      expect(chip('Focus').getAttribute('aria-pressed')).toBe('true');
      expect(document.querySelectorAll('section[aria-label="Focus"] .yt-tile')).toHaveLength(SHELF);
      expect(document.querySelector('section[aria-label="Played on the wall"]')).toBeTruthy();
    });

    it('a Focus shelf the page already holds from this week asks nothing', async () => {
      serveDefault(ok);
      useMoods.setState({ byMood: { Focus: { loading: false, rows: items(5).map((v) => ({ ...v })), problem: null, backAt: null, cached: true, fetchedAt: Date.now() } } });
      await openForYou();
      expect(asks).toEqual([]);
      expect(document.querySelectorAll('section[aria-label="Focus"] .yt-tile')).toHaveLength(SHELF);
    });

    it('a Focus shelf Rust kept from this week is asked once and served from its weekly cache', async () => {
      serveDefault(() => ({ items: items(5), cached: true, searchesLeft: 4, backAt: null }));
      await openForYou();
      expect(asks).toEqual(['Focus']);
      expect(useMoods.getState().byMood.Focus?.cached).toBe(true);
      expect(document.querySelectorAll('section[aria-label="Focus"] .yt-tile')).toHaveLength(SHELF);
    });

    it('a closed Focus stays closed after a sign-out and back in', async () => {
      serveDefault(ok);
      await openForYou();
      fireEvent.click(chip('Focus'));
      await flush(10);
      cleanup();
      resetLibrary();
      await openForYou();
      expect(useMoods.getState().open).toBeNull();
      expect(asks).toEqual(['Focus']);
    });

    it('closing the chip keeps it closed when the tab is shown again', async () => {
      serveDefault(ok);
      await openForYou();
      fireEvent.click(chip('Focus'));
      await flush(10);
      expect(useMoods.getState().open).toBeNull();
      expect(useMoods.getState().closedByUser).toBe(true);
      cleanup();
      await openForYou();
      expect(useMoods.getState().open).toBeNull();
      expect(document.querySelector('section[aria-label="Focus"]')).toBeNull();
      expect(asks).toEqual(['Focus']);
    });

    it('a mood already open is left alone, and another mood still opens with a click', async () => {
      serveDefault(ok);
      await openForYou();
      fireEvent.click(chip('Sleep'));
      await flush(10);
      expect(useMoods.getState().open).toBe('Sleep');
      expect(asks).toEqual(['Focus', 'Sleep']);
      cleanup();
      await openForYou();
      expect(useMoods.getState().open).toBe('Sleep');
      expect(asks).toEqual(['Focus', 'Sleep']);
    });

    it('asks once per mount: a hide and show with no mood open does not ask again', async () => {
      serveDefault(ok);
      await openForYou();
      expect(asks).toEqual(['Focus']);
      // No mood open and not closed by the user, so only the mount guard stops a second ask.
      act(() => useMoods.setState({ open: null, byMood: {}, closedByUser: false }));
      const hidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
      try {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        await flush(10);
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        await flush(10);
      } finally {
        delete (document as { hidden?: boolean }).hidden;
        if (hidden) Object.defineProperty(Document.prototype, 'hidden', hidden);
      }
      expect(asks).toEqual(['Focus']);
    });

    it('a For you mounted while the page is hidden waits, and opens the default once it shows', async () => {
      serveDefault(ok);
      await openForYou();
      fireEvent.click(screen.getByRole('tab', { name: 'Playlists' }));
      await flush(10);
      act(() => useMoods.setState({ open: null, byMood: {}, closedByUser: false }));
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      try {
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        fireEvent.click(screen.getByRole('tab', { name: 'For you' }));
        await flush(10);
        expect(asks).toEqual(['Focus']);
        expect(useMoods.getState().open).toBeNull();
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        await flush(10);
        await flush(10);
        expect(asks).toEqual(['Focus', 'Focus']);
      } finally {
        delete (document as { hidden?: boolean }).hidden;
      }
    });

    it('with the budget spent and Focus not kept, shows the calm budget line, not an error', async () => {
      const back = Math.floor(new Date('2026-11-17T12:00:00-08:00').getTime() / 1000);
      serveDefault(() => ({ items: [], cached: false, searchesLeft: 0, backAt: back }));
      await openForYou();
      expect(document.querySelector('section[aria-label="Focus"] .yt-state')?.textContent).toBe(moodBudgetLine(back));
      expect(document.querySelector('section[aria-label="Focus"] .sp-btn')).toBeNull();
    });
  });

  it('shows the Played on the wall shelf: four tiles with their words for when, and See all', async () => {
    serve(6);
    await openForYou();
    expect(screen.getByText('Played on the wall')).toBeTruthy();
    expect(screen.getByText('last 30 days')).toBeTruthy();
    expect(tiles().map((t) => t.querySelector('.sp-tname2')?.textContent)).toEqual(['Played 0', 'Played 1', 'Played 2', 'Played 3']);
    expect(tiles().map((t) => t.querySelector('.yt-count')?.textContent)).toEqual(['Today', 'Yesterday', '2 days ago', '3 days ago']);
    expect(tiles()).toHaveLength(SHELF);
    expect(screen.getByRole('button', { name: /See all/ })).toBeTruthy();
    // One details call for the newest videos: titles come from there, nothing is stored by the page.
    expect(asked).toHaveLength(1);
    expect(asked[0]).toEqual(Array.from({ length: 6 }, (_, i) => id(i)));
  });

  it('a grown card shows five tiles on each shelf (the grid has five columns), a resting one four', async () => {
    expect(SHELF_TALL).toBe(5);
    serve(8, [], false);
    mocks.set('wall2_youtube_mood', () => ({ items: Array.from({ length: 8 }, (_, i) => ({ id: id(700 + i), title: `Focus song ${i}`, channel: 'Some Channel', seconds: 180, thumb: null, playable: 'yes' as const })), cached: false, searchesLeft: 9, backAt: null }));
    await openForYou(true);
    expect(tiles().filter((t) => t.closest('section[aria-label="Played on the wall"]'))).toHaveLength(5);
    expect(document.querySelectorAll('section[aria-label="Focus"] .yt-tile')).toHaveLength(5);
    cleanup();
    await openForYou(false);
    await flush(10);
    expect(document.querySelectorAll('section[aria-label="Played on the wall"] .yt-tile')).toHaveLength(4);
    expect(document.querySelectorAll('section[aria-label="Focus"] .yt-tile')).toHaveLength(4);
  });

  it('a grown card has no See all for exactly five played, and shows what it has when fewer', async () => {
    serve(5);
    await openForYou(true);
    expect(tiles()).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /See all/ })).toBeNull();
  });

  it('See all shows every video of the record, and Back to the shelf returns to four', async () => {
    serve(30);
    await openForYou();
    expect(asked[0]).toHaveLength(FIRST);
    fireEvent.click(screen.getByRole('button', { name: /See all/ }));
    await flush(10);
    await flush(10);
    expect(tiles()).toHaveLength(30);
    expect(asked.flat()).toHaveLength(30);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the shelf' }));
    expect(tiles()).toHaveLength(SHELF);
  });

  it('has no See all when four or fewer were played, leaves out a video YouTube no longer answers for, and says so when nothing was played', async () => {
    serve(4);
    await openForYou();
    expect(tiles()).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /See all/ })).toBeNull();
    cleanup();
    resetLibrary();
    serve(5, [1]);
    await openForYou();
    expect(tiles().map((t) => t.querySelector('.sp-tname2')?.textContent)).toEqual(['Played 0', 'Played 2', 'Played 3', 'Played 4']);
    cleanup();
    resetLibrary();
    serve(0);
    await openForYou();
    expect(tiles()).toHaveLength(0);
    expect(screen.getByText(/Nothing played here yet/)).toBeTruthy();
    expect(asked).toHaveLength(2);
  });

  it('a tile plays that video on the wall and the ones after it; the play goes in the record once', async () => {
    serve(6);
    await openForYou();
    fireEvent.click(tiles()[1]!);
    await flush(10);
    expect(useWatchStore.getState().playing?.id).toBe(id(1));
    expect(useYtQueue.getState().from).toEqual({ list: 'played' });
    // Only the tiles on the shelf are queued.
    expect(useYtQueue.getState().entries.map((e) => e.id)).toEqual(Array.from({ length: SHELF }, (_, i) => id(i)));
    expect(noted).toEqual([id(1)]);
  });

  it('a failed read shows the line with Retry, and a repeat inside a minute is not read again', async () => {
    serve(6);
    let fail = true;
    mocks.set('wall2_youtube_played', () => {
      if (fail) throw new Error('down');
      return [{ id: id(0), at: nowS() }];
    });
    await openForYou();
    expect(screen.getByText('YouTube is not answering.')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush(10);
    await flush(10);
    expect(tiles()).toHaveLength(1);
    const calls = vi.fn();
    mocks.set('wall2_youtube_played', () => void calls());
    await act(async () => void (await loadForYou()));
    expect(calls).not.toHaveBeenCalled();
    expect(useForYou.getState().rows).toHaveLength(1);
  });
});

describe('the play record', () => {
  it('is written only for a video the wall started: each load of a queue entry notes its id', async () => {
    serve(3);
    await openForYou();
    fireEvent.click(tiles()[0]!);
    await flush(10);
    expect(noted).toEqual([id(0)]);
    // A pin or a Watch play is not the music queue: nothing is noted for it.
    act(() => {
      useWatchStore.getState().playMusic('Ab3dEfGh1jK', 'x');
    });
    expect(noted).toEqual([id(0)]);
  });

  it('reads the record again after a play is written, so Played on the wall shows the video just played', async () => {
    serve(3);
    const record: YtPlayed[] = [{ id: id(0), at: nowS() }];
    mocks.set('wall2_youtube_played', () => record.slice());
    mocks.set('wall2_youtube_note_play', (args) => void record.unshift({ id: args?.id as string, at: nowS() + 1 }));
    await openForYou();
    expect(tiles()).toHaveLength(1);
    act(() => {
      useWatchStore.getState().playMusic(id(0), 'x');
    });
    await act(async () => void (await import('./queue')).playFrom([{ id: id(9), title: 'Nine', channel: 'c', seconds: 100, thumb: null, playable: 'yes' }], 0, { list: 'played' }));
    await flush(10);
    await flush(10);
    expect(tiles().map((t) => t.querySelector('.sp-tname2')?.textContent)).toEqual(['Played 9', 'Played 0']);
  });

  it('a play from See all keeps the long list; the shelf reads again when it is back to four', async () => {
    serve(30);
    let reads = 0;
    const inner = mocks.get('wall2_youtube_played')!;
    mocks.set('wall2_youtube_played', (a) => (reads++, inner(a)));
    await openForYou();
    fireEvent.click(screen.getByRole('button', { name: /See all/ }));
    await flush(10);
    await flush(10);
    expect(tiles()).toHaveLength(30);
    expect(reads).toBe(1);
    fireEvent.click(tiles()[2]!);
    await flush(10);
    await flush(10);
    expect(tiles()).toHaveLength(30);
    expect(reads).toBe(1);
    expect(useForYou.getState().stale).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the shelf' }));
    await flush(10);
    await flush(10);
    expect(reads).toBe(2);
    expect(useForYou.getState().stale).toBe(false);
  });

  it('a play while a read is running makes one more read when that one settles', async () => {
    serve(3);
    let reads = 0;
    let release: (() => void) | null = null;
    const inner = mocks.get('wall2_youtube_played')!;
    mocks.set('wall2_youtube_played', async (a) => {
      reads++;
      if (reads === 2) await new Promise<void>((r) => (release = r));
      return inner(a);
    });
    await openForYou();
    expect(reads).toBe(1);
    void loadForYou(true);
    await flush(10);
    expect(reads).toBe(2);
    afterPlay();
    afterPlay();
    await flush(10);
    expect(reads).toBe(2);
    await act(async () => release?.());
    await flush(10);
    await flush(10);
    expect(reads).toBe(3);
  });

  it('a play while the tab is hidden makes no read; the next show reads it', async () => {
    serve(3);
    let reads = 0;
    const inner = mocks.get('wall2_youtube_played')!;
    mocks.set('wall2_youtube_played', (a) => (reads++, inner(a)));
    await openForYou();
    expect(reads).toBe(1);
    fireEvent.click(screen.getByRole('tab', { name: 'Playlists' }));
    await flush(10);
    afterPlay();
    await flush(10);
    expect(reads).toBe(1);
    expect(useForYou.getState().stale).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: 'For you' }));
    await flush(10);
    await flush(10);
    expect(reads).toBe(2);
    expect(useForYou.getState().stale).toBe(false);
  });

  it('whenWords reads days back: Today, Yesterday, N days ago, Last week, N weeks ago, Last month', () => {
    const at = (days: number) => nowS() - days * 86400 - 60;
    const now = NOW.getTime();
    expect([0, 1, 2, 6, 7, 13, 14, 21, 29, 30].map((d) => whenWords(at(d), now))).toEqual(['Today', 'Yesterday', '2 days ago', '6 days ago', 'Last week', 'Last week', '2 weeks ago', '3 weeks ago', '4 weeks ago', 'Last month']);
    expect(whenWords(undefined, now)).toBe('');
  });
});
