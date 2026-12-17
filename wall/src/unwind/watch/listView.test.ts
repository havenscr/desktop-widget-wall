import { describe, expect, it } from 'vitest';
import { chipCounts, chipExists, countLine, filterItems, isChip, isSort, rowDate, rowDateLong, rowName, SORTS, sortItems, tagChip, wordsOf } from './listView';
import { LISTVIEW_KEY, parseListView } from './listViewStore';
import type { SavedItem } from './saved';

const V = (n: number, extra: Partial<SavedItem> = {}): SavedItem => ({ kind: 'video', id: `Vid${String(n).padStart(8, '0')}`, label: `Video ${n}`, ...extra });
const ITEMS: SavedItem[] = [
  V(1, { tags: ['lofi', 'Focus'], plays: 3, lastPlayedAt: 1_700_000_000_000, seconds: 300, views: 50 }),
  { kind: 'live', id: 'Lofi_Live01', label: 'Rain radio', tags: ['lofi'], plays: 9, lastPlayedAt: 1_800_000_000_000 },
  { kind: 'playlist', id: 'PLmockPlaylist0001', label: 'Weekend list' },
  { kind: 'own', id: 'abcdefghijkl', label: 'Mine', named: true, tags: ['focus'] },
  { kind: 'twitch', id: 'pixel_harbor', label: 'Harbor channel' },
  V(2, { label: 'apple video', seconds: 900, views: 5000 }),
  V(3, { label: 'Zebra video', plays: 3, lastPlayedAt: 1_750_000_000_000, seconds: 900 }),
];

describe('chipCounts', () => {
  it('counts each kind, own and YouTube playlists together, and tags by use', () => {
    const c = chipCounts(ITEMS);
    expect(c).toMatchObject({ all: 7, live: 1, video: 3, playlist: 2, twitch: 1 });
    expect(c.tags.map((t) => [t.name, t.count])).toEqual([['Focus', 2], ['lofi', 2]]);
    expect(c.tags[0]!.chip).toBe('tag:focus');
  });
  it('merges tags that differ only in case, keeping the first spelling', () => {
    const c = chipCounts([V(1, { tags: ['Focus'] }), V(2, { tags: ['focus'] })]);
    expect(c.tags).toEqual([{ chip: 'tag:focus', name: 'Focus', count: 2 }]);
  });
  it('has no Twitch chip meaning without one, and drops a tag nobody has', () => {
    const c = chipCounts([V(1)]);
    expect(chipExists(c, 'twitch')).toBe(false);
    expect(chipExists(c, 'live')).toBe(true);
    expect(chipExists(c, tagChip('lofi'))).toBe(false);
    expect(chipExists(c, 'all')).toBe(true);
  });
});

describe('filterItems', () => {
  const ids = (xs: SavedItem[]) => xs.map((i) => i.label);
  it('All keeps everything in stored order', () => {
    expect(filterItems(ITEMS, 'all', '')).toEqual(ITEMS);
  });
  it('each kind chip keeps its kind', () => {
    expect(ids(filterItems(ITEMS, 'live', ''))).toEqual(['Rain radio']);
    expect(ids(filterItems(ITEMS, 'video', ''))).toEqual(['Video 1', 'apple video', 'Zebra video']);
    expect(ids(filterItems(ITEMS, 'playlist', ''))).toEqual(['Weekend list', 'Mine']);
    expect(ids(filterItems(ITEMS, 'twitch', ''))).toEqual(['Harbor channel']);
  });
  it('a tag chip keeps the items with that tag, in any case', () => {
    expect(ids(filterItems(ITEMS, 'tag:focus', ''))).toEqual(['Video 1', 'Mine']);
    expect(ids(filterItems(ITEMS, 'tag:lofi', ''))).toEqual(['Video 1', 'Rain radio']);
  });
  it('typed words filter by label, tag and kind, every word needed, any case', () => {
    expect(ids(filterItems(ITEMS, 'all', 'RAIN'))).toEqual(['Rain radio']);
    expect(ids(filterItems(ITEMS, 'all', '#lofi'))).toEqual(['Video 1', 'Rain radio']);
    expect(ids(filterItems(ITEMS, 'all', 'lofi live'))).toEqual(['Rain radio']);
    expect(ids(filterItems(ITEMS, 'all', 'twitch'))).toEqual(['Harbor channel']);
    expect(filterItems(ITEMS, 'all', 'nothing like this')).toEqual([]);
  });
  it('a chip and words work together', () => {
    expect(ids(filterItems(ITEMS, 'video', 'zebra'))).toEqual(['Zebra video']);
    expect(filterItems(ITEMS, 'live', 'zebra')).toEqual([]);
  });
  it('keeps the item whose key is asked for whatever the filter says', () => {
    expect(ids(filterItems(ITEMS, 'live', '', 'twitch:pixel_harbor'))).toEqual(['Rain radio', 'Harbor channel']);
  });
  it('wordsOf drops empty words and leading #', () => {
    expect(wordsOf('  #Lofi   mix ## ')).toEqual(['lofi', 'mix']);
  });
});

