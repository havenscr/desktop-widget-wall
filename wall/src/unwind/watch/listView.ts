import { kindName, refKey } from './links';
import { cleanTag, type SavedItem } from './saved';
import { tagOf, type WatchTag } from './tagSet';

/** One collator for every name order: case and accents ignored, digits in order. */
const COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** The sorts of the Watch list. `recent` is the stored order (a new item goes to the top), so it needs no stamp. */
export type ListSort = 'recent' | 'uploaded' | 'played' | 'plays' | 'name' | 'longest' | 'views';

export const SORTS: readonly { id: ListSort; label: string; short: string }[] = [
  { id: 'recent', label: 'Newest saved', short: 'Saved' },
  { id: 'uploaded', label: 'Newest uploaded', short: 'Uploaded' },
  { id: 'played', label: 'Last played', short: 'Played' },
  { id: 'plays', label: 'Most played', short: 'Plays' },
  { id: 'name', label: 'Name, A to Z', short: 'Name' },
  { id: 'longest', label: 'Longest first', short: 'Length' },
  { id: 'views', label: 'Most viewed', short: 'Views' },
];
export const DEFAULT_SORT: ListSort = 'recent';

export function isSort(v: unknown): v is ListSort {
  return typeof v === 'string' && SORTS.some((s) => s.id === v);
}

/** A chip: everything, one kind, or one tag (`tag:` and the tag in lower case). */
export type ChipId = 'all' | 'live' | 'video' | 'playlist' | 'twitch' | 'channel' | `tag:${string}`;
export const ALL_CHIP: ChipId = 'all';

export function isChip(v: unknown): v is ChipId {
  if (typeof v !== 'string') return false;
  if (v === 'all' || v === 'live' || v === 'video' || v === 'playlist' || v === 'twitch' || v === 'channel') return true;
  return v.startsWith('tag:') && v.length > 4 && v.length <= 4 + 24 * 2 && v === `tag:${cleanTag(v.slice(4)).toLowerCase()}`;
}

export function tagChip(tag: string): ChipId {
  return `tag:${tag.toLowerCase()}`;
}

/** The kind chips are "Playlists" for both a YouTube playlist and a playlist of the owner's own. */
function kindChip(item: SavedItem): ChipId {
  switch (item.kind) {
    case 'live':
      return 'live';
    case 'twitch':
      return 'twitch';
    case 'channel':
      return 'channel';
    case 'playlist':
    case 'own':
      return 'playlist';
    default:
      return 'video';
  }
}

function hasTag(item: SavedItem, lower: string): boolean {
  return (item.tags ?? []).some((t) => t.toLowerCase() === lower);
}

function inChip(item: SavedItem, chip: ChipId): boolean {
  if (chip === 'all') return true;
  if (chip.startsWith('tag:')) return hasTag(item, chip.slice(4));
  return kindChip(item) === chip;
}

export interface ChipCounts {
  all: number;
  live: number;
  video: number;
  playlist: number;
  twitch: number;
  channel: number;
  /** Each tag in use once: the curated set's in its order, then any other (as first written), the most used first, then A to Z. */
  tags: { chip: ChipId; name: string; count: number }[];
}

export function chipCounts(items: readonly SavedItem[], set: readonly WatchTag[] = []): ChipCounts {
  const out: ChipCounts = { all: items.length, live: 0, video: 0, playlist: 0, twitch: 0, channel: 0, tags: [] };
  const tags = new Map<string, { name: string; count: number }>();
  for (const i of items) {
    const k = kindChip(i);
    if (k === 'live' || k === 'video' || k === 'playlist' || k === 'twitch' || k === 'channel') out[k] += 1;
    for (const t of i.tags ?? []) {
      const low = t.toLowerCase();
      const seen = tags.get(low);
      if (seen) seen.count += 1;
      else tags.set(low, { name: t, count: 1 });
    }
  }
  const rank = new Map(set.map((t, i) => [t.name.toLowerCase(), i]));
  const at = (low: string) => rank.get(low) ?? set.length;
  out.tags = [...tags.entries()]
    .sort(([x, a], [y, b]) => at(x) - at(y) || b.count - a.count || COLLATOR.compare(a.name, b.name))
    .map(([low, v]) => ({ chip: tagChip(low), name: tagOf(set, v.name).name, count: v.count }));
  return out;
}

