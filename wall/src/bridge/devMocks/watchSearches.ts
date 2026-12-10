import { resetSearches, SEARCH_HISTORY_KEY, type SearchEntry } from '../../unwind/watch/searchHistory';
import { knob } from './long';

/**
 * Dev only: `?wsearch=7|0|long` seeds the search history the Watch card's Searched tab shows (use with `watch=mock`; click
 * the empty search box, then Searched). Every search is invented.
 *   7      seven searches over the last week, newest first, with their result counts
 *   0      no searches yet
 *   long   searches of up to 100 characters and one long unbroken word, to check that nothing spills
 */
const MIN = 60_000;
const DAY = 86_400_000;

function entries(kind: string, now: number): SearchEntry[] {
  if (kind === '0') return [];
  if (kind === 'long') {
    return [
      { words: 'a very long search about harbour lights night trains and the slow way home across the water at dusk part two', at: now - 5 * MIN, results: 20 },
      { words: 'supercalifragilisticexpialidocious_and_other_unbreakable_words_in_one_single_search_string_too', at: now - 40 * MIN, results: 3 },
      { words: 'the full director cut with every deleted scene and the long commentary track remastered', at: now - DAY, results: 14 },
      { words: 'lofi', at: now - 2 * DAY, results: 20 },
      { words: 'night drive synthwave mix with rain on the window and a quiet street for working late', at: now - 3 * DAY, results: 1 },
    ].map((e) => ({ ...e, words: e.words.slice(0, 100) }));
  }
  return [
    { words: 'lofi beats to study', at: now - 32 * MIN, results: 18 },
    { words: 'night drive synthwave mix', at: now - 254 * MIN, results: 20 },
    { words: 'harbour lights documentary', at: now - DAY, results: 12 },
    { words: 'power bi field parameters', at: now - 2 * DAY, results: 20 },
    { words: 'speedrun any percent world record', at: now - 3 * DAY, results: 9 },
    { words: 'jazz piano live', at: now - 4 * DAY, results: 20 },
    { words: 'lofi hip hop radio', at: now - 5 * DAY, results: 20 },
  ];
}

/** Seeds the search history from `?wsearch=`, before the first read of the panel. */
export function registerWatchSearchMocks(): void {
  const kind = knob('wsearch');
  if (kind !== '7' && kind !== '0' && kind !== 'long') return;
  const list = entries(kind, Date.now());
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(list));
  } catch {
    /* a page without storage shows none */
  }
  resetSearches(list);
}
