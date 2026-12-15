import { chipCounts, filterItems, sortItems, type ChipCounts, type ChipId, type ListSort, type LiveIds, type NewestAt } from './listView';
import type { OwnLists, OwnVideo } from './ownLists';
import { spanText } from './OwnParts';
import type { SavedItem } from './saved';
import type { WatchTag } from './tagSet';

/** What the library's rail has chosen: everything, what played, what never did, a kind or tag chip, or one of the owner's own playlists. */
export type RailPick = 'all' | 'recent' | 'never' | ChipId | `own:${string}`;

export const ALL_PICK: RailPick = 'all';

export function ownPick(id: string): RailPick {
  return `own:${id}`;
}

export function pickedList(pick: RailPick): string | null {
  return pick.startsWith('own:') ? pick.slice(4) : null;
}

export interface RailCounts extends ChipCounts {
  recent: number;
  never: number;
  /** The owner's own playlists with the videos in each, in saved order. */
  lists: { id: string; name: string; count: number }[];
}

export function railCounts(items: readonly SavedItem[], lists: OwnLists, set: readonly WatchTag[] = []): RailCounts {
  const base = chipCounts(items, set);
  const played = items.filter((i) => i.lastPlayedAt !== undefined).length;
  return {
    ...base,
    recent: played,
    never: items.length - played,
    lists: items.filter((i) => i.kind === 'own').map((i) => ({ id: i.id, name: i.label, count: lists[i.id]?.items.length ?? 0 })),
  };
}

/** True when the pick still means something (a tag or playlist that is gone does not). */
export function pickExists(counts: RailCounts, pick: RailPick): boolean {
  if (pick === 'all' || pick === 'recent' || pick === 'never') return true;
  if (pick.startsWith('own:')) return counts.lists.some((l) => l.id === pick.slice(4));
  if (pick.startsWith('tag:')) return counts.tags.some((t) => t.chip === pick);
  if (pick === 'channel') return counts.channel > 0;
  return pick !== 'twitch' || counts.twitch > 0;
}

/** The saved items under a rail pick that match the typed words, in the order asked (`keep`: the row whose menu is open stays in). A picked own playlist shows its videos instead (`playlistVideos`). */
export function libraryItems(items: readonly SavedItem[], pick: RailPick, text: string, sort: ListSort, live?: LiveIds, newestAt?: NewestAt, keep: string | null = null): SavedItem[] {
  if (pick.startsWith('own:')) return [];
  let pool = items;
  let chip: ChipId = 'all';
  if (pick === 'recent') pool = items.filter((i) => i.lastPlayedAt !== undefined);
  else if (pick === 'never') pool = items.filter((i) => i.lastPlayedAt === undefined);
  else if (pick !== 'all') chip = pick as ChipId;
  return sortItems(filterItems(pool, chip, text, keep), sort, live, newestAt);
}

/** The videos of an own playlist as rows (a saved video that is in the list keeps its saved name); the typed words filter them. */
export function playlistVideos(items: readonly SavedItem[], lists: OwnLists, id: string, text: string): SavedItem[] {
  const named = new Map(items.filter((i) => i.kind === 'video').map((i) => [i.id, i]));
  const rows = (lists[id]?.items ?? []).map((v: OwnVideo) => {
    const own = named.get(v.id);
    const label = own?.label ?? v.title ?? v.id;
    const row: SavedItem = { kind: 'video', id: v.id, label };
    const seconds = v.seconds ?? own?.seconds;
    if (seconds !== undefined) row.seconds = seconds;
    if (v.views != null) row.views = v.views;
    else if (own?.views !== undefined) row.views = own.views;
    return row;
  });
  return filterItems(rows, 'all', text);
}

/** "14 videos, 13 h 4 min in all"; the count alone while a length is unknown (a partial sum would read as the whole). */
export function playlistLine(videos: readonly OwnVideo[]): string {
  const n = `${videos.length} ${videos.length === 1 ? 'video' : 'videos'}`;
  if (videos.length === 0 || videos.some((v) => v.seconds === undefined)) return n;
  return `${n}, ${spanText(videos.reduce((s, v) => s + (v.seconds ?? 0), 0))} in all`;
}

