import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtPage, YtVideo } from '../../music/youtube';
import { playerLink } from '../watch/PlayerFrame';
import { resetWatch, useWatchStore } from '../watch/store';
import { FIVE_LINE, LOAD_GAP_MS, MAX_QUEUED, jump, listIsOn, musicView, next, playAgain, playAll, playFrom, queueList, queuedAfter, queuedState, removeQueued, resetQueue, segOf, upcomingGroups, useYtQueue, type QueueFrom } from './queue';
import { libraryMounted, libraryVisible, resetLibrary, useYtLibrary } from './store';

vi.setConfig({ testTimeout: 20_000 });

const id = (n: number) => `vid${String(n).padStart(8, '0')}`;
const vid = (n: number): YtVideo => ({ id: id(n), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 200, thumb: null, playable: 'yes' });
const span = (from: number, n: number) => Array.from({ length: n }, (_, i) => vid(from + i));
const A: QueueFrom = { list: 'songs', playlistId: 'PLlistA000000' };
const B: QueueFrom = { list: 'songs', playlistId: 'PLlistB000000' };
const C: QueueFrom = { list: 'songs', playlistId: 'PLlistC000000' };
const facts = (title: string, more: Partial<{ next: string | null; pages: number; count: number | null }> = {}) => ({ title, thumb: null, count: 75, next: null, pages: 1, ...more });

const w = () => useWatchStore.getState();
const q = () => useYtQueue.getState();
const nowId = () => w().playing?.id ?? null;
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const end = async () => {
  await flush(LOAD_GAP_MS);
  w().setReport({ started: true, time: 3 });
  w().setReport({ ended: true });
  await flush(LOAD_GAP_MS);
};
const realSend = playerLink.send;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-14T22:30:00-08:00'));
  localStorage.clear();
  resetWatch();
  resetQueue();
  resetLibrary();
  playerLink.send = () => true;
});
afterEach(() => {
  playerLink.send = realSend;
  vi.useRealTimers();
  mocks.clear();
  resetQueue();
  resetLibrary();
});