/** True when the chip still means something in this list (a tag that was removed from every item does not). */
export function chipExists(counts: ChipCounts, chip: ChipId): boolean {
  if (chip === 'all') return true;
  if (chip.startsWith('tag:')) return counts.tags.some((t) => t.chip === chip);
  // Twitch and Channels have a chip only while one is saved; the other kind chips are always there.
  if (chip === 'channel') return counts.channel > 0;
  return chip !== 'twitch' || counts.twitch > 0;
}

/** The words typed in the field: each one must be found in the label, a tag or the kind's name. */
function matches(item: SavedItem, words: readonly string[]): boolean {
  if (words.length === 0) return true;
  const hay = [item.label, kindName(item.kind), ...(item.tags ?? [])].join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function wordsOf(text: string): string[] {
  return text.toLowerCase().split(/\s+/).map((w) => w.replace(/^#+/, '')).filter(Boolean);
}

/**
 * The items under a chip that match the typed words, in stored order. `keep` is a key that stays in whatever the
 * filter says (the item whose name field is open must not vanish under the owner).
 */
export function filterItems(items: readonly SavedItem[], chip: ChipId, text: string, keep: string | null = null): SavedItem[] {
  const words = wordsOf(text);
  return items.filter((i) => (keep !== null && refKey(i) === keep) || (inChip(i, chip) && matches(i, words)));
}

/** When a channel's newest upload went up (seconds since 1970), or undefined when none is known; the sort reads a channel's date through this. */
export type NewestAt = (item: SavedItem) => number | undefined;

/** The UTC day (YYYY-MM-DD) of a time in seconds, or undefined. */
function dayOfSeconds(at: number | undefined): string | undefined {
  return at === undefined || !Number.isFinite(at) ? undefined : new Date(at * 1000).toISOString().slice(0, 10);
}

const NUMBER: Partial<Record<ListSort, (i: SavedItem) => number | undefined>> = {
  played: (i) => i.lastPlayedAt,
  plays: (i) => i.plays,
  longest: (i) => i.seconds,
  views: (i) => i.views,
};

/** The items in the order asked. Ties and items without the value stay in stored order; those without it come last. */
export function sortItems(items: readonly SavedItem[], sort: ListSort, live?: LiveIds, newestAt?: NewestAt): SavedItem[] {
  if (sort === 'recent') return [...items];
  const rows = items.map((item, at) => ({ item, at }));
  if (sort === 'uploaded') {
    // Videos YouTube says are live right now first (`live`; a /live/ link alone does not count, it may be an archived broadcast), then the newest upload; items with no known day (Twitch, playlists, not looked up yet) keep stored order at the end.
    // A channel sorts by the day of its newest upload (`newestAt`, from the feeds), the same day string a video carries.
    const day = (i: SavedItem) => (i.kind === 'channel' ? dayOfSeconds(newestAt?.(i)) : i.uploaded);
    const tier = (i: SavedItem) => (isLiveNow(i, live) ? 0 : day(i) ? 1 : 2);
    rows.sort((a, b) => {
      const x = tier(a.item);
      const y = tier(b.item);
      if (x !== y) return x - y;
      if (x === 1 && day(a.item) !== day(b.item)) return day(a.item)! < day(b.item)! ? 1 : -1;
      return a.at - b.at;
    });
  } else if (sort === 'name') {
    rows.sort((a, b) => COLLATOR.compare(a.item.label, b.item.label) || a.at - b.at);
  } else {
    const get = NUMBER[sort]!;
    rows.sort((a, b) => {
      const x = get(a.item);
      const y = get(b.item);
      if (x === undefined || y === undefined) return x === y ? a.at - b.at : x === undefined ? 1 : -1;
      return y - x || a.at - b.at;
    });
  }
  return rows.map((r) => r.item);
}

/** What the count line says: "62 saved", or "7 of 62" while a chip or words narrow the list. */
export function countLine(shown: number, total: number, narrowed: boolean): string {
  return narrowed ? `${shown} of ${total}` : `${total} saved`;
}

/** How the grown card folds its rows: not at all, by what each item is, by its tags, or by the own playlist it sits in. */
export type GroupBy = 'none' | 'type' | 'tag' | 'playlist';
export const GROUP_CHOICES: readonly { id: Exclude<GroupBy, 'none'>; label: string; tip: string }[] = [
  { id: 'type', label: 'Type', tip: 'Group by type: Live, Videos, Playlists, Twitch' },
  { id: 'tag', label: 'Tag', tip: 'Group by tag: an item sits in each of its tags' },
  { id: 'playlist', label: 'Playlist', tip: 'Group by your playlists: the saved videos in each' },
];

export function isGroupBy(v: unknown): v is GroupBy {
  return v === 'none' || GROUP_CHOICES.some((g) => g.id === v);
}

/** One group of the grown list: a stable id (for folding), the name on its header and its items in the order given. */
export interface ItemGroup {
  id: string;
  name: string;
  items: SavedItem[];
  /** The tag this group is, when grouping by tag: its header wears the tag's icon and colour. */
  tag?: string;
}

/** The part of an own playlist that grouping reads: the ids of its videos. */
export type OwnVideoIds = Record<string, { items: readonly { id: string }[] }>;

const TYPE_GROUPS: readonly { chip: ChipId; name: string }[] = [
  { chip: 'live', name: 'Live' },
  { chip: 'video', name: 'Videos' },
  { chip: 'playlist', name: 'Playlists' },
  { chip: 'channel', name: 'Channels' },
  { chip: 'twitch', name: 'Twitch' },
];

/**
 * The items in groups, each group keeping the order of `items`; a group with nothing in it is left out. `none` is one
 * group holding everything. Type: Live, Videos, Playlists (YouTube and own), Twitch. Tag: one group for each tag in use
 * (`set` order, then tags the set does not hold), an item in each of its tags, then Untagged. Playlist: one group for each saved own playlist that holds
 * saved videos, the videos in it (a video in two playlists shows in both), then Not in a playlist for everything else.
 */
export function groupItems(items: readonly SavedItem[], by: GroupBy, lists: OwnVideoIds = {}, set: readonly WatchTag[] = []): ItemGroup[] {
  if (by === 'none') return items.length ? [{ id: 'all', name: 'All', items: [...items] }] : [];
  let groups: ItemGroup[];
  if (by === 'type') {
    groups = TYPE_GROUPS.map((g) => ({ id: `type:${g.chip}`, name: g.name, items: items.filter((i) => kindChip(i) === g.chip) }));
  } else if (by === 'tag') {
    const counts = chipCounts(items, set).tags;
    groups = counts.map((t) => ({ id: t.chip, name: t.name, tag: t.name, items: items.filter((i) => hasTag(i, t.chip.slice(4))) }));
    groups.push({ id: 'untagged', name: 'Untagged', items: items.filter((i) => (i.tags ?? []).length === 0) });
  } else {
    const held = new Set<string>();
    groups = items
      .filter((l) => l.kind === 'own')
      .map((l) => {
        const ids = new Set((lists[l.id]?.items ?? []).map((v) => v.id));
        const inside = items.filter((i) => i.kind === 'video' && ids.has(i.id));
        for (const i of inside) held.add(refKey(i));
        return { id: `own:${l.id}`, name: l.label, items: inside };
      });
    groups.push({ id: 'none-of', name: 'Not in a playlist', items: items.filter((i) => !held.has(refKey(i))) });
  }
  return groups.filter((g) => g.items.length > 0);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_MS = 86_400_000;

/** Local calendar days from `then` to `now` (start of day to start of day, so a DST change or midnight never shifts it); never negative. */
function calendarDays(then: number, now: number): number {
  const a = new Date(then);
  const b = new Date(now);
  return Math.max(0, Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY_MS));
}

/**
 * How long ago an upload went up, for a channel row's line: `today`, `2d ago` (1 to 6 calendar days), `3w ago` (1 to 4 weeks),
 * then the date (`Mar 3`, the year too when it is not this year). `at` is seconds since 1970.
 */
export function agoText(at: number, now: number): string {
  const days = calendarDays(at * 1000, now);
  if (days < 1) return 'today';
  if (days < 7) return `${days}d ago`;
  if (days < 35) return `${Math.floor(days / 7)}w ago`;
  const d = new Date(at * 1000);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() === new Date(now).getFullYear() ? '' : `, ${d.getFullYear()}`}`;
}

/** The ids of videos YouTube says are streaming live right now (never stored: a broadcast ends). */
export type LiveIds = ReadonlySet<string>;

/** True when YouTube's details say this video or stream is live right now; unknown counts as not live. */
export function isLiveNow(item: SavedItem, live?: LiveIds): boolean {
  return (item.kind === 'video' || item.kind === 'live') && !!live?.has(item.id);
}

/** The year of the local calendar day `now` falls on, read from the day string (the same form an upload day has). */
function thisYear(now: number): number {
  const d = new Date(now);
  const day = `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return Number(day.slice(0, 4));
}

/** The upload day of an item as numbers (month is 0 based), or null when it has none. */
function uploadedOf(item: SavedItem): { year: number; month: number; day: number } | null {
  const m = item.uploaded ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(item.uploaded) : null;
  return m ? { year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) } : null;
}

type Age = { unit: 'today' } | { unit: 'd' | 'w'; n: number } | { unit: 'date' };

function ageOf(item: SavedItem, sort: ListSort, now: number): Age | null {
  if (sort !== 'recent' || item.addedAt === undefined) return null;
  const days = calendarDays(item.addedAt, now);
  if (days < 1) return { unit: 'today' };
  if (days < 7) return { unit: 'd', n: days };
  if (days < 35) return { unit: 'w', n: Math.floor(days / 7) };
  return { unit: 'date' };
}

/**
 * The small date a row carries under the sort in force. Under Newest uploaded: `Live` for a video that is live now (`live`), else `Nov 28` (the year too when it is not this year, in every view), else null. Under Newest saved: `saved today`, `saved 2d ago` (1 to 6 calendar
 * days), `saved 3w ago` (1 to 4 weeks), then `saved Mar 3` (the year too when it is not this year, unless `withYear` is off for
 * the picture views' narrow sub line). Days are local calendar days, so 23:55 yesterday reads `1d ago` at 00:05. A future
 * `addedAt` reads `saved today`. Null when the item has no `addedAt` (older items keep their place and show no date) or the sort has no date.
 */
export function rowDate(item: SavedItem, sort: ListSort, now: number, withYear = true, live?: LiveIds): string | null {
  if (sort === 'uploaded') {
    if (isLiveNow(item, live)) return 'Live';
    const u = uploadedOf(item);
    if (!u) return null;
    // An upload date keeps a year that is not this one in every view; `withYear` only trims the saved date.
    const year = u.year === thisYear(now) ? '' : `, ${u.year}`;
    return `${MONTHS[u.month]} ${u.day}${year}`;
  }
  const age = ageOf(item, sort, now);
  if (!age) return null;
  if (age.unit === 'today') return 'saved today';
  if (age.unit !== 'date') return `saved ${age.n}${age.unit} ago`;
  const at = new Date(item.addedAt!);
  const year = !withYear || at.getFullYear() === new Date(now).getFullYear() ? '' : `, ${at.getFullYear()}`;
  return `saved ${MONTHS[at.getMonth()]} ${at.getDate()}${year}`;
}

/** The same date for a screen reader: words spelled out (`saved 2 days ago`, `saved 3 weeks ago`, `saved March 3`, the year when it is not this year). */
export function rowDateLong(item: SavedItem, sort: ListSort, now: number, live?: LiveIds): string | null {
  if (sort === 'uploaded') {
    if (isLiveNow(item, live)) return 'live now';
    const u = uploadedOf(item);
    if (!u) return null;
    const year = u.year === thisYear(now) ? '' : `, ${u.year}`;
    return `uploaded ${MONTHS_LONG[u.month]} ${u.day}${year}`;
  }
  const age = ageOf(item, sort, now);
  if (!age) return null;
  if (age.unit === 'today') return 'saved today';
  if (age.unit !== 'date') {
    const word = age.unit === 'd' ? 'day' : 'week';
    return `saved ${age.n} ${word}${age.n === 1 ? '' : 's'} ago`;
  }
  const at = new Date(item.addedAt!);
  const year = at.getFullYear() === new Date(now).getFullYear() ? '' : `, ${at.getFullYear()}`;
  return `saved ${MONTHS_LONG[at.getMonth()]} ${at.getDate()}${year}`;
}

/** The accessible name of a row's play button: the title, then the saved or uploaded date when one shows. */
export function rowName(item: SavedItem, sort: ListSort, now: number, live?: LiveIds): string {
  const when = rowDateLong(item, sort, now, live);
  return `${when ? `${item.label}, ${when}` : item.label}${tagWords(item.tags)}`;
}

/** The end of a row's accessible name: every tag it has (the dots show at most three), or nothing. */
export function tagWords(tags: readonly string[] | undefined): string {
  return tags?.length ? `, tagged ${tags.join(', ')}` : '';
}
