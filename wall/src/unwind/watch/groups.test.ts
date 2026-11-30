import { describe, expect, it } from 'vitest';
import { groupItems, isGroupBy } from './listView';
import { parseListView } from './listViewStore';
import type { SavedItem } from './saved';

const V = (n: number, extra: Partial<SavedItem> = {}): SavedItem => ({ kind: 'video', id: `Vid${String(n).padStart(8, '0')}`, label: `Video ${n}`, ...extra });
const ITEMS: SavedItem[] = [
  V(1, { tags: ['lofi', 'Focus'] }),
  { kind: 'live', id: 'Lofi_Live01', label: 'Rain radio', tags: ['lofi'] },
  { kind: 'playlist', id: 'PLmockPlaylist0001', label: 'Weekend list' },
  { kind: 'own', id: 'abcdefghijkl', label: 'Mine', tags: ['focus'] },
  { kind: 'own', id: 'zzzzzzzzzzzz', label: 'Empty one' },
  V(2),
  V(3),
];
const ids = (g: { items: SavedItem[] }) => g.items.map((i) => i.id);

describe('groupItems', () => {
  it('none is one group of everything, and nothing when there is nothing', () => {
    expect(groupItems(ITEMS, 'none')).toHaveLength(1);
    expect(groupItems([], 'none')).toEqual([]);
  });

  it('type: Live, Videos, Playlists (YouTube and own), Twitch, empty groups hidden', () => {
    const g = groupItems(ITEMS, 'type');
    expect(g.map((x) => x.name)).toEqual(['Live', 'Videos', 'Playlists']);
    expect(g[2]!.items.map((i) => i.label)).toEqual(['Weekend list', 'Mine', 'Empty one']);
    expect(groupItems([V(1)], 'type').map((x) => x.name)).toEqual(['Videos']);
  });

  it('tag: a group for each tag, most used first, an item in each of its tags, then Untagged', () => {
    const g = groupItems(ITEMS, 'tag');
    expect(g.map((x) => x.name)).toEqual(['#Focus', '#lofi', 'Untagged']);
    expect(ids(g[1]!)).toEqual([V(1).id, 'Lofi_Live01']);
    expect(ids(g[0]!)).toEqual([V(1).id, 'abcdefghijkl']);
    expect(g[2]!.items).toHaveLength(4);
    expect(g.flatMap(ids).filter((i) => i === V(1).id)).toHaveLength(2);
  });

  it('tag: no Untagged group when every item has a tag', () => {
    expect(groupItems([V(1, { tags: ['a'] })], 'tag').map((x) => x.name)).toEqual(['#a']);
  });

  it('playlist: one group for each saved own list with its saved videos, then Not in a playlist', () => {
    const lists = { abcdefghijkl: { items: [{ id: V(2).id }, { id: V(3).id }, { id: 'notsavedxxx' }] }, zzzzzzzzzzzz: { items: [{ id: 'notsavedxxx' }] } };
    const g = groupItems(ITEMS, 'playlist', lists);
    expect(g.map((x) => x.name)).toEqual(['Mine', 'Not in a playlist']);
    expect(ids(g[0]!)).toEqual([V(2).id, V(3).id]);
    expect(g[1]!.items.map((i) => i.label)).toEqual(['Video 1', 'Rain radio', 'Weekend list', 'Mine', 'Empty one']);
  });

  it('playlist: a video in two lists shows in both', () => {
    const lists = { abcdefghijkl: { items: [{ id: V(2).id }] }, zzzzzzzzzzzz: { items: [{ id: V(2).id }] } };
    const g = groupItems(ITEMS, 'playlist', lists);
    expect(g.map((x) => x.name)).toEqual(['Mine', 'Empty one', 'Not in a playlist']);
    expect(ids(g[0]!)).toEqual(ids(g[1]!));
  });

  it('playlist: with no own lists everything is Not in a playlist', () => {
    expect(groupItems([V(1)], 'playlist').map((x) => x.name)).toEqual(['Not in a playlist']);
  });
});

describe('the saved grouping', () => {
  it('defaults to none and reads only known choices', () => {
    expect(parseListView(null).group).toBe('none');
    expect(parseListView(JSON.stringify({ group: 'tag' })).group).toBe('tag');
    expect(parseListView(JSON.stringify({ group: 'sideways' })).group).toBe('none');
    expect(isGroupBy('playlist')).toBe(true);
    expect(isGroupBy('x')).toBe(false);
  });
});
