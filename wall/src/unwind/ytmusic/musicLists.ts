import { create } from 'zustand';
import { MUSIC_LIST_ID, VIDEO_ID, checkedArt, youtube, type YtListInfo } from '../../music/youtube';
import { parseMusicList } from '../watch/links';
import { usePins } from '../watch/pins';
import { MUSIC_KIND_WORD, songsLine, ytProblem, type MusicKind } from './model';

/**
 * The Saved tab's lists and albums, kept in local storage (`wall2-ytmusic-lists`, the key from when the tab was named
 * Music), added with the bookmark on a Discover cover or by pasting a list's Share link. A saved video is kept as an item
 * with `video` and its video id. YouTube does not let an app read the owner's YouTube Music library, so the wall keeps its own short list:
 * an id, the name and count YouTube gave, and a cover kept as an 11 letter video id (the address is rebuilt as
 * `https://i.ytimg.com/vi/<id>/mqdefault.jpg` when drawn), or, for a list with its own square art, as `art`: an address
 * Rust rebuilt from checked parts, checked again by `checkedArt` when read back (a stored value that is not exactly
 * what `checkedArt` gives back is dropped).
 *
 * Covers, in order: the list's own square art, then its thumbnail from `playlists.list` as a video frame, then the
 * first song's (kept the first time the list opens), then a drawn tile. The wall never reads music.youtube.com pages.
 *
 * A list whose details YouTube does not answer and whose first page answers `not found` (a personal mix the API cannot
 * read) stays as a tile marked "Opens in YouTube Music": a click opens it in the browser.
 */

export const MUSIC_KEY = 'wall2-ytmusic-lists';
export const MAX_MUSIC = 50;
/** A list's details are asked again after a day. */
export const INFO_DAY_MS = 24 * 60 * 60 * 1000;
/** The tab asks for stale details at most once an hour. */
export const REFRESH_GAP_MS = 60 * 60 * 1000;
export const WEB_LINE = 'Opens in YouTube Music';
export const DUP_LINE = 'Already in Saved';
export const FULL_LINE = 'Saved holds 50 lists. Remove one first.';
/** The one plain line under the tabs that says what a tab is. Saved has its own, with another for its first day. */
export const DISCOVER_LINE = 'New releases and mood playlists from YouTube Music.';
export const PLAYLISTS_LINE = 'Playlists you made on YouTube, and the ones you made on the wall.';
export const LIKED_LINE = 'Songs and videos you liked on YouTube.';
export const UPNEXT_LINE = 'What plays after the song on now, in order.';
export const SAVED_LINE = 'Lists and albums you keep. Press the bookmark on any cover, or paste a Share link.';
export const EMPTY_LINE = 'Nothing saved yet. Press the bookmark on any cover, or paste a link.';

export interface MusicList {
  id: string;
  title: string;
  count?: number;
  channel?: string;
  /** A video id whose picture is the cover. */
  cover?: string;
  /** The list's own square art (a checked `i.ytimg.com/s_p/` or Google image address); wins over `cover`. */
  art?: string;
  addedAt: number;
  /** When the details were last asked (ms). */
  infoAt?: number;
  /** The API cannot read it: the tile opens it in YouTube Music. */
  web?: true;
  /** One video, not a list: `id` is its video id, and a click plays it. */
  video?: true;
}

const MAX_TITLE = 200;
const MAX_CHANNEL = 100;
const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁠-⁯]/g, '').trim().slice(0, max);

/** The kind of a list from its id alone. */
export function kindOf(id: string): MusicKind {
  if (id.startsWith('OLAK5uy_')) return 'album';
  if (id.startsWith('RDCLAK5uy_')) return 'playlist';
  if (id.startsWith('RD')) return 'mix';
  return 'playlist';
}

const isTime = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 8.64e15;

/** One saved list read strictly; anything off makes it null (the rest of the saved lists still load). */
export function parseMusicItem(raw: unknown): MusicList | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const video = r.video === true;
  if (typeof r.id !== 'string' || !(video ? VIDEO_ID : MUSIC_LIST_ID).test(r.id)) return null;
  if (typeof r.title !== 'string') return null;
  const title = clean(r.title, MAX_TITLE);
  if (!title || !isTime(r.addedAt)) return null;
  const out: MusicList = { id: r.id, title, addedAt: r.addedAt };
  if (typeof r.count === 'number' && Number.isInteger(r.count) && r.count > 0 && r.count < 1e7) out.count = r.count;
  if (typeof r.channel === 'string' && clean(r.channel, MAX_CHANNEL)) out.channel = clean(r.channel, MAX_CHANNEL);
  if (typeof r.cover === 'string' && VIDEO_ID.test(r.cover)) out.cover = r.cover;
  if (typeof r.art === 'string' && checkedArt(r.art) === r.art) out.art = r.art;
  if (isTime(r.infoAt)) out.infoAt = r.infoAt;
  if (video) out.video = true;
  else if (r.web === true) out.web = true;
  return out;
}

