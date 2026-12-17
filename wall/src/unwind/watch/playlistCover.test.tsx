import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { TALL_OPEN_MS } from '../spotify/model';
import { resetYoutubeStatus, useYoutubeStatus } from '../ytmusic/status';
import { LISTVIEW_KEY, resetListView } from './listViewStore';
import { ownThumb } from './OwnParts';
import { OWN_KEY, resetOwnLists } from './ownLists';
import { resetYtCovers } from './PlaylistCover';
import { SAVED_KEY } from './saved';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const PL = 'PLmockPlaylist0001';
const V = (n: number) => `mockvideo${String(n).padStart(2, '0')}`;
const own = (n: number) => ({ items: Array.from({ length: n }, (_, i) => ({ id: V(i + 1), title: `Video ${i + 1}`, channel: 'Quiet Hours', seconds: 600 })), shuffle: false, repeat: false });
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const card = () => document.querySelector<HTMLElement>('.w-card')!;
const grow = async () => {
  fireEvent.pointerEnter(card());
  await flush(TALL_OPEN_MS + 50);
};
const realThumb = ownThumb.url;
const status = (signedIn: boolean) => ({ setup: true, signedIn, reason: null, searchesLeft: signedIn ? 100 : null });
const lead = (label: string) => document.querySelector<HTMLElement>(`.w-list .w-play[aria-label="${label}"] .w-thumb`)!;

function seed(saved: unknown[], lists: Record<string, unknown>, mode: 'large' | 'small' = 'large') {
  localStorage.setItem(SAVED_KEY, JSON.stringify(saved));
  localStorage.setItem(OWN_KEY, JSON.stringify({ v: 1, lists }));
  localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: mode, library: mode }));
  resetOwnLists();
  resetListView();
  resetWatch();
  useWatchStore.getState().setTab('watch');
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  ownThumb.url = (id) => `data:image/svg+xml;utf8,${id}`;
  resetYoutubeStatus();
  resetYtCovers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  mocks.clear();
  localStorage.clear();
  ownThumb.url = realThumb;
  resetYoutubeStatus();
  resetYtCovers();
  resetListView();
});

describe('own playlist covers', () => {
  it('draws a 2 x 2 mosaic of the first four videos and an "N videos" badge for a list of four or more', async () => {
    seed([{ kind: 'own', id: 'covertwelve1', label: 'Twelve' }], { covertwelve1: own(12) });
    render(<WatchCard />);
    await grow();
    const t = lead('Twelve');
    const cells = [...t.querySelectorAll<HTMLImageElement>('.w-mosaic .w-cell')];
    expect(cells.map((c) => c.getAttribute('src'))).toEqual([1, 2, 3, 4].map((n) => `data:image/svg+xml;utf8,${V(n)}`));
    expect(t.querySelector('.w-cbadge')!.textContent).toBe('12 videos');
  });

  it('falls back to one picture for three videos and to the plain tile for none', async () => {
    seed(
      [
        { kind: 'own', id: 'coverthree01', label: 'Three' },
        { kind: 'own', id: 'coverzero001', label: 'Zero' },
        { kind: 'own', id: 'coverone0001', label: 'One' },
      ],
      { coverthree01: own(3), coverzero001: own(0), coverone0001: own(1) },
    );
    render(<WatchCard />);
    await grow();
    const three = lead('Three');
    expect(three.querySelector('.w-mosaic')).toBeNull();
    expect(three.querySelectorAll('img.w-thumbpic')).toHaveLength(1);
    expect(three.querySelector('img.w-thumbpic')!.getAttribute('src')).toBe(`data:image/svg+xml;utf8,${V(1)}`);
    expect(three.querySelector('.w-cbadge')!.textContent).toBe('3 videos');
    expect(lead('One').querySelector('.w-cbadge')!.textContent).toBe('1 video');
    const zero = lead('Zero');
    expect(zero.querySelector('.w-thumbpic.tile')).not.toBeNull();
    expect(zero.querySelector('img')).toBeNull();
    expect(zero.querySelector('.w-cbadge')).toBeNull();
  });

  it('keeps the mosaic in the small view without a badge (the line under the title says the count)', async () => {
    seed([{ kind: 'own', id: 'covertwelve1', label: 'Twelve' }], { covertwelve1: own(12) }, 'small');
    render(<WatchCard />);
    await grow();
    expect(lead('Twelve').querySelectorAll('.w-mosaic .w-cell')).toHaveLength(4);
    expect(lead('Twelve').querySelector('.w-cbadge')).toBeNull();
  });
});