describe('sortItems', () => {
  const ids = (xs: SavedItem[]) => xs.map((i) => i.label);
  it('Newest saved keeps the stored order', () => {
    expect(sortItems(ITEMS, 'recent')).toEqual(ITEMS);
    expect(SORTS[0]).toEqual({ id: 'recent', label: 'Newest saved', short: 'Saved' });
  });
  it('Last played: newest first, never played last in stored order', () => {
    expect(ids(sortItems(ITEMS, 'played'))).toEqual(['Rain radio', 'Zebra video', 'Video 1', 'Weekend list', 'Mine', 'Harbor channel', 'apple video']);
  });
  it('Most played: more first, a tie keeps stored order, none last', () => {
    expect(ids(sortItems(ITEMS, 'plays')).slice(0, 3)).toEqual(['Rain radio', 'Video 1', 'Zebra video']);
    expect(ids(sortItems(ITEMS, 'plays')).slice(3)).toEqual(['Weekend list', 'Mine', 'Harbor channel', 'apple video']);
  });
  it('Name: A to Z without regard to case, numbers by value', () => {
    const items = [V(1, { label: 'item 10' }), V(2, { label: 'Item 9' }), V(3, { label: 'banana' }), V(4, { label: 'Apple' })];
    expect(ids(sortItems(items, 'name'))).toEqual(['Apple', 'banana', 'Item 9', 'item 10']);
  });
  it('Longest: more seconds first, a tie keeps stored order, no length last', () => {
    expect(ids(sortItems(ITEMS, 'longest'))).toEqual(['apple video', 'Zebra video', 'Video 1', 'Rain radio', 'Weekend list', 'Mine', 'Harbor channel']);
  });
  it('Most viewed: more views first, none last', () => {
    expect(ids(sortItems(ITEMS, 'views')).slice(0, 2)).toEqual(['apple video', 'Video 1']);
    expect(ids(sortItems(ITEMS, 'views')).slice(2)).toEqual(['Rain radio', 'Weekend list', 'Mine', 'Harbor channel', 'Zebra video']);
  });
  it('does not change the list it was given', () => {
    const copy = [...ITEMS];
    sortItems(ITEMS, 'name');
    expect(ITEMS).toEqual(copy);
  });
});

describe('the count line and the kept choice', () => {
  it('reads "62 saved", or "7 of 62" while narrowed', () => {
    expect(countLine(62, 62, false)).toBe('62 saved');
    expect(countLine(7, 62, true)).toBe('7 of 62');
  });
  it('knows its chips and sorts', () => {
    for (const c of ['all', 'live', 'video', 'playlist', 'twitch', 'tag:lofi']) expect(isChip(c)).toBe(true);
    for (const c of ['', 'tag:', 'tag:Lofi', 'tag:#x', 'other', 5, null]) expect(isChip(c)).toBe(false);
    expect(isSort('plays')).toBe(true);
    expect(isSort('best')).toBe(false);
  });
  it('reads a kept choice field by field and falls back to All and Recent', () => {
    expect(LISTVIEW_KEY).toBe('wall2-watch-listview');
    expect(parseListView(JSON.stringify({ chip: 'tag:lofi', sort: 'views' }))).toEqual({ chip: 'tag:lofi', sort: 'views', rest: 'list', hover: 'small', library: 'large', group: 'none' });
    expect(parseListView(JSON.stringify({ chip: 'bad', sort: 'views' }))).toEqual({ chip: 'all', sort: 'views', rest: 'list', hover: 'small', library: 'large', group: 'none' });
    expect(parseListView(JSON.stringify({ chip: 'live', sort: 7 }))).toEqual({ chip: 'live', sort: 'recent', rest: 'list', hover: 'small', library: 'large', group: 'none' });
    for (const raw of [null, '', 'not json', '5', 'null']) expect(parseListView(raw)).toEqual({ chip: 'all', sort: 'recent', rest: 'list', hover: 'small', library: 'large', group: 'none' });
  });
});