/** The saved lists from their stored text: at most 50, no id twice, junk dropped. */
export function parseMusicLists(text: string | null): MusicList[] {
  if (!text) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: MusicList[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const l = parseMusicItem(item);
    if (!l || seen.has(l.id)) continue;
    seen.add(l.id);
    out.push(l);
    if (out.length >= MAX_MUSIC) break;
  }
  return out;
}

export function loadMusicLists(): MusicList[] {
  try {
    return parseMusicLists(localStorage.getItem(MUSIC_KEY));
  } catch {
    return [];
  }
}

function save(lists: readonly MusicList[]): void {
  try {
    localStorage.setItem(MUSIC_KEY, JSON.stringify(lists.slice(0, MAX_MUSIC)));
  } catch {
    // Storage full or blocked: the lists stay in memory for this session.
  }
}

/** Development builds only: drawn covers the mocks register by video id, so no picture is fetched in a browser check. */
export const devCovers = new Map<string, string>();

/** The cover's address: the checked square art, else rebuilt from the kept video id; null for a drawn tile. */
export function coverUrl(l: Pick<MusicList, 'cover' | 'art'>): string | null {
  if (l.art && checkedArt(l.art) === l.art) return l.art;
  if (!l.cover || !VIDEO_ID.test(l.cover)) return null;
  if (import.meta.env.DEV && devCovers.has(l.cover)) return devCovers.get(l.cover)!;
  return `https://i.ytimg.com/vi/${l.cover}/mqdefault.jpg`;
}

/** The video id inside a Rust-built picture address (`https://i.ytimg.com/vi/<id>/mqdefault.jpg`), else null. */
export function coverIdOf(thumb: string | null | undefined): string | null {
  if (typeof thumb !== 'string') return null;
  const m = /^https:\/\/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\//.exec(thumb);
  if (m) return m[1]!;
  if (import.meta.env.DEV) for (const [id, src] of devCovers) if (src === thumb) return id;
  return null;
}

/** A channel name as the tile shows it: YouTube's " - Topic" channels lose the suffix. */
const channelWords = (c: string) => c.replace(/\s+-\s+Topic$/i, '').trim();

const withWord = (word: string, more: string | null) => (more ? `${word} · ${more}` : word);

/** The tile's second line: the browser mark, "Video · Mira Vale", "Album · Mira Vale", "Your mix" or "Playlist · 75 songs". */
export function tileLine(l: MusicList): string {
  if (l.web) return WEB_LINE;
  if (l.video) return withWord('Video', l.channel ? channelWords(l.channel) : null);
  const kind = kindOf(l.id);
  if (kind === 'album') return withWord(MUSIC_KIND_WORD.album, l.channel ? channelWords(l.channel) : null);
  if (kind === 'mix') return MUSIC_KIND_WORD.mix;
  return withWord(MUSIC_KIND_WORD.playlist, l.count ? songsLine(l.count) : null);
}

/** Two letters for a drawn tile. */
export function initials(title: string): string {
  const words = title.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w));
  const letters = words.slice(0, 2).map((w) => w.replace(/[^A-Za-z0-9]/g, '')[0] ?? '');
  return letters.join('').toUpperCase() || '♪';
}

/** The lists with one list's details from YouTube merged in (the name only when YouTube gave one). */
export function mergeInfo(lists: readonly MusicList[], infos: readonly YtListInfo[], asked: readonly string[], now: number): MusicList[] {
  const by = new Map(infos.map((i) => [i.id, i]));
  const askedSet = new Set(asked);
  return lists.map((l) => {
    if (!askedSet.has(l.id)) return l;
    const info = by.get(l.id);
    const next: MusicList = { ...l, infoAt: now };
    if (!info) return next;
    const title = info.title ? clean(info.title, MAX_TITLE) : '';
    if (title) next.title = title;
    if (typeof info.count === 'number' && info.count > 0) next.count = Math.floor(info.count);
    else delete next.count;
    const channel = info.channel ? clean(info.channel, MAX_CHANNEL) : '';
    if (channel) next.channel = channel;
    const cover = coverIdOf(info.thumb);
    const art = cover ? null : checkedArt(info.thumb);
    if (cover) {
      next.cover = cover;
      delete next.art;
    } else if (art && art === info.thumb) next.art = art;
    delete next.web;
    return next;
  });
}

/** The lists whose details are over a day old (or never read), newest added first, at most 50. */
export function staleIds(lists: readonly MusicList[], now: number): string[] {
  return lists.filter((l) => !l.video && (!l.infoAt || now - l.infoAt > INFO_DAY_MS)).map((l) => l.id).slice(0, 50);
}

interface MusicState {
  lists: MusicList[];
}

export const useMusicLists = create<MusicState>(() => ({ lists: loadMusicLists() }));

function setLists(lists: MusicList[]): void {
  save(lists);
  useMusicLists.setState({ lists });
}

const update = (id: string, patch: (l: MusicList) => MusicList) => setLists(useMusicLists.getState().lists.map((l) => (l.id === id ? patch(l) : l)));

/** Pins of a Music list take its new name and cover (one write, only when they differ). */
function refreshPins(lists: readonly MusicList[]): void {
  usePins.getState().refresh(lists.map((l) => ({ kind: 'playlist' as const, id: l.id, name: l.title, art: coverUrl(l) })));
}

