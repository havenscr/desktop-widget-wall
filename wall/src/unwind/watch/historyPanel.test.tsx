import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { useSignalStore } from '../../signals/store';
import { HoverTipLayer, resetTip, TIP_DELAY_MS } from '../../ui/HoverTip';
import { resetYoutubeStatus } from '../ytmusic/status';
import { HistoryEntry, resetHistory, useHistory } from './history';
import { historyMeta, historyRight, playedLabel } from './HistoryPanel';
import { LibraryMenuLayer } from './LibraryMenu';
import { closeLibraryMenu } from './libraryMenuModel';
import { SAVED_KEY } from './saved';
import { closeHistory, closeWatchSearch, resetWatchSearch, useWatchSearch } from './searchStore';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';
import { asMixed } from './testMixed';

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
  mocks.set('wall2_youtube_search_mixed', asMixed(() => ({ items: [], next: null })));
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
    expect(historyMeta(ENTRIES[2]!)).toMatch(/^Stopped on song 4 of 24, /);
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
    // The header is the Played | Searched switch (approved mockup B), opened on Played with its count.
    expect(screen.getByRole('tab', { name: 'Played 5', selected: true })).toBeTruthy();
    expect(rows()).toHaveLength(5);
    expect(screen.getByText('2:38 left')).toBeTruthy();
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText('Watched')).toBeTruthy();
    expect(screen.getByText('Stopped on song 4 of 24')).toBeTruthy();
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
    expect(screen.getByRole('tab', { name: 'Played 0' })).toBeTruthy();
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
    expect(playPinned).toHaveBeenCalledWith({ kind: 'video', id: ENTRIES[0]!.id }, 'Invented clip 1', 1500, true);
    resetHistory([{ ...e(9, { at: 300, duration: 900 }), id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]);
    await flush();
    await click(rows()[0]!);
    expect(play).toHaveBeenCalledWith({ kind: 'video', id: 'Ab3dEfGh1jK' }, 300, true);
  });

  it('a live stream, a playlist and a watched video start from the top', async () => {
    place();
    await focusField();
    await click(rows()[1]!);
    expect(playPinned).toHaveBeenLastCalledWith({ kind: 'live', id: 'live0000001' }, 'Lofi radio, live', null, true);
    await click(rows()[2]!);
    expect(playPinned).toHaveBeenLastCalledWith({ kind: 'playlist', id: 'PLmock000000004' }, 'Night mix', null, true);
    await click(rows()[3]!);
    expect(playPinned).toHaveBeenLastCalledWith({ kind: 'video', id: ENTRIES[3]!.id }, 'Invented clip 4', null, true);
  });

  it('Replay starts from 0 and Save adds the item to the watch list', async () => {
    place();
    await focusField();
    await click(screen.getByRole('button', { name: 'Replay Invented clip 1 from the start' }));
    expect(playPinned).toHaveBeenCalledWith({ kind: 'video', id: ENTRIES[0]!.id }, 'Invented clip 1', null, true);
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
    for (const b of document.querySelectorAll<HTMLElement>('.wh button:not(.wh-play):not([role="tab"])')) expect(b.tabIndex).toBeGreaterThanOrEqual(0);
    // The tabs are one tab stop too.
    expect(screen.getAllByRole('tab').filter((b) => b.tabIndex === 0)).toHaveLength(1);
    // The rows are one tab stop.
    expect(rows().filter((b) => b.tabIndex === 0)).toHaveLength(1);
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

describe('focus, keys and saving', () => {
  const active = () => document.activeElement;

  it('the search box keeps its element and focus when the panel opens and when typing closes it', async () => {
    place();
    const input = field();
    await focusField();
    expect(panel()).not.toBeNull();
    expect(field()).toBe(input);
    expect(active()).toBe(input);
    await click(input);
    expect(active()).toBe(input);
    await act(async () => void fireEvent.change(input, { target: { value: 'n' } }));
    expect(panel()).toBeNull();
    expect(field()).toBe(input);
    expect(active()).toBe(input);
    await act(async () => void fireEvent.change(input, { target: { value: 'ni' } }));
    expect(active()).toBe(input);
  });

  it('Escape on a row and the Watch list button give the focus back to the box without reopening the panel', async () => {
    place();
    await focusField();
    await act(async () => rows()[0]!.focus());
    await act(async () => void fireEvent.keyDown(rows()[0]!, { key: 'Escape' }));
    expect(panel()).toBeNull();
    expect(active()).toBe(field());
    await click(field());
    await act(async () => screen.getByRole('button', { name: /Watch list/ }).focus());
    await click(screen.getByRole('button', { name: /Watch list/ }));
    expect(panel()).toBeNull();
    expect(active()).toBe(field());
  });

  it('ArrowDown in the empty box reopens the panel and then enters the first row; arrows walk the rows, one tab stop', async () => {
    place();
    await focusField();
    await act(async () => void fireEvent.keyDown(field(), { key: 'Escape' }));
    expect(panel()).toBeNull();
    await act(async () => void fireEvent.keyDown(field(), { key: 'ArrowDown' }));
    expect(panel()).not.toBeNull();
    expect(active()).toBe(field());
    await act(async () => void fireEvent.keyDown(field(), { key: 'ArrowDown' }));
    expect(active()).toBe(rows()[0]);
    await act(async () => void fireEvent.keyDown(rows()[0]!, { key: 'ArrowDown' }));
    expect(active()).toBe(rows()[1]);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1, -1]);
    await act(async () => void fireEvent.keyDown(rows()[1]!, { key: 'ArrowUp' }));
    expect(active()).toBe(rows()[0]);
    await act(async () => void fireEvent.keyDown(rows()[0]!, { key: 'ArrowUp' }));
    expect(active()).toBe(field());
    expect(panel()).not.toBeNull();
  });

  it('a click on bare page outside the card closes the panel', async () => {
    place();
    await focusField();
    expect(panel()).not.toBeNull();
    const o = { pointerId: 1, button: 0, isPrimary: true, clientX: 5, clientY: 5 };
    await act(async () => {
      fireEvent.pointerDown(document.body, o);
      fireEvent.pointerUp(document.body, o);
    });
    expect(panel()).toBeNull();
  });

  it('focus moving out of the card closes the panel; focus moving between its own parts does not', async () => {
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    place();
    await focusField();
    await act(async () => rows()[0]!.focus());
    expect(panel()).not.toBeNull();
    await act(async () => outside.focus());
    expect(panel()).toBeNull();
    outside.remove();
  });

  it('Save keeps the known title (not the default name), for a video and a playlist', async () => {
    place();
    await focusField();
    await click(screen.getByRole('button', { name: 'Save Invented clip 1 to the watch list' }));
    await click(screen.getByRole('button', { name: 'Save Night mix to the watch list' }));
    const saved = useWatchStore.getState().saved;
    expect(saved.find((i) => i.id === ENTRIES[0]!.id)!.label).toBe('Invented clip 1');
    expect(saved.find((i) => i.id === 'PLmock000000004')!.label).toBe('Night mix');
  });

  it('a row tip says what it will do: resume, start, live or playlist', async () => {
    place();
    await focusField();
    const hover = async (i: number) => {
      await act(async () => void fireEvent.mouseEnter(rows()[i]!));
      await flush();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TIP_DELAY_MS);
      });
      const text = document.querySelector('.hover-tip')?.textContent ?? '';
      await act(async () => void fireEvent.mouseLeave(rows()[i]!));
      return text;
    };
    expect(await hover(0)).toBe('Plays from where it stopped');
    expect(await hover(3)).toBe('Plays from the start');
    expect(await hover(1)).toBe('Plays the live stream');
    expect(await hover(2)).toMatch(/^Plays from the top\. Stopped on song 4 of 24, (today|yesterday) /);
  });
});

