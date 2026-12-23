import type { YtPage, YtPlaylist, YtVideo } from '../../music/youtube';
import { knob } from './long';

/**
 * The videos and playlists of the mock channels, for Watch's channel page. Names, lengths and views are invented and the same
 * for the same number. `wchanpage=` picks the state (the list is in `youtube.ts`); `window.__chanItems` counts the pages read.
 */
export const PAGE_UPLOADS: [string, number][] = [['Rain on the harbor, 2 hour mix', 2], ['Paper lanterns', 5], ['Night ferry beats', 7], ['Lighthouse study session', 14], ['Tide tables', 16], ['Fog horn lullaby', 19], ['Harbor lights at dawn', 22], ['Salt and static', 26], ['The last ferry home', 31], ['Wet pavement', 38], ['Dockside radio', 45], ['Low tide reading hour', 52], ['Moorings', 60], ['Gulls over the pier', 75], ['Winter on the quay', 90]];
/** `?wchanpage=longname`: the first upload's name runs past two lines of a tile. */
const LONG_UPLOAD = 'Rain on the harbor, 2 hour mix for the long walk home after the last ferry, slow and warm and low';
/** Exactly 100 characters, the longest name YouTube allows. */
export const LONG_CHANNEL = 'The Moebius Lofi Harbor Broadcasting Company of Late Night Synthwave and Rain on the Old Ferry Docks';
const FIRST = ['Quiet', 'Slow', 'Foggy', 'Amber', 'Northern', 'Paper', 'Velvet', 'Distant', 'Sunday', 'Copper', 'Hollow'];
const LAST = ['pier', 'engines', 'lanterns', 'harbor mix', 'ferry tape', 'window seat', 'tide', 'boathouse session', 'gulls and vinyl', 'low bridge', 'anchor and ink', 'rain check', 'signal fire'];
const LENGTHS = [7451, 3500, 4325, 5444, 2778, 10_809, 3921, 2390, 3765, 3127, 4236, 4873, 8130, 2642, 11_520, 2261, 214];
const VIEWS = [48_000, 31_000, 77_000, 120_000, 22_000, 64_000, 95_000, 18_000, 210_000, 54_000, 33_000, 41_000, 88_000, 26_000, 1_400_000, 19_000, 900];
const DAY = 86_400;

/** How many videos the channel holds in this state. */
export const uploadCount = (): number => ({ empty: 0, one: 1, huge: 640 })[knob('wchanpage') ?? ''] ?? 340;
const idOf = (i: number) => `chv${String(20 + i).padStart(8, '0')}`;
const titleOf = (i: number) => (i === 0 && knob('wchanpage') === 'longname' ? LONG_UPLOAD : (PAGE_UPLOADS[i]?.[0] ?? `${FIRST[i % FIRST.length]} ${LAST[i % LAST.length]}, no. ${i}`));
const daysOf = (i: number) => PAGE_UPLOADS[i]?.[1] ?? 90 + (i - 14) * 6;

/** The public feed: the newest fifteen. */
export const pageUploads = (now: number) => PAGE_UPLOADS.slice(0, uploadCount()).map((_, i) => ({ id: idOf(i), title: titleOf(i), at: now - daysOf(i) * DAY - 3_600 }));

/** The length and views of a video of the channel by its id; null for any other id. */
export function pageFigures(id: string): { seconds: number; views: number } | null {
  const i = /^chv\d{8}$/.test(id) ? Number(id.slice(3)) - 20 : -1;
  if (i < 0) return null;
  return { seconds: knob('wchanpage') === 'nolength' ? 0 : LENGTHS[i % LENGTHS.length]!, views: VIEWS[(i * 5) % VIEWS.length]! };
}

const video = (i: number, thumb: string): YtVideo => ({
  id: idOf(i),
  title: titleOf(i),
  channel: 'Lofi Harbor',
  channelId: 'UCmockchannel00000000007',
  thumb,
  // One of each kind that does not play stands far enough down to leave the first rows whole.
  playable: i === 22 ? 'private' : i === 23 ? 'removed' : i === 25 ? 'embed' : 'yes',
  published: new Date(Date.now() - daysOf(i) * DAY * 1000).toISOString().slice(0, 10),
  ...pageFigures(idOf(i))!,
});

const NAMES: [string, number][] = [['Study with the tide', 24], ['Rainy nights', 31], ['Boathouse tapes', 12], ['Long mixes', 118], ['Winter harbor', 9], ['Live sets', 15]];
/** The channel's playlists: six, or fifty (`manylists`), or long names (`longname`). */
export function pageLists(cover: (n: number) => string): YtPlaylist[] {
  const n = knob('wchanpage') === 'manylists' ? 50 : NAMES.length;
  return Array.from({ length: n }, (_, i) => {
    const [title, count] = NAMES[i % NAMES.length]!;
    const name = knob('wchanpage') === 'longname' ? `${title}, every evening of the season from the first ferry to the last` : i < NAMES.length ? title : `${title} ${Math.floor(i / NAMES.length) + 1}`;
    return { id: `PLmockChanList${String(i).padStart(4, '0')}`, title: name, count, thumb: cover(60 + i) };
  });
}

let failed = false;
/** A page of the channel's uploads or of one of its playlists; null for any other list. `failpage`: the second page fails once. */
export function pageItems(listId: string, token: unknown, cover: (n: number) => string): YtPage<YtVideo> | Promise<YtPage<YtVideo>> | null {
  const list = pageLists(cover).find((p) => p.id === listId);
  const uploads = /^UUmockchannel\d{11}$/.test(listId);
  if (!list && !uploads) return null;
  const w = window as unknown as { __chanItems?: number };
  w.__chanItems = (w.__chanItems ?? 0) + 1;
  const state = knob('wchanpage');
  if (state === 'slow') return new Promise(() => undefined);
  if (state === 'nouploads') throw new Error('down');
  const start = typeof token === 'string' ? Number(token.replace('p', '')) : 0;
  if (state === 'failpage' && start > 0 && !failed) {
    failed = true;
    throw new Error('down');
  }
  const total = list ? list.count : uploadCount();
  const end = Math.min(total, start + 50);
  const from = list ? Number(listId.slice(-4)) * 7 : 0;
  const items = Array.from({ length: end - start }, (_, i) => video(from + start + i, cover((from + start + i + 20) * 5 + 1)));
  const page = { items, next: end < total ? `p${end}` : null };
  // A real read takes a moment: `reading` keeps every page after the first out, so the progress line can be looked at.
  return state === 'reading' && start > 0 ? new Promise(() => undefined) : page;
}
