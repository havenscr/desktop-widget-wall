import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { useSignalStore } from '../../signals/store';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetYoutubeStatus } from '../ytmusic/status';
import { HistoryEntry, resetHistory, useHistory } from './history';
import { historyMeta, historyRight, playedLabel } from './HistoryPanel';
import { LibraryMenuLayer } from './LibraryMenu';
import { closeLibraryMenu } from './libraryMenuModel';
import { SAVED_KEY } from './saved';
import { closeHistory, closeWatchSearch, resetWatchSearch, useWatchSearch } from './searchStore';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const NOW = Date.now();
const e = (n: number, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({ kind: 'video', id: `hist${String(n).padStart(7, '0')}`, label: `Invented clip ${n}`, channel: `Channel ${n}`, playedAt: NOW - n * 60_000, ...extra });
const ENTRIES: HistoryEntry[] = [
  e(1, { at: 1500, duration: 1658 }),
  e(2, { kind: 'live', id: 'live0000001', label: 'Lofi radio, live' }),
  e(3, { kind: 'playlist', id: 'PLmock000000004', label: 'Night mix', channel: undefined, index: 4, count: 24 }),
  e(4, { done: true, duration: 600 }),
  e(5, { label: 'A very long title about harbour lights and night trains and the slow way home across the water, part two' }),
];

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};
const click = async (el: Element) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const place = () =>
  render(
    <>
      <WatchCard />
      <LibraryMenuLayer />
      <HoverTipLayer />
    </>,
  );
const field = () => screen.getByLabelText('Search or paste a link') as HTMLInputElement;
const panel = () => document.querySelector('.wh');
const rows = () => [...document.querySelectorAll<HTMLElement>('button.wh-play')];
const focusField = async () => {
  await act(async () => field().focus());
  await flush();
};
const play = vi.fn();
const playPinned = vi.fn(() => true);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]));
  resetWatch();
  play.mockClear();
  playPinned.mockClear();
  useWatchStore.setState({ play, playPinned });
  resetHistory(ENTRIES.map((x) => ({ ...x })));
  closeWatchSearch();
  closeHistory();
  closeLibraryMenu();
  resetYoutubeStatus();
  useSignalStore.setState({ call: null });
  mocks.set('wall2_youtube_search', () => ({ items: [], next: null }));
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 87 }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
  resetTip();
  localStorage.clear();
  resetWatchSearch();
  resetHistory();
});

describe('row text', () => {
  it('words the time, the channel line and the right side', () => {
    const now = new Date(2026, 10, 11, 22, 0).getTime();
    expect(playedLabel(new Date(2026, 10, 11, 21, 48).getTime(), now)).toBe('9:48\u00a0PM');
    expect(playedLabel(new Date(2026, 10, 9, 21, 48).getTime(), now)).toBe('Mon\u00a09:48\u00a0PM');
    expect(playedLabel(new Date(2026, 9, 20, 21, 48).getTime(), now)).toBe('Oct\u00a020,\u00a09:48\u00a0PM');
    expect(historyMeta(ENTRIES[2]!)).toMatch(/^Playlist, video 4 of 24, /);
    expect(historyMeta(ENTRIES[0]!)).toMatch(/^Channel 1, /);
    expect(historyRight(ENTRIES[0]!).text).toBe('2:38 left');
    expect(historyRight(ENTRIES[1]!)).toEqual({ text: 'Live', live: true });
    expect(historyRight(ENTRIES[3]!).text).toBe('Watched');
  });
});