describe('Newest uploaded', () => {
  const U = (n: number, uploaded?: string, extra: Partial<SavedItem> = {}) => V(n, { ...(uploaded ? { uploaded } : {}), ...extra });
  it('is second in the sorts, labelled Newest uploaded', () => {
    expect(SORTS[1]).toEqual({ id: 'uploaded', label: 'Newest uploaded', short: 'Uploaded' });
    expect(isSort('uploaded')).toBe(true);
  });
  it('puts live-now videos first, then the newest upload, then items with no day in stored order', () => {
    const live = { kind: 'video', id: 'Lofi_Live01', label: 'Live', uploaded: '2020-01-01' } as SavedItem;
    const items = [U(1), U(2, '2023-01-05'), live, U(3, '2024-06-30'), { kind: 'twitch', id: 'pixel_harbor', label: 'T' } as SavedItem, U(4, '2023-01-05'), U(5)];
    expect(sortItems(items, 'uploaded', new Set(['Lofi_Live01'])).map((i) => i.label)).toEqual(['Live', 'Video 3', 'Video 2', 'Video 4', 'Video 1', 'T', 'Video 5']);
  });
  it('rowDate says Live, a day in this year, a day with its year, or nothing', () => {
    const NOW = new Date(2026, 11, 2, 12).getTime();
    expect(rowDate({ kind: 'live', id: 'Lofi_Live01', label: 'L' }, 'uploaded', NOW, true, new Set(['Lofi_Live01']))).toBe('Live');
    expect(rowDate(U(1, '2026-11-28'), 'uploaded', NOW)).toBe('Nov 28');
    expect(rowDate(U(1, '2023-03-05'), 'uploaded', NOW)).toBe('Mar 5, 2023');
    expect(rowDate(U(1), 'uploaded', NOW)).toBeNull();
  });
  it('lets only a video YouTube says is live now take the live tier; a /live/ link alone sorts like any video', () => {
    const arch = { kind: 'live', id: 'Lofi_Live01', label: 'Archived', uploaded: '2020-01-01' } as SavedItem;
    const items = [U(1, '2024-06-30'), arch, U(2)];
    expect(sortItems(items, 'uploaded').map((i) => i.label)).toEqual(['Video 1', 'Archived', 'Video 2']);
    const live = new Set([items[2]!.id]);
    expect(sortItems(items, 'uploaded', live).map((i) => i.label)).toEqual(['Video 2', 'Video 1', 'Archived']);
    const NOW = new Date(2026, 11, 2, 12).getTime();
    expect(rowDate(items[2]!, 'uploaded', NOW, true, live)).toBe('Live');
    expect(rowDateLong(items[2]!, 'uploaded', NOW, live)).toBe('live now');
    expect(rowDate(arch, 'uploaded', NOW)).toBe('Jan 1, 2020');
    expect(rowDateLong(arch, 'uploaded', NOW)).toBe('uploaded January 1, 2020');
  });
  it('keeps a non-current year on an upload date even with the year off, while the saved date still drops it', () => {
    const NOW = new Date(2026, 11, 2, 12).getTime();
    expect(rowDate(U(1, '2023-03-05'), 'uploaded', NOW, false)).toBe('Mar 5, 2023');
    expect(rowDate(U(1, '2026-03-05'), 'uploaded', NOW, false)).toBe('Mar 5');
    expect(rowDate(V(1, { addedAt: new Date(2023, 2, 5).getTime() }), 'recent', NOW, false)).toBe('saved Mar 5');
  });
});

