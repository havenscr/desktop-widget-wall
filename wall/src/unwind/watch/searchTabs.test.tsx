import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { useSignalStore } from '../../signals/store';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetYoutubeStatus } from '../ytmusic/status';
import { resetHistory, type HistoryEntry } from './history';
import { SAVED_KEY } from './saved';
import { resetSearches, useSearchHistory, type SearchEntry } from './searchHistory';
import { closeHistory, closeWatchSearch, resetWatchSearch, runWatchSearch, useWatchSearch } from './searchStore';
import { resetWatch } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const NOW = Date.now();
const PLAYED: HistoryEntry[] = [1, 2, 3].map((n) => ({ kind: 'video', id: `hist${String(n).padStart(7, '0')}`, label: `Invented clip ${n}`, playedAt: NOW - n * 60_000 }));
const SEARCHES: SearchEntry[] = [
  { words: 'lofi beats to study', at: NOW - 60_000, results: 18 },
  { words: 'night drive synthwave mix', at: NOW - 120_000, results: 20 },
  { words: 'jazz piano live', at: NOW - 180_000, results: 20 },
  { words: 'lofi hip hop radio', at: NOW - 240_000, results: 20 },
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
const key = async (el: Element, k: string) => {
  await act(async () => void fireEvent.keyDown(el, { key: k }));
  await flush();
};
const type = async (text: string) => {
  await act(async () => void fireEvent.change(field(), { target: { value: text } }));
  await flush();
};
const place = () =>
  render(
    <>
      <WatchCard />
      <HoverTipLayer />
    </>,
  );
const field = () => screen.getByLabelText('Search or paste a link') as HTMLInputElement;
const panel = () => document.querySelector('.wh');
const tab = (name: RegExp) => screen.getByRole('tab', { name });
const rows = () => [...document.querySelectorAll<HTMLElement>('button.whs-play')];
const rowWords = () => [...document.querySelectorAll('.whs-words')].map((e) => e.textContent);
const active = () => document.activeElement;
const openSearched = async () => {
  await act(async () => field().focus());
  await flush();
  await click(tab(/^Searched/));
};

const search = vi.fn((_args?: unknown) => ({ items: [{ id: 'Ab3dEfGh1jQ', title: 'Found', channel: 'Somewhere' }], next: null }));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]));
  resetWatch();
  resetHistory(PLAYED.map((x) => ({ ...x })));
  resetSearches(SEARCHES.map((x) => ({ ...x })));
  closeWatchSearch();
  closeHistory();
  useWatchSearch.setState({ historyTab: 'played' });
  resetYoutubeStatus();
  useSignalStore.setState({ call: null });
  search.mockClear();
  mocks.set('wall2_youtube_search', search);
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
  resetSearches();
});

