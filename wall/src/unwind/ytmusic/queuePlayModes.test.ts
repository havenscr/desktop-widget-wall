import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtVideo } from '../../music/youtube';
import { playerLink } from '../watch/PlayerFrame';
import { replaysAtEnd } from '../watch/playModes';
import { resetWatch, useWatchStore } from '../watch/store';
import { cycleQueueRepeat, jump, LOAD_GAP_MS, musicView, next, playAll, playFrom, queueModes, resetQueue, setQueueRepeat, setQueueShuffle, useYtQueue } from './queue';
import { resetLibrary } from './store';

vi.setConfig({ testTimeout: 20_000 });

const id = (n: number) => `vid${String(n).padStart(8, '0')}`;
const vid = (n: number): YtVideo => ({ id: id(n), title: `Clip ${n}`, channel: `Channel ${n}`, seconds: 200, thumb: null, playable: 'yes' });
const rows = (n: number) => Array.from({ length: n }, (_, i) => vid(i));
// A fixed list (a For you shelf): it never reads another page, so the queue is fully read at once.
const SHELF = { list: 'played' } as const;

const w = () => useWatchStore.getState();
const q = () => useYtQueue.getState();
const nowId = () => w().playing?.id ?? null;
const ats = () => q().entries.map((e) => e.at);
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const end = async () => {
  w().setReport({ started: true, ended: true });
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
  vi.restoreAllMocks();
  vi.useRealTimers();
  mocks.clear();
  resetQueue();
  resetLibrary();
});

describe('queue shuffle', () => {
  it('on while playing mixes only the entries after the one playing; off puts the list back in order with it kept', async () => {
    playAll(rows(8), false, SHELF);
    await flush(LOAD_GAP_MS);
    jump(2);
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(2));
    // Math.random at 0 turns a Fisher-Yates shuffle into a rotation, so the order after the one playing must change.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    setQueueShuffle(true);
    expect(q().shuffled).toBe(true);
    expect(q().pos).toBe(2);
    expect(ats().slice(0, 3)).toEqual([0, 1, 2]);
    expect(ats().slice(3)).not.toEqual([3, 4, 5, 6, 7]);
    expect([...ats().slice(3)].sort()).toEqual([3, 4, 5, 6, 7]);
    expect(nowId()).toBe(id(2));
    // Next follows the mixed order.
    const after = q().entries[3]!.id;
    next();
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(after);
    const playing = nowId();
    setQueueShuffle(false);
    expect(q().shuffled).toBe(false);
    expect(ats()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // The one playing stays the entry now on.
    expect(q().entries[q().pos]!.id).toBe(playing);
    expect(nowId()).toBe(playing);
  });

  it('shows only for a list: one song has no shuffle, and repeat cycles off, this one, off', async () => {
    playFrom(rows(1), 0, SHELF);
    expect(queueModes(q())).toEqual({ shuffle: null, repeat: 'off', list: false });
    cycleQueueRepeat();
    expect(q().repeat).toBe('one');
    cycleQueueRepeat();
    expect(q().repeat).toBe('off');
  });
});

describe('queue repeat', () => {
  it('cycles off, the whole list, this one, off for a list', () => {
    playAll(rows(3), false, SHELF);
    const seen = [q().repeat];
    for (let i = 0; i < 3; i += 1) {
      cycleQueueRepeat();
      seen.push(q().repeat);
    }
    expect(seen).toEqual(['off', 'all', 'one', 'off']);
  });

  it('the whole list wraps to the first entry at the end, by Next and by the end of the last', async () => {
    playAll(rows(3), false, SHELF);
    await flush(LOAD_GAP_MS);
    jump(2);
    await flush(LOAD_GAP_MS);
    // Off: the end of the last stays the end, and Next has nowhere to go.
    expect(musicView(w(), q())?.hasNext).toBe(false);
    await end();
    expect(nowId()).toBe(id(2));
    setQueueRepeat('all');
    expect(musicView(w(), q())?.hasNext).toBe(true);
    next();
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(0));
    jump(2);
    await flush(LOAD_GAP_MS);
    await end();
    expect(nowId()).toBe(id(0));
    expect(q().pos).toBe(0);
  });

  it('the whole list does not wrap while the list can still read another page', async () => {
    const LIST = { list: 'songs', playlistId: 'PLtest1' } as const;
    const { useYtLibrary } = await import('./store');
    useYtLibrary.setState((s) => ({ ...s, opened: { id: 'PLtest1' } as never, songs: { ...s.songs, items: rows(3), next: 'CAUQAA', loading: false, problem: null, pages: 1 } }));
    playAll(rows(3), false, LIST);
    setQueueRepeat('all');
    await flush(LOAD_GAP_MS);
    jump(2);
    await flush(LOAD_GAP_MS);
    next();
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(2));
  });

  it('this one plays the entry again at its end and never moves on; Next still moves on', async () => {
    playAll(rows(3), false, SHELF);
    await flush(LOAD_GAP_MS);
    setQueueRepeat('one');
    // The frame replays it without an ended report while the queue is the player.
    expect(replaysAtEnd()).toBe(true);
    // If an end still arrives, the same entry loads again.
    await end();
    expect(nowId()).toBe(id(0));
    expect(q().pos).toBe(0);
    next();
    await flush(LOAD_GAP_MS);
    expect(nowId()).toBe(id(1));
    expect(q().repeat).toBe('one');
  });

  it('a row click, Play and Shuffle start with repeat off; Shuffle starts with shuffle on and Play with it off', async () => {
    playAll(rows(4), false, SHELF);
    setQueueRepeat('one');
    setQueueShuffle(true);
    await flush(LOAD_GAP_MS);
    playFrom(rows(4), 2, SHELF);
    expect(q().repeat).toBe('off');
    expect(q().shuffled).toBe(false);
    setQueueRepeat('all');
    await flush(LOAD_GAP_MS);
    playAll(rows(4), true, SHELF);
    expect(q().repeat).toBe('off');
    expect(q().shuffled).toBe(true);
    setQueueRepeat('one');
    await flush(LOAD_GAP_MS);
    playAll(rows(4), false, SHELF);
    expect(q().repeat).toBe('off');
    expect(q().shuffled).toBe(false);
  });
});