export function getMusicList(id: string): MusicList | null {
  return useMusicLists.getState().lists.find((l) => l.id === id) ?? null;
}

export function removeMusicList(id: string): void {
  setLists(useMusicLists.getState().lists.filter((l) => l.id !== id));
}

/** What a cover's bookmark keeps: the id, the name, who made it and the picture as Rust gave it. */
export interface SaveRef { kind: 'album' | 'playlist' | 'video'; id: string; title: string; by: string | null; count: number | null; thumb: string | null }

/** Keep a cover in Saved. Nothing is asked of YouTube: the cover already says what the tile needs. False when it cannot be kept. */
export function saveCover(ref: SaveRef, now = Date.now()): boolean {
  const have = useMusicLists.getState().lists;
  if (have.some((l) => l.id === ref.id) || have.length >= MAX_MUSIC) return false;
  const item = parseMusicItem({
    id: ref.id, title: ref.title, addedAt: now, infoAt: now, count: ref.count ?? undefined, channel: ref.kind === 'playlist' ? undefined : ref.by ?? undefined,
    ...(ref.kind === 'video' ? { video: true, cover: ref.id } : { art: ref.thumb ?? undefined, cover: coverIdOf(ref.thumb) ?? undefined }),
  });
  if (!item) return false;
  setLists([item, ...have]);
  return true;
}

/** The first song's picture becomes the cover of a list that has none. */
export function keepFirstSongCover(id: string, videoId: string): void {
  if (!VIDEO_ID.test(videoId)) return;
  const l = getMusicList(id);
  if (!l || l.cover) return;
  update(id, (x) => ({ ...x, cover: videoId }));
}

let lastRefreshAt = -Infinity;
let epoch = 0;

/** Ask for the details of lists over a day old: one call for all, at most once an hour. */
export async function refreshInfo(now = Date.now()): Promise<void> {
  if (now - lastRefreshAt < REFRESH_GAP_MS) return;
  const ids = staleIds(useMusicLists.getState().lists, now);
  if (ids.length === 0) return;
  lastRefreshAt = now;
  const mine = epoch;
  try {
    const infos = await youtube.listInfo(ids);
    if (mine !== epoch) return;
    const lists = mergeInfo(useMusicLists.getState().lists, Array.isArray(infos) ? infos : [], ids, now);
    setLists(lists);
    refreshPins(lists.filter((l) => ids.includes(l.id)));
  } catch {
    // Busy, down or signed out: the tiles keep what they have, and the next hour asks again.
  }
}

export type AddResult = { ok: true; id: string } | { ok: false; error: string };

/**
 * Add a list from a pasted link: parse it, refuse a duplicate or a full shelf, save it at once under its kind word, then
 * one details call fills the name, count and cover. With no details, page one of its songs is tried: `not found` marks it
 * "Opens in YouTube Music"; songs that read keep the first one's picture as the cover.
 */
export async function addMusicList(text: string, now = Date.now()): Promise<AddResult> {
  const parsed = parseMusicList(text);
  if (!parsed.ok) return parsed;
  const id = parsed.id;
  const have = useMusicLists.getState().lists;
  if (have.some((l) => l.id === id)) return { ok: false, error: DUP_LINE };
  if (have.length >= MAX_MUSIC) return { ok: false, error: FULL_LINE };
  setLists([{ id, title: MUSIC_KIND_WORD[kindOf(id)], addedAt: now }, ...have]);
  const mine = epoch;
  void fillNew(id, now, mine);
  return { ok: true, id };
}

async function fillNew(id: string, now: number, mine: number): Promise<void> {
  let info: YtListInfo | undefined;
  try {
    const answer = await youtube.listInfo([id]);
    info = Array.isArray(answer) ? answer.find((i) => i.id === id) : undefined;
  } catch {
    // Busy or down: the hourly refresh asks again.
    return;
  }
  if (mine !== epoch || !getMusicList(id)) return;
  if (info) {
    setLists(mergeInfo(useMusicLists.getState().lists, [info], [id], now));
    return;
  }
  update(id, (l) => ({ ...l, infoAt: now }));
  try {
    const page = await youtube.items(id, null);
    if (mine !== epoch || !getMusicList(id)) return;
    const first = Array.isArray(page?.items) ? page.items.find((v) => v.playable === 'yes' && VIDEO_ID.test(v.id)) : undefined;
    if (first) keepFirstSongCover(id, first.id);
  } catch (e) {
    if (mine !== epoch || !getMusicList(id)) return;
    if (ytProblem(e) === 'gone') update(id, (l) => ({ ...l, web: true }));
  }
}

/** Mark a list as browser-only (its songs answered `not found` when it opened). */
export function markWeb(id: string): void {
  if (getMusicList(id) && !getMusicList(id)!.web) update(id, (l) => ({ ...l, web: true }));
}

/** Tests: forget the hourly gate and drop answers in flight. */
export function resetMusicForTests(lists: MusicList[] = []): void {
  epoch += 1;
  lastRefreshAt = -Infinity;
  useMusicLists.setState({ lists });
}