describe('Queue', () => {
  it('plays the list when nothing is in Up next', async () => {
    expect(queueList(span(0, 3), A, facts('A'))).toBe('played');
    await flush(0);
    expect(nowId()).toBe(id(0));
    expect(q().segments).toEqual([]);
  });

  it('lines a list up after the one now on, in its order, and says so in Up next', async () => {
    playFrom(span(0, 3), 0, A);
    await flush(0);
    expect(queueList(span(100, 4), B, facts('List B', { count: 4 }))).toBe('queued');
    expect(nowId()).toBe(id(0));
    expect(q().entries.map((e) => e.id)).toEqual([...span(0, 3), ...span(100, 4)].map((v) => v.id));
    const groups = upcomingGroups(q());
    expect(groups.map((g) => [g.seg?.title ?? null, g.rows.length])).toEqual([
      [null, 2],
      ['List B', 4],
    ]);
    expect(queuedState(q(), B)).toBe('queued');
    expect(queuedState(q(), A)).toBe('now');
    expect(queueList(span(100, 4), B, facts('List B'))).toBe('already');
    // The place and count are within the list now on.
    expect(musicView({ ...w(), playing: w().playing, source: 'music' }, q())?.count).toBe(3);
  });

  it('crosses into the queued list when the last song ends, and the next list is the one now on', async () => {
    playFrom(span(0, 2), 1, A);
    queueList(span(100, 3), B, facts('List B'));
    await end();
    expect(nowId()).toBe(id(100));
    expect(q().from).toEqual(B);
    expect(segOf(q().entries[q().pos])).toBe(q().seg);
    expect(queuedAfter(q())).toEqual([]);
    expect(musicView({ ...w(), source: 'music' }, q())).toMatchObject({ place: 1, count: 3 });
  });

  it('crosses on an error too, and five in a row stop across lists', async () => {
    playFrom(span(0, 2), 0, A);
    queueList(span(100, 6), B, facts('List B'));
    for (let n = 0; n < 4; n += 1) {
      await flush(LOAD_GAP_MS);
      w().setReport({ error: 101 });
    }
    await flush(LOAD_GAP_MS);
    expect(q().from).toEqual(B);
    w().setReport({ error: 101 });
    expect(w().playing).toBeNull();
    expect(q().note).toBe(FIVE_LINE);
  });

  it('starts the queued list at once when the last song had already ended', async () => {
    playFrom(span(0, 1), 0, A);
    await end();
    expect(w().report.ended).toBe(true);
    queueList(span(100, 2), B, facts('List B'));
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(100));
  });

  it('only lines it up when the queue was stopped', async () => {
    playFrom(span(0, 2), 0, A);
    await flush(0);
    w().stop();
    queueList(span(100, 2), B, facts('List B'));
    await flush(LOAD_GAP_MS * 2);
    expect(w().playing).toBeNull();
    expect(queuedAfter(q()).map((s) => s.title)).toEqual(['List B']);
  });

  it('holds at most ten lists', async () => {
    playFrom(span(0, 2), 0, A);
    for (let n = 0; n < MAX_QUEUED; n += 1) expect(queueList(span(1000 + n * 10, 2), { list: 'songs', playlistId: `PLmany${String(n).padStart(8, '0')}` }, facts(`L${n}`))).toBe('queued');
    expect(queueList(span(100, 2), B, facts('List B'))).toBe('full');
    expect(queueList([], C, facts('Empty'))).toBe('none');
  });

  it('takes a queued list out of Up next, entries and all', async () => {
    playFrom(span(0, 2), 0, A);
    queueList(span(100, 2), B, facts('List B'));
    queueList(span(200, 2), C, facts('List C'));
    const key = queuedAfter(q())[0]!.key;
    removeQueued(key);
    expect(queuedAfter(q()).map((s) => s.title)).toEqual(['List C']);
    expect(q().entries.some((e) => e.id === id(100))).toBe(false);
  });

  it('Play on a new list keeps the queued lists after it and drops a queued copy of that list', async () => {
    playFrom(span(0, 2), 0, A);
    queueList(span(100, 2), B, facts('List B'));
    queueList(span(200, 2), C, facts('List C'));
    playAll(span(100, 2), false, B);
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(100));
    expect(queuedAfter(q()).map((s) => s.title)).toEqual(['List C']);
    expect(q().entries.map((e) => e.id)).toEqual([id(100), id(101), id(200), id(201)]);
  });

  it('a jump into a queued list makes it the one now on; the lists between are history', async () => {
    playFrom(span(0, 2), 0, A);
    queueList(span(100, 2), B, facts('List B'));
    queueList(span(200, 2), C, facts('List C'));
    jump(q().entries.findIndex((e) => e.id === id(200)));
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(200));
    expect(q().from).toEqual(C);
    expect(q().note).toBeNull();
    expect(upcomingGroups(q()).length).toBe(1);
    // Back into the first list: its own facts come back.
    playAgain();
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(200));
    jump(0);
    await flush(LOAD_GAP_MS);
    expect(q().from).toEqual(A);
  });

  it('says it skipped a queued list none of whose songs plays', async () => {
    playFrom(span(0, 1), 0, A);
    queueList(span(100, 1), B, facts('List B'));
    queueList(span(200, 1), C, facts('List C'));
    useYtQueue.setState({ failed: new Map([[id(100), 'embed']]) });
    await flush(LOAD_GAP_MS);
    next();
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(200));
    expect(q().note).toBe('Skipped List B: nothing in it plays here.');
  });
});

describe('a queued list grows', () => {
  const page = (from: number, count: number, nextToken: string | null): YtPage<YtVideo> => ({ items: span(from, count), next: nextToken });

  it('through its own reader with the last token it holds once it plays and is not open, spliced after its own rows', async () => {
    const tokens: unknown[] = [];
    mocks.set('wall2_youtube_items', (a) => {
      tokens.push([a?.playlistId, a?.pageToken]);
      return page(150, 50, null);
    });
    const unmount = libraryMounted();
    libraryVisible(true);
    playFrom(span(0, 1), 0, A);
    queueList(span(100, 50), B, facts('List B', { next: 'p50' }));
    queueList(span(300, 2), C, facts('List C'));
    await end();
    expect(q().from).toEqual(B);
    jump(q().entries.findIndex((e) => e.id === id(145)));
    await flush(LOAD_GAP_MS);
    await flush(0);
    expect(tokens).toEqual([['PLlistB000000', 'p50']]);
    const ids = q().entries.map((e) => e.id);
    expect(ids.indexOf(id(199))).toBeLessThan(ids.indexOf(id(300)));
    expect(ids.indexOf(id(150))).toBe(ids.indexOf(id(149)) + 1);
    expect(q().entries.find((e) => e.id === id(150))!.at).toBe(50);
    unmount();
  });

  it('reads nothing while it waits in Up next, and an answer for a list taken out is dropped', async () => {
    let answer: (p: YtPage<YtVideo>) => void = () => undefined;
    const calls: unknown[] = [];
    mocks.set('wall2_youtube_items', (a) => {
      calls.push(a);
      return new Promise<YtPage<YtVideo>>((r) => (answer = r));
    });
    const unmount = libraryMounted();
    libraryVisible(true);
    playFrom(span(0, 1), 0, A);
    queueList(span(100, 8), B, facts('List B', { next: 'p8' }));
    await flush(LOAD_GAP_MS);
    expect(calls).toEqual([]);
    await end();
    expect(calls.length).toBe(1);
    resetQueue();
    answer(page(108, 10, null));
    await flush(0);
    expect(q().entries).toEqual([]);
    unmount();
  });

  it('through the library while that list is open', async () => {
    const unmount = libraryMounted();
    libraryVisible(true);
    playFrom(span(0, 1), 0, A);
    queueList(span(100, 20), B, facts('List B', { next: 'p20' }));
    queueList(span(300, 2), C, facts('List C'));
    useYtLibrary.setState({ opened: { id: 'PLlistB000000', title: 'List B', count: 75, thumb: null }, songs: { items: span(100, 20), next: 'p20', pages: 1, loading: false, loaded: true, problem: null, failed: null, failedFresh: false, readAt: Date.now() } });
    await end();
    useYtLibrary.setState({ songs: { ...useYtLibrary.getState().songs, items: span(100, 30), next: null, pages: 2 } });
    await flush(0);
    const ids = q().entries.map((e) => e.id);
    expect(ids.indexOf(id(129))).toBeGreaterThan(0);
    expect(ids.indexOf(id(129))).toBeLessThan(ids.indexOf(id(300)));
    unmount();
  });
});

