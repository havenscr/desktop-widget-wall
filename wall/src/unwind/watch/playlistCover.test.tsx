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
  localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ mode }));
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
    mocks.set('wall2_youtube_status', () => status(false));
    mocks.set('wall2_youtube_items', (a) => (reads(a), page(4)));
    seed([{ kind: 'playlist', id: PL, label: 'Weekend' }], {});
    render(<WatchCard />);
    await grow();
    await flush(500);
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
    act(() => useYoutubeStatus.setState({ status: status(true) }));
    await flush(500);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(lead('Weekend').querySelector('.w-thumbpic.tile')).not.toBeNull();
  });
});
