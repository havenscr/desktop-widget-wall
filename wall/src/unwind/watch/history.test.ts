import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLastPlayed } from '../lastPlayed';
import { HISTORY_KEY, HISTORY_MAX, HISTORY_MS, dropHistory, noteHistory, pruneHistory, readHistory, recordStart, resetHistory, useHistory } from './history';
import { defaultLabel } from './links';
import { resetWatch, useWatchStore } from './store';

const V = (n: number) => ({ kind: 'video' as const, id: `vid${String(n).padStart(8, '0')}` });
const NOW = Date.UTC(2026, 10, 11, 22, 0, 0);
const items = () => useHistory.getState().items;
const stored = () => JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as unknown[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  resetWatch();
  resetLastPlayed();
  resetHistory();
});
afterEach(() => vi.useRealTimers());

describe('history store', () => {
  it('keeps newest first and moves a repeated item to the top', () => {
    recordStart({ ref: V(1), label: 'One' }, NOW - 3000);
    recordStart({ ref: V(2), label: 'Two' }, NOW - 2000);
    recordStart({ ref: V(3), label: 'Three' }, NOW - 1000);
    expect(items().map((e) => e.label)).toEqual(['Three', 'Two', 'One']);
    recordStart({ ref: V(1), label: 'One' }, NOW);
    expect(items().map((e) => e.label)).toEqual(['One', 'Three', 'Two']);
    expect(stored()).toHaveLength(3);
  });

  it('caps at 200 entries', () => {
    for (let n = 0; n < 230; n += 1) recordStart({ ref: V(n), label: `Clip ${n}` }, NOW - (230 - n) * 1000);
    expect(items()).toHaveLength(HISTORY_MAX);
    expect(items()[0]!.label).toBe('Clip 229');
    expect(items()[199]!.label).toBe('Clip 30');
  });

  it('drops entries older than 30 days when read and when pruned', () => {
    const old = { ...V(1), label: 'Old', playedAt: NOW - HISTORY_MS - 1000 };
    const fresh = { ...V(2), label: 'Fresh', playedAt: NOW - 1000 };
    expect(readHistory(JSON.stringify([old, fresh]), NOW).map((e) => e.label)).toEqual(['Fresh']);
    resetHistory([{ ...old }, { ...fresh }]);
    pruneHistory(NOW);
    expect(items().map((e) => e.label)).toEqual(['Fresh']);
  });

  it('follows the position, and a start at a position keeps it', () => {
    recordStart({ ref: V(1), label: 'One', startAt: 90 }, NOW);
    expect(items()[0]!.at).toBe(90);
    noteHistory(V(1), { time: 245.7, duration: 1000 });
    expect(items()[0]).toMatchObject({ at: 245, duration: 1000 });
    expect(items()[0]!.done).toBeUndefined();
  });

  it('marks watched within 10 s of the end, or when ended, and a later position clears it', () => {
    recordStart({ ref: V(1), label: 'One' }, NOW);
    noteHistory(V(1), { time: 995, duration: 1000 });
    expect(items()[0]).toMatchObject({ done: true });
    expect(items()[0]!.at).toBeUndefined();
    noteHistory(V(1), { time: 100, duration: 1000 });
    expect(items()[0]).toMatchObject({ at: 100 });
    expect(items()[0]!.done).toBeUndefined();
    noteHistory(V(1), { time: 40, duration: 1000, ended: true });
    expect(items()[0]!.done).toBe(true);
  });

  it('keeps no position for a live stream, and records a playlist place and channel', () => {
    recordStart({ ref: { kind: 'live', id: 'live0000001' }, label: 'Radio' }, NOW - 10);
    noteHistory({ kind: 'live', id: 'live0000001' }, { time: 50, duration: 0, channel: 'Harbor Radio' });
    expect(items()[0]!).toMatchObject({ kind: 'live', channel: 'Harbor Radio' });
    expect(items()[0]!.at).toBeUndefined();
    recordStart({ ref: { kind: 'playlist', id: 'PLmock000000004' }, label: 'Mix' }, NOW);
    noteHistory({ kind: 'playlist', id: 'PLmock000000004' }, { count: 24, index: 3 });
    expect(items()[0]!).toMatchObject({ index: 4, count: 24 });
  });

  it('takes the player title for an item that began with the default name', () => {
    recordStart({ ref: V(1), label: defaultLabel(V(1)) }, NOW);
    noteHistory(V(1), { title: 'Glass Harbor' });
    expect(items()[0]!.label).toBe('Glass Harbor');
  });

  it('drops an entry the player refused', () => {
    recordStart({ ref: V(1), label: 'One' }, NOW);
    dropHistory(V(1));
    expect(items()).toHaveLength(0);
    expect(stored()).toHaveLength(0);
  });

  it('tolerates corrupt JSON and bad entries', () => {
    expect(readHistory('{nope', NOW)).toEqual([]);
    expect(readHistory('{"a":1}', NOW)).toEqual([]);
    expect(readHistory(null, NOW)).toEqual([]);
    const bad = [{ kind: 'video', id: 'short', label: 'x', playedAt: NOW }, { kind: 'own', id: 'abcdefghijkl', label: 'x', playedAt: NOW }, 5, null, { ...V(1), label: 'Good', playedAt: NOW }];
    expect(readHistory(JSON.stringify(bad), NOW).map((e) => e.label)).toEqual(['Good']);
  });
});