describe('the Played | Searched tabs', () => {
  it('opens on Played with both counts, switches on a click, and keeps the last tab for the session', async () => {
    place();
    await act(async () => field().focus());
    await flush();
    expect(tab(/^Played 3$/).getAttribute('aria-selected')).toBe('true');
    expect(tab(/^Searched 4$/).getAttribute('aria-selected')).toBe('false');
    expect(document.querySelectorAll('button.wh-play')).toHaveLength(3);
    await click(tab(/^Searched/));
    expect(tab(/^Searched/).getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('button.wh-play')).toBeNull();
    expect(rowWords()).toEqual(SEARCHES.map((s) => s.words));
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('wh-tab-searched');
    // Only the selected tab names a panel, and that panel is in the page.
    expect(tab(/^Searched/).getAttribute('aria-controls')).toBe('wh-panel-searched');
    expect(document.getElementById('wh-panel-searched')).not.toBeNull();
    expect(tab(/^Played/).hasAttribute('aria-controls')).toBe(false);
    // The row line, the foot line and its button.
    expect(screen.getByText('Last 30 days, newest first')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear search history' })).toBeTruthy();
    expect(document.querySelector('.whs-meta')?.textContent).toMatch(/^Today, \d{1,2}:\d\d [AP]M · 18 results$/);
    // Closed and opened again in the same session: still on Searched.
    await key(field(), 'Escape');
    expect(panel()).toBeNull();
    await click(field());
    expect(tab(/^Searched/).getAttribute('aria-selected')).toBe('true');
  });

  it('Left, Right, Home and End move between the tabs and switch; the tabs are one tab stop', async () => {
    place();
    await act(async () => field().focus());
    await flush();
    await act(async () => tab(/^Played/).focus());
    await key(tab(/^Played/), 'ArrowRight');
    expect(active()).toBe(tab(/^Searched/));
    expect(tab(/^Searched/).getAttribute('aria-selected')).toBe('true');
    expect(screen.getAllByRole('tab').map((t) => t.tabIndex)).toEqual([-1, 0]);
    await key(tab(/^Searched/), 'ArrowRight');
    expect(active()).toBe(tab(/^Played/));
    await key(tab(/^Played/), 'End');
    expect(active()).toBe(tab(/^Searched/));
    await key(tab(/^Searched/), 'Home');
    expect(active()).toBe(tab(/^Played/));
    await key(tab(/^Played/), 'ArrowLeft');
    expect(active()).toBe(tab(/^Searched/));
  });

  it('shows the empty state', async () => {
    resetSearches([]);
    place();
    await openSearched();
    expect(tab(/^Searched 0$/)).toBeTruthy();
    expect(screen.getByText('No searches yet')).toBeTruthy();
    expect(screen.getByText(/Searches you run show here/)).toBeTruthy();
    expect(screen.queryByText('Clear search history')).toBeNull();
  });
});

describe('the Searched rows', () => {
  it('a row tap runs that search again: the box fills, the results open and the entry moves to the top', async () => {
    place();
    await openSearched();
    await click(rows()[2]!);
    expect(search).toHaveBeenCalledWith({ query: 'jazz piano live', anyCategory: true });
    expect(field().value).toBe('jazz piano live');
    expect(active()).toBe(field());
    expect(useWatchSearch.getState().open).toBe(true);
    expect(panel()).toBeNull();
    expect(useSearchHistory.getState().items.map((e) => e.words)[0]).toBe('jazz piano live');
    expect(useSearchHistory.getState().items).toHaveLength(4);
    expect(useSearchHistory.getState().items[0]!.results).toBe(1);
  });

  it('the chevron runs it again too, and so does a row reached by keyboard (a real button)', async () => {
    place();
    await openSearched();
    await click(screen.getByRole('button', { name: 'Search YouTube for night drive synthwave mix again' }));
    expect(search).toHaveBeenLastCalledWith({ query: 'night drive synthwave mix', anyCategory: true });
    resetWatchSearch();
    await flush();
    // Opened again on the tab last used.
    await click(field());
    // A row is a real button: Enter presses it.
    await act(async () => rows()[3]!.focus());
    await click(rows()[3]!);
    expect(search).toHaveBeenLastCalledWith({ query: 'lofi hip hop radio', anyCategory: true });
  });

  it('the cross removes the row and the focus moves to the row in its place', async () => {
    place();
    await openSearched();
    await click(screen.getByRole('button', { name: 'Remove night drive synthwave mix from search history' }));
    expect(rowWords()).toEqual(['lofi beats to study', 'jazz piano live', 'lofi hip hop radio']);
    expect(active()).toBe(rows()[1]);
    expect(tab(/^Searched 3$/)).toBeTruthy();
  });

  it('Clear search history asks once (Keep keeps, Clear empties)', async () => {
    place();
    await openSearched();
    await click(screen.getByRole('button', { name: 'Clear search history' }));
    expect(screen.getByText('Clear all 4 searches?')).toBeTruthy();
    expect(active()).toBe(screen.getByRole('button', { name: 'Keep' }));
    await click(screen.getByRole('button', { name: 'Keep' }));
    expect(rows()).toHaveLength(4);
    expect(active()).toBe(screen.getByRole('button', { name: 'Clear search history' }));
    await click(screen.getByRole('button', { name: 'Clear search history' }));
    await click(screen.getByRole('button', { name: 'Clear' }));
    expect(useSearchHistory.getState().items).toEqual([]);
    expect(screen.getByText('No searches yet')).toBeTruthy();
    expect(active()).toBe(tab(/^Searched/));
  });
});

describe('typing on the Searched tab', () => {
  it('narrows to the past searches holding the words, the match lit, with the Enter hint', async () => {
    place();
    await openSearched();
    await type('lo');
    expect(panel()).not.toBeNull();
    expect(rowWords()).toEqual(['lofi beats to study', 'lofi hip hop radio']);
    expect([...document.querySelectorAll('.whs-words b')].map((b) => b.textContent)).toEqual(['lo', 'lo']);
    expect(document.querySelector('.whs-hint')?.textContent).toBe('Press Enter to search YouTube for “lo”');
    expect(screen.queryByText('Last 30 days, newest first')).toBeNull();
    await type('zzz');
    expect(rows()).toHaveLength(0);
    expect(screen.getByText('No past searches with “zzz”')).toBeTruthy();
    // Back to an empty box: the whole list again.
    await type('');
    expect(rows()).toHaveLength(4);
  });

  it('Enter still searches YouTube for the typed words, and those words join the history at the top', async () => {
    place();
    await openSearched();
    await type('lo');
    await act(async () => void fireEvent.submit(field().form!));
    await flush();
    expect(search).toHaveBeenCalledWith({ query: 'lo', anyCategory: true });
    expect(useWatchSearch.getState().open).toBe(true);
    expect(useSearchHistory.getState().items[0]).toMatchObject({ words: 'lo', results: 1 });
  });

  it('a pasted link closes the panel as before and is never kept', async () => {
    place();
    await openSearched();
    await type('https://youtu.be/Ab3dEfGh1jQ');
    expect(panel()).toBeNull();
    await act(async () => void fireEvent.submit(field().form!));
    await flush();
    expect(search).not.toHaveBeenCalled();
    expect(useSearchHistory.getState().items).toHaveLength(4);
  });

  it('typing on Played still closes the panel, as today', async () => {
    place();
    await act(async () => field().focus());
    await flush();
    await type('lo');
    expect(panel()).toBeNull();
  });

  it('Down moves from the box into the rows, Up walks back to the box, the box keeping its words', async () => {
    place();
    await openSearched();
    await act(async () => field().focus());
    await type('lo');
    await key(field(), 'ArrowDown');
    expect(active()).toBe(rows()[0]);
    await key(rows()[0]!, 'ArrowDown');
    expect(active()).toBe(rows()[1]);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0]);
    await key(rows()[1]!, 'ArrowUp');
    await key(rows()[0]!, 'ArrowUp');
    expect(active()).toBe(field());
    expect(field().value).toBe('lo');
    expect(panel()).not.toBeNull();
  });
});

describe('the result count follows the current request only', () => {
  it('an older answer for the same words that comes back last does not overwrite the newer count', async () => {
    const waiting: ((page: unknown) => void)[] = [];
    mocks.set('wall2_youtube_search', () => new Promise((resolve) => waiting.push(resolve)));
    const page = (n: number) => ({ items: Array.from({ length: n }, (_, i) => ({ id: `Ab3dEfGh1j${i}`, title: `Found ${i}`, channel: 'Somewhere' })), next: null });
    let older: Promise<void> = Promise.resolve();
    let newer: Promise<void> = Promise.resolve();
    await act(async () => {
      older = runWatchSearch('jazz piano live');
      newer = runWatchSearch('jazz piano live');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(waiting).toHaveLength(2);
    // The newer request answers first with 3, then the older one with 7.
    await act(async () => {
      waiting[1]!(page(3));
      await newer;
      waiting[0]!(page(7));
      await older;
    });
    const entry = useSearchHistory.getState().items.find((e) => e.words === 'jazz piano live');
    expect(entry?.results).toBe(3);
    expect(useWatchSearch.getState().found?.items).toHaveLength(3);
  });
});
