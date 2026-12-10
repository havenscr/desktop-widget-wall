import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearSearches,
  matchParts,
  matchSearches,
  noteSearchResults,
  pruneSearches,
  readSearches,
  recordSearch,
  removeSearch,
  resetSearches,
  searchedLabel,
  searchMeta,
  useSearchHistory,
  SEARCH_HISTORY_KEY,
  SEARCH_HISTORY_MAX,
  type SearchEntry,
} from './searchHistory';

const NOW = new Date(2026, 10, 11, 20, 24).getTime();
const DAY = 86_400_000;
const words = () => useSearchHistory.getState().items.map((e) => e.words);
const stored = () => JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) ?? '[]') as SearchEntry[];

beforeEach(() => {
  localStorage.clear();
  resetSearches();
});
afterEach(() => {
  localStorage.clear();
  resetSearches();
});

describe('the search history store', () => {
  it('keeps words newest first, in storage on this wall', () => {
    recordSearch('lofi beats', NOW - 2000);
    recordSearch('jazz piano', NOW - 1000);
    expect(words()).toEqual(['jazz piano', 'lofi beats']);
    expect(stored().map((e) => e.words)).toEqual(['jazz piano', 'lofi beats']);
  });

  it('a repeat of the same words (case and spaces ignored) moves to the top, never a second entry, and keeps its count', () => {
    recordSearch('Lofi Beats', NOW - 3000);
    noteSearchResults('lofi beats', 18);
    recordSearch('jazz piano', NOW - 2000);
    recordSearch('  lofi   BEATS ', NOW - 1000);
    expect(words()).toEqual(['lofi BEATS', 'jazz piano']);
    expect(useSearchHistory.getState().items[0]).toEqual({ words: 'lofi BEATS', at: NOW - 1000, results: 18 });
  });

  it('keeps 30 days and 50 entries at most', () => {
    recordSearch('too old', NOW - 31 * DAY);
    recordSearch('recent', NOW - 29 * DAY);
    pruneSearches(NOW);
    expect(words()).toEqual(['recent']);
    for (let i = 0; i < 60; i += 1) recordSearch(`search ${i}`, NOW - (60 - i) * 1000);
    expect(words()).toHaveLength(SEARCH_HISTORY_MAX);
    expect(words()[0]).toBe('search 59');
    expect(words()[49]).toBe('search 10');
    expect(words()).not.toContain('recent');
    // What storage holds is read back with the same limits.
    const old = [{ words: 'old', at: NOW - 31 * DAY }, { words: 'kept', at: NOW - 29 * DAY, results: 4 }];
    expect(readSearches(JSON.stringify(old), NOW)).toEqual([{ words: 'kept', at: NOW - 29 * DAY, results: 4 }]);
  });

  it('never keeps a link, only words', () => {
    recordSearch('https://www.youtube.com/watch?v=Ab3dEfGh1jK', NOW);
    recordSearch('youtu.be/Ab3dEfGh1jK', NOW);
    recordSearch('twitch.tv/somechannel', NOW);
    recordSearch('   ', NOW);
    expect(words()).toEqual([]);
    recordSearch('node.js tutorial', NOW);
    expect(words()).toEqual(['node.js tutorial']);
  });

  it('removes one, and clears all', () => {
    recordSearch('one', NOW - 3000);
    recordSearch('two', NOW - 2000);
    recordSearch('three', NOW - 1000);
    removeSearch('TWO');
    expect(words()).toEqual(['three', 'one']);
    expect(stored().map((e) => e.words)).toEqual(['three', 'one']);
    clearSearches();
    expect(words()).toEqual([]);
    expect(stored()).toEqual([]);
  });

  it('reads corrupt storage as empty and drops bad entries', () => {
    expect(readSearches('{nope', NOW)).toEqual([]);
    expect(readSearches('{"a":1}', NOW)).toEqual([]);
    const raw = JSON.stringify([{ words: 'ok', at: NOW - 1000, results: -2 }, { words: 5, at: NOW }, { words: 'x'.repeat(101), at: NOW }, { words: 'no time' }]);
    expect(readSearches(raw, NOW)).toEqual([{ words: 'ok', at: NOW - 1000 }]);
  });
});

describe('loading', () => {
  it('drops a link found in storage, keeping the words around it', () => {
    const raw = JSON.stringify([
      { words: 'lofi beats', at: NOW - 1000, results: 18 },
      { words: 'https://www.youtube.com/watch?v=Ab3dEfGh1jK', at: NOW - 2000, results: 1 },
      { words: 'youtu.be/Ab3dEfGh1jK', at: NOW - 3000 },
      { words: 'twitch.tv/somechannel', at: NOW - 4000 },
      { words: 'node.js tutorial', at: NOW - 5000 },
    ]);
    expect(readSearches(raw, NOW).map((e) => e.words)).toEqual(['lofi beats', 'node.js tutorial']);
  });
});

describe('row text and matching', () => {
  it('words the time and the count', () => {
    expect(searchedLabel(new Date(2026, 10, 11, 19, 52).getTime(), NOW)).toBe('Today, 7:52 PM');
    expect(searchedLabel(new Date(2026, 10, 10, 9, 0).getTime(), NOW)).toBe('Yesterday');
    expect(searchedLabel(new Date(2026, 10, 9, 9, 0).getTime(), NOW)).toBe('Mon');
    expect(searchedLabel(new Date(2026, 9, 20, 9, 0).getTime(), NOW)).toBe('Oct 20');
    expect(searchMeta({ words: 'a', at: new Date(2026, 10, 11, 19, 52).getTime(), results: 18 }, NOW)).toBe('Today, 7:52 PM · 18 results');
    expect(searchMeta({ words: 'a', at: NOW - DAY, results: 1 }, NOW)).toBe('Yesterday · 1 result');
    expect(searchMeta({ words: 'a', at: NOW - DAY }, NOW)).toBe('Yesterday');
  });

  it('filters to the searches holding the typed text and splits out the match', () => {
    const items: SearchEntry[] = [{ words: 'lofi beats to study', at: 3 }, { words: 'jazz piano', at: 2 }, { words: 'Lofi hip hop radio', at: 1 }];
    expect(matchSearches(items, 'LO').map((e) => e.words)).toEqual(['lofi beats to study', 'Lofi hip hop radio']);
    expect(matchSearches(items, '  ').map((e) => e.words)).toHaveLength(3);
    expect(matchParts('Lofi hip hop radio', 'lo')).toEqual({ before: '', hit: 'Lo', after: 'fi hip hop radio' });
    expect(matchParts('jazz piano', 'lo')).toBeNull();
  });
});
