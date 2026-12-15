import { tagColor, tagIcon, type TagColor, type TagIcon } from './rowLook';
import { cleanTag, cleanTags, savedReadsWhole, trySaveSaved, type SavedItem } from './saved';

/**
 * The curated tags of the Watch list: a name, an icon and a colour each, in the owner's order. Only this set is stored here; an item keeps its
 * tags as plain names (`SavedItem.tags`), so an older build still reads them and a broken set never touches an item.
 */
export const TAGS_KEY = 'wall2-watch-tags';
/** Tags the set can hold. A tag past it stays on its items and still filters and groups. */
export const MAX_SET = 16;
/** The shape this build writes. A set with a higher number came from a newer build: it is read as far as it can be, and never written over. */
const SET_VERSION = 1;
/** Longer stored text is not read (16 tags take about 1000 characters). */
const MAX_TEXT = 8_000;

export interface WatchTag {
  name: string;
  icon: TagIcon;
  color: TagColor;
}

export const STARTER_TAGS: readonly WatchTag[] = [
  { name: 'Synthwave', icon: 'sunset', color: 'synth' },
  { name: 'Lofi', icon: 'coffee', color: 'ember' },
  { name: 'Focus', icon: 'focus', color: 'ocean' },
  { name: 'Sleep', icon: 'moon', color: 'frost' },
  { name: 'Gaming', icon: 'gamepad', color: 'mint' },
  { name: 'Long mix', icon: 'clock', color: 'amber' },
  { name: 'Live', icon: 'broadcast', color: 'red' },
  { name: 'Chill', icon: 'wave-sine', color: 'violet' },
];

export const sameTag = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** A list of tags made safe: names cleaned, no repeats in any case, known icons and colours (else the plain tag and grey), at most 16. */
export function cleanSet(v: readonly unknown[]): WatchTag[] {
  const out: WatchTag[] = [];
  for (const t of v) {
    if (out.length >= MAX_SET) break;
    if (!t || typeof t !== 'object') continue;
    const { name, icon, color } = t as Record<string, unknown>;
    const clean = typeof name === 'string' ? cleanTag(name) : '';
    if (!clean || out.some((o) => sameTag(o.name, clean))) continue;
    out.push({ name: clean, icon: tagIcon(icon), color: tagColor(color) });
  }
  return out;
}

/** The stored set, or null when the text is missing or broken (an empty set the owner made is a set). */
export function parseTagSet(raw: string | null): WatchTag[] | null {
  if (!raw || raw.length > MAX_TEXT) return null;
  try {
    const v = JSON.parse(raw) as { tags?: unknown } | null;
    if (!v || typeof v !== 'object' || !Array.isArray(v.tags)) return null;
    const tags = cleanSet(v.tags);
    return tags.length === 0 && v.tags.length > 0 ? null : tags;
  } catch {
    return null;
  }
}

/** True when the stored text says it is of a newer shape than this build writes, whether or not its tags can be read. */
export function isNewerSet(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const v = JSON.parse(raw) as { v?: unknown } | null;
    return !!v && typeof v === 'object' && Number(v.v) > SET_VERSION;
  } catch {
    return false;
  }
}

/** True when the set in storage is a newer build's: nothing here may change it. */
export function storedSetNewer(): boolean {
  try {
    return isNewerSet(localStorage.getItem(TAGS_KEY));
  } catch {
    return false;
  }
}