describe('readEntry values', () => {
  const base = { ...V(1), label: 'Good', playedAt: NOW };
  const one = (extra: Record<string, unknown>) => readHistory(JSON.stringify([{ ...base, ...extra }]), NOW)[0]!;

  it('drops a bad picture address or position and keeps the entry', () => {
    for (const thumb of ['http://x.test/a.jpg', 'javascript:alert(1)', 'https://a b', 5, 'https://' + 'a'.repeat(400)]) expect(one({ thumb }).thumb).toBeUndefined();
    expect(one({ thumb: 'https://i.ytimg.com/vi/x/mq.jpg' }).thumb).toBe('https://i.ytimg.com/vi/x/mq.jpg');
    for (const at of [-5, 0, NaN, '30', 90_000, null]) expect(one({ at }).at).toBeUndefined();
    expect(one({ at: 30.9 }).at).toBe(30);
    expect(one({ at: 30, duration: -1 }).duration).toBeUndefined();
  });
});

describe('titles and the done mark', () => {
  it('keeps a 90 character title whole through recordStart and noteHistory', () => {
    const title = 'T'.repeat(45) + ' ' + 'u'.repeat(44);
    expect(title).toHaveLength(90);
    recordStart({ ref: V(1), label: title, channel: 'c'.repeat(90) }, NOW);
    expect(items()[0]!.label).toBe(title);
    expect(items()[0]!.channel).toHaveLength(60);
    expect(readHistory(JSON.stringify(stored()), NOW)[0]!.label).toBe(title);
    recordStart({ ref: V(2), label: defaultLabel(V(2)) }, NOW);
    noteHistory(V(2), { title });
    expect(items()[0]!.label).toBe(title);
  });

  it('keeps the whole title when the player path restarts it with the 60 character cut', () => {
    const title = 'T'.repeat(45) + ' ' + 'u'.repeat(44);
    recordStart({ ref: V(1), label: title }, NOW);
    recordStart({ ref: V(1), label: title.slice(0, 60) }, NOW + 1000);
    expect(items()[0]!.label).toBe(title);
  });

  it('does not mark a short video done at time 0, and uses half the length under 20 s', () => {
    recordStart({ ref: V(1), label: 'Short' }, NOW);
    noteHistory(V(1), { time: 0, duration: 8 });
    expect(items()[0]!.done).toBeUndefined();
    noteHistory(V(1), { time: 3, duration: 8 });
    expect(items()[0]!.done).toBeUndefined();
    noteHistory(V(1), { time: 5, duration: 8 });
    expect(items()[0]!.done).toBe(true);
  });
});

describe('fed by the player', () => {
  const play = (n: number, startAt: number | null = null) => useWatchStore.getState().playPinned(V(n), `Clip ${n}`, startAt);

  it('records a start, follows the throttled position and flushes on pause', () => {
    play(1);
    expect(items()[0]).toMatchObject({ id: V(1).id, label: 'Clip 1' });
    const st = useWatchStore.getState();
    st.setReport({ started: true, time: 5, duration: 600, channel: 'Mira Vale' });
    expect(items()[0]).toMatchObject({ channel: 'Mira Vale' });
    vi.advanceTimersByTime(16_000);
    st.setReport({ time: 120 });
    expect(items()[0]!.at).toBe(120);
    st.setReport({ time: 125 });
    expect(items()[0]!.at).toBe(120);
    useWatchStore.setState({ paused: true });
    expect(items()[0]!.at).toBe(125);
    useWatchStore.setState({ paused: false });
    st.stop();
    expect(items()[0]!.at).toBe(125);
  });

  it('marks watched when the video ends and drops an item the player refuses', () => {
    play(1);
    useWatchStore.getState().setReport({ started: true, time: 598, duration: 600 });
    useWatchStore.getState().setReport({ ended: true });
    expect(items()[0]).toMatchObject({ done: true });
    play(2);
    useWatchStore.getState().setReport({ error: 150 });
    expect(items().map((e) => e.id)).toEqual([V(1).id]);
  });

  it('starting the item already in the frame again (restart) records a new start and bumps the frame count', () => {
    const st = useWatchStore.getState();
    play(1);
    st.setReport({ started: true, time: 40, duration: 600 });
    const before = items()[0]!.playedAt;
    const n = useWatchStore.getState().restart;
    vi.advanceTimersByTime(5000);
    useWatchStore.getState().playPinned(V(1), 'Clip 1', null);
    expect(useWatchStore.getState().restart).toBe(n);
    useWatchStore.getState().playPinned(V(1), 'Clip 1', 90, true);
    expect(useWatchStore.getState().restart).toBe(n + 1);
    expect(useWatchStore.getState().startAt).toBe(90);
    expect(items()[0]!.playedAt).toBeGreaterThan(before);
    expect(items()[0]!.at).toBe(90);
    // A different item never counts as a restart.
    useWatchStore.getState().playPinned(V(2), 'Clip 2', null, true);
    expect(useWatchStore.getState().restart).toBe(n + 1);
  });

  it('records a resume at its start position and keeps a live stream positionless', () => {
    play(1, 300);
    expect(items()[0]!.at).toBe(300);
    useWatchStore.getState().playPinned({ kind: 'live', id: 'live0000001' }, 'Radio');
    useWatchStore.getState().setReport({ started: true, time: 40, duration: 0 });
    useWatchStore.setState({ paused: true });
    expect(items()[0]).toMatchObject({ kind: 'live' });
    expect(items()[0]!.at).toBeUndefined();
  });
});