describe('round 1 review fixes', () => {
  const songsOf = (items: YtVideo[], nextToken: string | null, pages = 1, loading = false) => ({ items, next: nextToken, pages, loading, loaded: true, problem: null, failed: null, failedFresh: false, readAt: Date.now() });
  const opened = (playlistId: string) => ({ id: playlistId, title: 'A list', count: 400, thumb: null });
  /** Pages of 50 by token: list A holds ids 0 up, list B ids 1000 up, each `total` rows long. */
  const serveLists = (total: number) => {
    const asked: [unknown, unknown][] = [];
    mocks.set('wall2_youtube_items', (a) => {
      asked.push([a?.playlistId, a?.pageToken]);
      const start = typeof a?.pageToken === 'string' ? Number(a.pageToken.slice(1)) : 0;
      const end = Math.min(total, start + 50);
      const base = a?.playlistId === B.playlistId ? 1000 : 0;
      return { items: span(base + start, end - start), next: end < total ? `p${end}` : null } satisfies YtPage<YtVideo>;
    });
    return asked;
  };

  it('a queued list grown through the library reads on from the library\'s last page once it is closed, not from its first token', async () => {
    const asked = serveLists(300);
    const unmount = libraryMounted();
    libraryVisible(true);
    playFrom(span(0, 1), 0, A);
    useYtLibrary.setState({ opened: opened(B.playlistId), songs: songsOf(span(1000, 50), 'p50') });
    queueList(span(1000, 50), B, facts('List B', { next: 'p50' }));
    queueList(span(300, 2), C, facts('List C'));
    await end();
    expect(q().from).toEqual(B);
    // The library reads B's second page while B plays.
    useYtLibrary.setState({ songs: songsOf(span(1000, 100), 'p100', 2) });
    await flush(0);
    expect(q().readTo).toBe(100);
    // On to C, then B's view closes, then back to B's last song.
    jump(q().entries.findIndex((e) => e.id === id(300)));
    await flush(LOAD_GAP_MS);
    useYtLibrary.setState({ opened: null });
    await flush(0);
    jump(q().entries.findIndex((e) => e.id === id(1099)));
    await flush(LOAD_GAP_MS);
    await flush(0);
    expect(asked[0]).toEqual([B.playlistId, 'p100']);
    expect(asked.some(([, t]) => t === 'p50')).toBe(false);
    const ids = q().entries.map((e) => e.id);
    expect(q().entries.find((e) => e.id === id(1100))!.at).toBe(100);
    expect(ids.indexOf(id(1100))).toBe(ids.indexOf(id(1099)) + 1);
    expect(ids.indexOf(id(1149))).toBeLessThan(ids.indexOf(id(300)));
    // Next from B's last song stays in B.
    jump(ids.indexOf(id(1099)));
    await flush(LOAD_GAP_MS);
    next();
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(1100));
    unmount();
  });

  it('queueing another list keeps the first list reading on its own once the library shows the other one', async () => {
    const asked = serveLists(150);
    const unmount = libraryMounted();
    libraryVisible(true);
    // A is open and read to 50; its next read is held (loading) so only the queue's own reader reads it later.
    useYtLibrary.setState({ opened: opened(A.playlistId), songs: songsOf(span(0, 50), 'p50', 1, true) });
    playFrom(span(0, 50), 0, A);
    await flush(0);
    useYtLibrary.setState({ opened: opened(B.playlistId), songs: songsOf(span(1000, 3), null) });
    queueList(span(1000, 3), B, facts('List B'));
    jump(45);
    await flush(LOAD_GAP_MS);
    await flush(0);
    await flush(0);
    expect(asked).toEqual([[A.playlistId, 'p50']]);
    expect(q().entries.find((e) => e.id === id(50))!.at).toBe(50);
    // Near the end of what it holds again, it reads the next page with the token that page handed out.
    jump(q().entries.findIndex((e) => e.id === id(95)));
    await flush(LOAD_GAP_MS);
    await flush(0);
    expect(asked).toEqual([
      [A.playlistId, 'p50'],
      [A.playlistId, 'p100'],
    ]);
    const ids = q().entries.map((e) => e.id);
    expect(ids.indexOf(id(149))).toBeGreaterThan(0);
    expect(ids.indexOf(id(149))).toBeLessThan(ids.indexOf(id(1000)));
    unmount();
  });

  it('removing the queued list a waiting load points into goes on to the next list, not a stall', async () => {
    playFrom(span(0, 1), 0, A);
    queueList(span(100, 2), B, facts('List B'));
    queueList(span(200, 2), C, facts('List C'));
    // The song ends inside the load gap: the load of B's first song waits.
    w().setReport({ started: true, time: 3 });
    w().setReport({ ended: true });
    removeQueued(queuedAfter(q())[0]!.key);
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(200));
  });

  it('removing a queued list before the one a waiting load points at keeps that load on its song', async () => {
    playFrom(span(0, 1), 0, A);
    queueList(span(100, 2), B, facts('List B'));
    queueList(span(200, 2), C, facts('List C'));
    jump(q().entries.findIndex((e) => e.id === id(201)));
    removeQueued(queuedAfter(q())[0]!.key);
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(201));
  });

  it('a list ended on its last loaded row still counts as on while it has pages unread', async () => {
    // The list's own reader is still waiting for its next page, so that page stays unread.
    mocks.set('wall2_youtube_items', () => new Promise(() => {}));
    const unmount = libraryMounted();
    libraryVisible(true);
    playFrom(span(0, 1), 0, A);
    queueList(span(100, 2), B, facts('List B', { next: 'CAUQAA', pages: 1 }));
    jump(q().entries.findIndex((e) => e.id === id(101)));
    await flush(LOAD_GAP_MS);
    expect(q().seg).not.toBe(0);
    expect(listIsOn(q(), true, true)).toBe(true);
    queueList(span(200, 2), C, facts('List C'));
    jump(q().entries.findIndex((e) => e.id === id(201)));
    await flush(LOAD_GAP_MS);
    expect(listIsOn(q(), true, true)).toBe(false);
    unmount();
  });

  it('a list a play started with nothing queued after it, ended on its last row with a token held, can be queued again', async () => {
    mocks.set('wall2_youtube_items', () => new Promise(() => {}));
    // The library holds the list with a page left; the play takes its token, then the library moves to another list.
    useYtLibrary.setState({ opened: { id: A.playlistId, title: 'A', count: 400, thumb: null }, songs: { items: span(0, 2), next: 'CAUQAA', pages: 1, loading: false, loaded: true, problem: null, failed: null, failedFresh: false, readAt: Date.now() } });
    playFrom(span(0, 2), 0, A);
    await flush(0);
    useYtLibrary.setState({ opened: null });
    // Nothing is queued after it, so it never reads on: the token it holds is not a reason to count it as on.
    useYtQueue.setState({ pos: 1 });
    expect(listIsOn(q(), true, true)).toBe(false);
    expect(queueList(span(0, 2), A, facts('A'))).not.toBe('already');
  });

  it('a queued list that reached the page limit with a token left, ended on its last row, can be queued again', async () => {
    mocks.set('wall2_youtube_items', () => new Promise(() => {}));
    playFrom(span(0, 1), 0, A);
    queueList(span(100, 2), B, facts('List B', { next: 'CAUQAA', pages: 40 }));
    jump(q().entries.findIndex((e) => e.id === id(101)));
    await flush(LOAD_GAP_MS);
    expect(listIsOn(q(), true, true)).toBe(false);
    expect(queuedState(q(), B, listIsOn(q(), true, true))).toBeNull();
  });

  it('the list now on can be queued again once the queue stopped or ended on its last song', async () => {
    playFrom(span(0, 2), 0, A);
    await flush(0);
    expect(listIsOn(q(), true, false)).toBe(true);
    expect(queuedState(q(), A, listIsOn(q(), true, false))).toBe('now');
    // Ended on a song with more of the list after it: still on.
    expect(listIsOn(q(), true, true)).toBe(true);
    useYtQueue.setState({ pos: 1 });
    expect(listIsOn(q(), true, true)).toBe(false);
    expect(queuedState(q(), A, false)).toBeNull();
    useYtQueue.setState({ pos: 0 });
    // A Watch play stopped the queue: Queue on that same list lines it up again.
    w().stop();
    expect(queueList(span(0, 2), A, facts('A'))).toBe('queued');
  });
});