/** Tags on the items that the set does not hold, the most used first, then A to Z. */
export function tagsOutside(items: readonly SavedItem[], set: readonly WatchTag[]): { name: string; count: number }[] {
  const seen = new Map<string, { name: string; count: number }>();
  for (const i of items)
    for (const t of i.tags ?? []) {
      const low = t.toLowerCase();
      const had = seen.get(low);
      if (had) had.count += 1;
      else if (!set.some((s) => sameTag(s.name, t))) seen.set(low, { name: t, count: 1 });
    }
  return [...seen.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The first set: the eight starters, then every tag already on an item that none of them matches, grey with the plain tag icon, up to 16. */
export function migrateTags(items: readonly SavedItem[]): WatchTag[] {
  return cleanSet([...STARTER_TAGS, ...tagsOutside(items, STARTER_TAGS).map((t) => ({ name: t.name, icon: 'tag', color: 'grey' }))]);
}

/** Write the set; false when it is not in storage after this (no room, or a newer build's set is there and stays). */
export function saveTagSet(tags: readonly WatchTag[]): boolean {
  if (storedSetNewer()) return false;
  try {
    localStorage.setItem(TAGS_KEY, JSON.stringify({ v: SET_VERSION, tags }));
    return true;
  } catch {
    return false;
  }
}

/**
 * A change of a tag on the items (`was` to `items`) and in the set (`tags`, null when the set does not change): both are written or neither is,
 * and the answer says which. The set goes first, being the small one; when the list is then refused, the set's text goes back as it was.
 */
export function saveTagChange(was: readonly SavedItem[], items: readonly SavedItem[], tags: readonly WatchTag[] | null): boolean {
  if (storedSetNewer()) return false;
  try {
    const before = localStorage.getItem(TAGS_KEY);
    if (tags && !saveTagSet(tags)) return false;
    if (items.every((i, n) => i === was[n]) || trySaveSaved(items)) return true;
    if (tags && before === null) localStorage.removeItem(TAGS_KEY);
    else if (tags && before !== null) localStorage.setItem(TAGS_KEY, before);
    return false;
  } catch {
    return false;
  }
}

/**
 * The set to use with `items` (the list as just read). With no key yet it is made from the items and written once, and only when the stored
 * list read back whole; a broken key reads as the starter set and is left as it is until the owner next changes the set.
 */
export function loadTagSet(items: readonly SavedItem[]): WatchTag[] {
  try {
    const raw = localStorage.getItem(TAGS_KEY);
    if (raw !== null) return parseTagSet(raw) ?? [...STARTER_TAGS];
    const made = migrateTags(items);
    if (savedReadsWhole()) saveTagSet(made);
    return made;
  } catch {
    return [...STARTER_TAGS];
  }
}

/** The look of a tag by its name: the set's, or grey with the plain tag icon for one the set does not hold. */
export function tagOf(set: readonly WatchTag[], name: string): WatchTag {
  return set.find((t) => sameTag(t.name, name)) ?? { name, icon: 'tag', color: 'grey' };
}

/** An item's tags with their looks, in the set's order, then the ones the set does not hold as the item has them. */
export function tagsOf(set: readonly WatchTag[], names: readonly string[] | undefined): WatchTag[] {
  const on = names ?? [];
  if (!on.length) return [];
  return [...set.filter((t) => on.some((n) => sameTag(n, t.name))), ...on.filter((n) => !set.some((t) => sameTag(t.name, n))).map((n) => tagOf(set, n))];
}

/** Every item with `from` now has `to` in its place (once, when it had both). Items without it are the same objects. */
export function renameTagIn(items: readonly SavedItem[], from: string, to: string): SavedItem[] {
  return items.map((i) => (i.tags?.some((t) => sameTag(t, from)) ? { ...i, tags: cleanTags(i.tags.map((t) => (sameTag(t, from) ? to : t))) } : i));
}

/** No item has `name` any more; an item left with no tags loses the field. */
export function dropTagIn(items: readonly SavedItem[], name: string): SavedItem[] {
  return items.map((i) => {
    if (!i.tags?.some((t) => sameTag(t, name))) return i;
    const { tags, ...rest } = i;
    const left = cleanTags(tags.filter((t) => !sameTag(t, name)));
    return left ? { ...rest, tags: left } : rest;
  });
}

/**
 * Why a name cannot be a tag of the set (`self` is the tag being renamed), or null when it can. A name that items use outside the set is refused
 * too: taking it would merge the two tags for good. "Add" on that tag is the way to bring it in.
 */
export function tagNameError(set: readonly WatchTag[], name: string, self: string | null, items: readonly SavedItem[]): string | null {
  const clean = cleanTag(name);
  if (!clean) return 'A tag needs a name.';
  if (set.some((t) => sameTag(t.name, clean) && !(self !== null && sameTag(t.name, self)))) return 'That name is taken.';
  if (tagsOutside(items, set).some((t) => sameTag(t.name, clean))) return 'That name is in use outside the set. Add it under "Not in the set".';
  return null;
}