describe('the Recently played panel', () => {
  it('opens when the empty search box is focused, with the header and the rows', async () => {
    place();
    expect(panel()).toBeNull();
    await focusField();
    expect(panel()).not.toBeNull();
    expect(screen.getByText('Recently played')).toBeTruthy();
    expect(screen.getByText('5 in 30 days')).toBeTruthy();
    expect(rows()).toHaveLength(5);
    expect(screen.getByText('2:38 left')).toBeTruthy();
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText('Watched')).toBeTruthy();
    expect(screen.getByText('4 / 24')).toBeTruthy();
    // A long title is in the text in full.
    expect(screen.getByText(ENTRIES[4]!.label)).toBeTruthy();
  });

  it('opens on a click of the empty box', async () => {
    place();
    await click(field());
    expect(panel()).not.toBeNull();
  });

  it('shows the empty state', async () => {
    resetHistory([]);
    place();
    await focusField();
    expect(screen.getByText('Nothing played yet')).toBeTruthy();
    expect(screen.getByText('none yet')).toBeTruthy();
    expect(rows()).toHaveLength(0);
  });

  it('typing switches to the normal search; clearing the box returns to the list', async () => {
    place();
    await focusField();
    await act(async () => void fireEvent.change(field(), { target: { value: 'night' } }));
    expect(panel()).toBeNull();
    expect(useWatchSearch.getState().history).toBe(false);
    await act(async () => void fireEvent.change(field(), { target: { value: '' } }));
    expect(panel()).toBeNull();
    expect(document.querySelector('.w-list')).not.toBeNull();
  });

  it('Escape and the Watch list button return to the list', async () => {
    place();
    await focusField();
    await act(async () => void fireEvent.keyDown(field(), { key: 'Escape' }));
    expect(panel()).toBeNull();
    await click(field());
    expect(panel()).not.toBeNull();
    await act(async () => void fireEvent.keyDown(rows()[0]!, { key: 'Escape' }));
    expect(panel()).toBeNull();
    await click(field());
    await click(screen.getByRole('button', { name: /Watch list/ }));
    expect(panel()).toBeNull();
    expect(document.querySelector('.w-list')).not.toBeNull();
  });

  it('a row resumes a video where it stopped, through playPinned; a saved video through play', async () => {
    place();
    await focusField();
    await click(rows()[0]!);
    expect(playPinned).toHaveBeenCalledWith({ kind: 'video', id: ENTRIES[0]!.id }, 'Invented clip 1', 1500);
    resetHistory([{ ...e(9, { at: 300, duration: 900 }), id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]);
    await flush();
    await click(rows()[0]!);
    expect(play).toHaveBeenCalledWith({ kind: 'video', id: 'Ab3dEfGh1jK' }, 300);
  });

  it('a live stream, a playlist and a watched video start from the top', async () => {
    place();
    await focusField();
    await click(rows()[1]!);
    expect(playPinned).toHaveBeenLastCalledWith({ kind: 'live', id: 'live0000001' }, 'Lofi radio, live', null);
    await click(rows()[2]!);
    expect(playPinned).toHaveBeenLastCalledWith({ kind: 'playlist', id: 'PLmock000000004' }, 'Night mix', null);
    await click(rows()[3]!);
    expect(playPinned).toHaveBeenLastCalledWith({ kind: 'video', id: ENTRIES[3]!.id }, 'Invented clip 4', null);
  });

  it('Replay starts from 0 and Save adds the item to the watch list', async () => {
    place();
    await focusField();
    await click(screen.getByRole('button', { name: 'Replay Invented clip 1 from the start' }));
    expect(playPinned).toHaveBeenCalledWith({ kind: 'video', id: ENTRIES[0]!.id }, 'Invented clip 1', null);
    await click(screen.getByRole('button', { name: 'Save Invented clip 1 to the watch list' }));
    expect(useWatchStore.getState().saved.some((i) => i.id === ENTRIES[0]!.id)).toBe(true);
    expect(screen.getByRole('button', { name: 'Invented clip 1 is saved to the watch list' })).toBeTruthy();
  });

  it('the right-click menu removes a row from the history', async () => {
    place();
    await focusField();
    await act(async () => void fireEvent.contextMenu(rows()[1]!));
    await click(within(screen.getByRole('menu')).getByText('Remove from history'));
    expect(useHistory.getState().items.map((x) => x.id)).not.toContain('live0000001');
    expect(rows()).toHaveLength(4);
  });

  it('the menu key opens that menu, and every button is a real, tabbable button', async () => {
    place();
    await focusField();
    await act(async () => void fireEvent.keyDown(rows()[0]!, { key: 'ContextMenu' }));
    expect(within(screen.getByRole('menu')).getByText('Remove from history')).toBeTruthy();
    for (const b of document.querySelectorAll<HTMLElement>('.wh button')) expect(b.tabIndex).toBeGreaterThanOrEqual(0);
    expect(document.querySelectorAll('.wh-replay')).toHaveLength(5);
  });

  it('waits for a call to end', async () => {
    useSignalStore.setState({ call: {} as never });
    place();
    await focusField();
    await click(rows()[0]!);
    expect(playPinned).not.toHaveBeenCalled();
  });
});