describe('YouTube playlist covers', () => {
  const page = (n: number, next: string | null = null) => ({ items: Array.from({ length: n }, (_, i) => ({ id: V(i + 1), title: `Song ${i + 1}`, channel: 'C', seconds: 100, thumb: `https://i.ytimg.com/vi/${V(i + 1)}/mqdefault.jpg`, playable: 'yes' })), next });

  it('never reads the playlist while signed out', async () => {
    const reads = vi.fn();
    const asked = vi.fn();
    mocks.set('wall2_youtube_status', () => (asked(), status(false)));
    mocks.set('wall2_youtube_items', (a) => (reads(a), page(4)));
    seed([{ kind: 'playlist', id: PL, label: 'Weekend' }], {});
    render(<WatchCard />);
    await grow();
    await flush(500);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(useYoutubeStatus.getState().status?.signedIn).toBe(false);
    expect(reads).not.toHaveBeenCalled();
    expect(lead('Weekend').querySelector('.w-thumbpic.tile')).not.toBeNull();
  });

  it('reads one first page signed in, draws the mosaic, and reads that playlist only once', async () => {
    const reads = vi.fn();
    mocks.set('wall2_youtube_status', () => status(true));
    mocks.set('wall2_youtube_items', (a) => (reads(a), page(50, 'p50')));
    seed([{ kind: 'playlist', id: PL, label: 'Weekend' }], {});
    const view = render(<WatchCard />);
    await grow();
    await flush(500);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(reads.mock.calls[0]![0]).toMatchObject({ playlistId: PL, pageToken: null });
    expect(lead('Weekend').querySelectorAll('.w-mosaic .w-cell')).toHaveLength(4);
    expect(lead('Weekend').querySelector('.w-cbadge')!.textContent).toBe('50+ videos');
    // The status poll answers again and the card draws again: the cache answers, no second read.
    act(() => useYoutubeStatus.setState({ status: status(true) }));
    view.rerender(<WatchCard />);
    await flush(500);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('keeps the plain tile when the read fails, and does not retry it', async () => {
    const reads = vi.fn();
    mocks.set('wall2_youtube_status', () => status(true));
    mocks.set('wall2_youtube_items', () => {
      reads();
      throw new Error('down');
    });
    seed([{ kind: 'playlist', id: PL, label: 'Weekend' }], {});
    render(<WatchCard />);
    await grow();
    await flush(500);
    expect(reads).toHaveBeenCalledTimes(1);
    // A later successful status read gives the failed one a single new try, and no more.
    act(() => useYoutubeStatus.setState({ status: status(true) }));
    await flush(500);
    expect(reads).toHaveBeenCalledTimes(2);
    act(() => useYoutubeStatus.setState({ status: status(true) }));
    await flush(500);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(lead('Weekend').querySelector('.w-thumbpic.tile')).not.toBeNull();
  });

  it('drops what was read when the sign-in ends, so a new sign-in reads again', async () => {
    const reads = vi.fn();
    mocks.set('wall2_youtube_status', () => status(true));
    mocks.set('wall2_youtube_items', (a) => (reads(a), page(4)));
    seed([{ kind: 'playlist', id: PL, label: 'Weekend' }], {});
    render(<WatchCard />);
    await grow();
    await flush(500);
    expect(reads).toHaveBeenCalledTimes(1);
    act(() => useYoutubeStatus.setState({ status: status(false) }));
    await flush(100);
    expect(lead('Weekend').querySelector('.w-mosaic')).toBeNull();
    act(() => useYoutubeStatus.setState({ status: status(true) }));
    await flush(500);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(lead('Weekend').querySelector('.w-mosaic')).not.toBeNull();
  });
});

describe('many YouTube playlists', () => {
  const ids = Array.from({ length: 10 }, (_, i) => `PLmocklist${String(i).padStart(3, '0')}`);
  const saved = ids.map((id, i) => ({ kind: 'playlist', id, label: `List ${i}` }));
  const real = globalThis.IntersectionObserver;
  let watchers: { cb: (e: unknown[]) => void; el: Element }[] = [];
  let disconnects = 0;
  const see = async (...rows: number[]) => {
    for (const r of rows) {
      const w = watchers.find((x) => x.el.closest('.w-play')?.getAttribute('aria-label') === `List ${r}`)!;
      act(() => w.cb([{ isIntersecting: true, target: w.el }]));
    }
    await flush(0);
  };
  beforeEach(() => {
    watchers = [];
    disconnects = 0;
    globalThis.IntersectionObserver = class {
      cb: (e: unknown[]) => void;
      constructor(cb: (e: unknown[]) => void) {
        this.cb = cb;
      }
      observe(el: Element) {
        watchers.push({ cb: this.cb, el });
      }
      unobserve() {}
      disconnect() {
        disconnects++;
      }
    } as unknown as typeof IntersectionObserver;
  });
  afterEach(() => {
    globalThis.IntersectionObserver = real;
  });
  const pageOf = () => ({ items: [1, 2, 3, 4].map((n) => ({ id: V(n), title: 't', channel: 'c', seconds: 1, thumb: null, playable: 'yes' })), next: null });

  it('reads nothing for rows never seen, and the status once for all the rows that were', async () => {
    const reads = vi.fn();
    const asked = vi.fn();
    mocks.set('wall2_youtube_status', () => (asked(), status(true)));
    mocks.set('wall2_youtube_items', (a) => (reads(a), pageOf()));
    seed(saved, {});
    render(<WatchCard />);
    await grow();
    await flush(500);
    expect(asked).not.toHaveBeenCalled();
    expect(reads).not.toHaveBeenCalled();
    await see(0, 1, 2, 3, 4, 5);
    await flush(500);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(reads).toHaveBeenCalledTimes(6);
    expect(document.querySelectorAll('.w-mosaic')).toHaveLength(6);
  });

  it('keeps at most two page reads in flight', async () => {
    let now = 0;
    let most = 0;
    const gates: (() => void)[] = [];
    mocks.set('wall2_youtube_status', () => status(true));
    mocks.set('wall2_youtube_items', () => {
      now++;
      most = Math.max(most, now);
      return new Promise((resolve) => {
        gates.push(() => {
          now--;
          resolve(pageOf());
        });
      });
    });
    seed(saved, {});
    render(<WatchCard />);
    await grow();
    await see(...ids.map((_, i) => i));
    await flush(100);
    expect(now).toBe(2);
    let done = 0;
    while (done < 10) {
      expect(gates.length).toBeGreaterThan(done);
      gates[done]!();
      done++;
      await flush(0);
      expect(now).toBeLessThanOrEqual(2);
    }
    expect(most).toBe(2);
    expect(document.querySelectorAll('.w-mosaic')).toHaveLength(10);
  });

  it('frees the slot of a hung read after 30 s so the next queued read starts', async () => {
    const reads = vi.fn();
    mocks.set('wall2_youtube_status', () => status(true));
    mocks.set('wall2_youtube_items', (a) => {
      reads(a);
      return reads.mock.calls.length <= 2 ? new Promise(() => undefined) : pageOf();
    });
    seed(saved.slice(0, 4), {});
    render(<WatchCard />);
    await grow();
    await see(0, 1, 2, 3);
    await flush(100);
    expect(reads).toHaveBeenCalledTimes(2);
    await flush(30_000);
    expect(reads).toHaveBeenCalledTimes(4);
    expect(document.querySelectorAll('.w-mosaic')).toHaveLength(2);
  });

  it('drops the answer of a read that was out when the sign-in ended, frees the slot, and reads again after a new sign-in', async () => {
    const gates: (() => void)[] = [];
    const reads = vi.fn();
    mocks.set('wall2_youtube_status', () => status(true));
    mocks.set('wall2_youtube_items', () => {
      reads();
      return new Promise((resolve) => gates.push(() => resolve(pageOf())));
    });
    seed(saved.slice(0, 3), {});
    render(<WatchCard />);
    await grow();
    await see(0, 1, 2);
    await flush(100);
    expect(reads).toHaveBeenCalledTimes(2);
    act(() => useYoutubeStatus.setState({ status: status(false) }));
    await flush(100);
    act(() => useYoutubeStatus.setState({ status: status(true) }));
    await flush(100);
    // The stale two hold no slot: two new reads started at once.
    expect(reads).toHaveBeenCalledTimes(4);
    gates[0]!();
    gates[1]!();
    await flush(0);
    expect(document.querySelectorAll('.w-mosaic')).toHaveLength(0);
    gates[2]!();
    gates[3]!();
    await flush(0);
    expect(document.querySelectorAll('.w-mosaic')).toHaveLength(2);
    expect(reads).toHaveBeenCalledTimes(5);
  });

  it('on unmount clears the minute timer and disconnects the observer', async () => {
    const asked = vi.fn();
    mocks.set('wall2_youtube_status', () => {
      asked();
      throw new Error('down');
    });
    seed(saved.slice(0, 2), {});
    const view = render(<WatchCard />);
    await grow();
    await see(0);
    await flush(100);
    expect(asked).toHaveBeenCalledTimes(1);
    const before = disconnects;
    view.unmount();
    expect(disconnects).toBeGreaterThan(before);
    await flush(180_000);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('asks again once a minute while the sign-in answer is missing, and stops when it comes', async () => {
    const asked = vi.fn();
    mocks.set('wall2_youtube_status', () => {
      asked();
      if (asked.mock.calls.length < 3) throw new Error('down');
      return status(true);
    });
    mocks.set('wall2_youtube_items', () => pageOf());
    seed(saved.slice(0, 1), {});
    render(<WatchCard />);
    await grow();
    await see(0);
    await flush(100);
    expect(asked).toHaveBeenCalledTimes(1);
    await flush(60_000);
    expect(asked).toHaveBeenCalledTimes(2);
    await flush(60_000);
    expect(asked).toHaveBeenCalledTimes(3);
    await flush(200_000);
    expect(asked).toHaveBeenCalledTimes(3);
    expect(document.querySelector('.w-mosaic')).not.toBeNull();
  });
});

describe('cover pictures', () => {
  it('skips a bad video id before taking four, so a later video fills in', async () => {
    const list = own(6);
    list.items[1]!.id = 'bad id!';
    seed([{ kind: 'own', id: 'covertwelve1', label: 'Six' }], { covertwelve1: list });
    render(<WatchCard />);
    await grow();
    const got = [...lead('Six').querySelectorAll('.w-cell')].map((c) => c.getAttribute('src'));
    expect(got).toEqual([1, 3, 4, 5].map((n) => `data:image/svg+xml;utf8,${V(n)}`));
  });

  it('hides a failed picture for that address only: a new good address shows', async () => {
    seed([{ kind: 'own', id: 'coverone0001', label: 'One' }], { coverone0001: own(1) });
    render(<WatchCard />);
    await grow();
    const img = lead('One').querySelector('img')!;
    fireEvent.error(img);
    expect(lead('One').querySelector('img')!.style.visibility).toBe('hidden');
    act(() => {
      localStorage.setItem(OWN_KEY, JSON.stringify({ v: 1, lists: { coverone0001: { ...own(1), items: [{ id: V(7) }] } } }));
      resetOwnLists();
    });
    expect(lead('One').querySelector('img')!.getAttribute('src')).toBe(`data:image/svg+xml;utf8,${V(7)}`);
    expect(lead('One').querySelector('img')!.style.visibility).toBe('');
  });
});