describe('rowDate', () => {
  const NOW = new Date(2026, 11, 2, 12, 0, 0).getTime();
  const DAY = 86_400_000;
  const at = (ms: number) => V(1, { addedAt: NOW - ms });
  it('says how long ago an item was saved under Newest saved', () => {
    expect(rowDate(at(0), 'recent', NOW)).toBe('saved today');
    expect(rowDate(at(11 * 3_600_000), 'recent', NOW)).toBe('saved today');
    expect(rowDate(at(DAY), 'recent', NOW)).toBe('saved 1d ago');
    expect(rowDate(at(2 * DAY), 'recent', NOW)).toBe('saved 2d ago');
    expect(rowDate(at(6 * DAY), 'recent', NOW)).toBe('saved 6d ago');
    expect(rowDate(at(7 * DAY), 'recent', NOW)).toBe('saved 1w ago');
    expect(rowDate(at(21 * DAY), 'recent', NOW)).toBe('saved 3w ago');
    expect(rowDate(at(28 * DAY), 'recent', NOW)).toBe('saved 4w ago');
  });
  it('gives the day after four weeks, with the year when it is not this year', () => {
    expect(rowDate({ ...V(1), addedAt: new Date(2026, 2, 3).getTime() }, 'recent', NOW)).toBe('saved Mar 3');
    expect(rowDate({ ...V(1), addedAt: new Date(2025, 10, 28).getTime() }, 'recent', NOW)).toBe('saved Nov 28, 2025');
  });
  it('counts local calendar days: 23:55 yesterday is 1d ago at 00:05', () => {
    const now = new Date(2026, 11, 2, 0, 5).getTime();
    const late = { ...V(1), addedAt: new Date(2026, 11, 1, 23, 55).getTime() };
    expect(rowDate(late, 'recent', now)).toBe('saved 1d ago');
    expect(rowDate(late, 'recent', new Date(2026, 11, 1, 23, 58).getTime())).toBe('saved today');
    expect(rowDate({ ...V(1), addedAt: new Date(2026, 11, 1, 0, 1).getTime() }, 'recent', new Date(2026, 11, 1, 23, 59).getTime())).toBe('saved today');
  });
  it('is not shifted by a DST change or the year boundary', () => {
    // US spring forward 2026-03-08 and fall back 2026-11-01: a 23 h or 25 h day still counts as one day.
    for (const [from, to] of [[new Date(2026, 2, 7, 12), new Date(2026, 2, 8, 12)], [new Date(2026, 2, 8, 0, 30), new Date(2026, 2, 9, 0, 30)], [new Date(2026, 9, 31, 12), new Date(2026, 10, 1, 12)], [new Date(2026, 10, 1, 0, 30), new Date(2026, 10, 2, 0, 30)]]) {
      expect(rowDate({ ...V(1), addedAt: from.getTime() }, 'recent', to.getTime())).toBe('saved 1d ago');
    }
    expect(rowDate({ ...V(1), addedAt: new Date(2026, 11, 31, 23, 50).getTime() }, 'recent', new Date(2027, 0, 1, 0, 10).getTime())).toBe('saved 1d ago');
    expect(rowDate({ ...V(1), addedAt: new Date(2026, 11, 25, 12).getTime() }, 'recent', new Date(2027, 0, 1, 12).getTime())).toBe('saved 1w ago');
  });
  it('turns to a date at 35 days, not 34', () => {
    const base = new Date(2026, 11, 2, 12);
    const back = (d: number) => ({ ...V(1), addedAt: new Date(2026, 11, 2 - d, 12).getTime() });
    expect(rowDate(back(34), 'recent', base.getTime())).toBe('saved 4w ago');
    expect(rowDate(back(35), 'recent', base.getTime())).toBe('saved Oct 28');
    expect(rowDateLong(back(34), 'recent', base.getTime())).toBe('saved 4 weeks ago');
    expect(rowDateLong(back(35), 'recent', base.getTime())).toBe('saved October 28');
  });
  it('reads a future addedAt as today', () => {
    expect(rowDate(V(1, { addedAt: NOW + 3 * DAY }), 'recent', NOW)).toBe('saved today');
    expect(rowDateLong(V(1, { addedAt: NOW + 3 * DAY }), 'recent', NOW)).toBe('saved today');
  });
  it('can drop the year for a narrow line', () => {
    const old = { ...V(1), addedAt: new Date(2025, 10, 28).getTime() };
    expect(rowDate(old, 'recent', NOW, false)).toBe('saved Nov 28');
  });
  it('spells the date out for a screen reader and puts it in the accessible name', () => {
    expect(rowDateLong(at(0), 'recent', NOW)).toBe('saved today');
    expect(rowDateLong(at(DAY), 'recent', NOW)).toBe('saved 1 day ago');
    expect(rowDateLong(at(2 * DAY), 'recent', NOW)).toBe('saved 2 days ago');
    expect(rowDateLong(at(7 * DAY), 'recent', NOW)).toBe('saved 1 week ago');
    expect(rowDateLong(at(21 * DAY), 'recent', NOW)).toBe('saved 3 weeks ago');
    expect(rowDateLong({ ...V(1), addedAt: new Date(2026, 2, 3).getTime() }, 'recent', NOW)).toBe('saved March 3');
    expect(rowDateLong({ ...V(1), addedAt: new Date(2025, 10, 28).getTime() }, 'recent', NOW)).toBe('saved November 28, 2025');
    expect(rowName(at(2 * DAY), 'recent', NOW)).toBe(`${at(2 * DAY).label}, saved 2 days ago`);
    expect(rowName(at(2 * DAY), 'played', NOW)).toBe(at(2 * DAY).label);
  });
  it('is null without addedAt and under any other sort', () => {
    expect(rowDate(V(1), 'recent', NOW)).toBeNull();
    expect(rowDate(at(DAY), 'played', NOW)).toBeNull();
  });
});
