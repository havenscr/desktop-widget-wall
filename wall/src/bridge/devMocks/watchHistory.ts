import { HISTORY_KEY, resetHistory, type HistoryEntry } from '../../unwind/watch/history';
import { ownThumb } from '../../unwind/watch/OwnParts';
import { SAVED_KEY, type SavedItem } from '../../unwind/watch/saved';
import { devArts } from '../../unwind/ytmusic/model';
import { knob } from './long';
import { EUPHORIA_ART, EUPHORIA_ID, motif } from './youtube';

/**
 * Dev only: `?whist=34|0|long|lists|fallback` seeds the play history the Watch card's "Recently played" panel shows (use with `watch=mock`;
 * click the empty search box, or add `whistopen=1` to open it). Every title is invented.
 *   34     34 entries: a long title, a live stream, a playlist at 4 of 24, a watched video and part-watched videos
 *   0      nothing played yet
 *   long   five entries with very long titles and channels, to check that nothing is cut
 *   lists  played playlists: two with the saved list's own cover, three with the picture of the song they stopped on (a long title, one
 *          song, stopped on song 1), one with no place and the saved list's look, and two videos beside them
 *   fallback  a cover that does not load, one that is YouTube's grey stand-in, a list played to its end, then also a song picture that does not, then all of them; a list that is not saved with no
 *          place, one from before places were kept, one whose song has no number, a long title with long numbers, a video and a live stream
 */
const id = (n: number): string => `hist${String(n).padStart(7, '0')}`.slice(0, 11);
const MIN = 60_000;

/** `days` calendar days before now at a clock time, so the day words are the same whatever the hour of the check. */
function dayAt(now: number, days: number, h: number, m: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, h, m).getTime();
}

const CELESTIAL_ID = 'RDCLAK5uy_mockCelestial00000000000000';
const BROKEN_ID = 'RDCLAK5uy_mockBrokenCover0000000000000';
const GREY_ID = 'RDCLAK5uy_mockGreyCover00000000000000';
const artOf = (listId: string) => `https://i.ytimg.com/s_p/${listId}/sddefault.jpg`;
/** The invented songs the playlists stopped on, and the motif of each one's picture (null: it does not load). */
const SONG_PICS: Record<string, number | null> = { playedsong1: 1, playedsong4: 4, playedsong6: 6, playedsong8: 8, playedsong9: 9, playedsongx: null };

function playedLists(now: number): HistoryEntry[] {
  return [
    { kind: 'playlist', id: CELESTIAL_ID, label: 'Celestial Electronic', playedAt: dayAt(now, 0, 14, 34), index: 67, count: 102, video: 'playedsong8', at: 61 },
    { kind: 'playlist', id: EUPHORIA_ID, label: 'Electronic Euphoria', playedAt: dayAt(now, 0, 12, 24), index: 16, count: 75, video: 'playedsong9', at: 40 },
    { kind: 'playlist', id: 'PLplayedNight0001', label: 'Night drive mix, the very long edition with every single track', playedAt: dayAt(now, 1, 21, 10), index: 14, count: 124, video: 'playedsong1', at: 12 },
    { kind: 'playlist', id: 'PLplayedOneSong01', label: 'One Song EP', playedAt: dayAt(now, 1, 19, 2), index: 1, count: 1, video: 'playedsong4', at: 90 },
    { kind: 'playlist', id: 'PLplayedFresh0001', label: 'Fresh Start Mix', playedAt: dayAt(now, 1, 17, 30), index: 1, count: 40, video: 'playedsong6', at: 3 },
    { kind: 'playlist', id: 'PLplayedOldFav001', label: 'Old Favourites', playedAt: dayAt(now, 1, 16, 0) },
    { kind: 'video', id: id(1), label: 'Glass Harbor', channel: 'Mira Vale', playedAt: dayAt(now, 1, 15, 0), at: 900, duration: 1658, thumb: motif(5) },
    { kind: 'video', id: id(2), label: 'Violet Hour', channel: 'Juno Park', playedAt: dayAt(now, 4, 22, 1), at: 200, duration: 612, thumb: motif(2) },
  ];
}

function playedFallbacks(now: number): HistoryEntry[] {
  return [
    { kind: 'playlist', id: BROKEN_ID, label: 'Cover does not load', playedAt: dayAt(now, 0, 9, 5), index: 3, count: 9, video: 'playedsong4', at: 61 },
    { kind: 'playlist', id: GREY_ID, label: 'Cover is a grey stand-in', playedAt: dayAt(now, 0, 8, 30), index: 5, count: 9, video: 'playedsong9', at: 61 },
    { kind: 'playlist', id: 'PLplayedToTheEnd1', label: 'Played to its end', playedAt: dayAt(now, 0, 7, 15), index: 102, count: 102 },
    { kind: 'playlist', id: 'PLplayedLookLast1', label: 'Song picture does not load', playedAt: dayAt(now, 1, 12, 59), index: 2, count: 8, video: 'playedsongx', at: 61 },
    { kind: 'playlist', id: 'PLplayedNothing01', label: 'Nothing loads', playedAt: dayAt(now, 2, 10, 10), index: 2, count: 8, video: 'playedsongx', at: 61 },
    { kind: 'playlist', id: 'PLplayedNoPlace01', label: 'Not saved, no place', playedAt: dayAt(now, 3, 22, 58) },
    { kind: 'playlist', id: 'PLplayedOlder0001', label: 'From before places were kept', playedAt: dayAt(now, 5, 8, 0), index: 4, count: 24 },
    { kind: 'playlist', id: 'PLplayedNoNumber1', label: 'A song with no number', playedAt: dayAt(now, 6, 8, 0), video: 'playedsong1', at: 61 },
    { kind: 'playlist', id: 'PLplayedLong00001', label: 'Night drive mix, the very long edition with every single track and all of the interludes between them', playedAt: dayAt(now, 9, 22, 48), index: 4888, count: 5000, video: 'playedsong8', at: 61 },
    { kind: 'video', id: id(1), label: 'Glass Harbor', channel: 'Mira Vale', playedAt: dayAt(now, 10, 15, 0), at: 900, duration: 1658, thumb: motif(5) },
    { kind: 'live', id: id(2), label: 'Lofi beats radio, live', channel: 'Harbor Lofi Radio', playedAt: dayAt(now, 11, 15, 0), thumb: motif(1) },
  ];
}

/** `?whist=lists|fallback`: the saved lists those rows belong to go into the stored Watch list (before it is read), and every picture is drawn. */
export function seedPlayedLists(): void {
  const kind = knob('whist');
  if (kind !== 'lists' && kind !== 'fallback') return;
  const saved: SavedItem[] =
    kind === 'lists'
      ? [
          { kind: 'playlist', id: CELESTIAL_ID, label: 'Celestial Electronic', cover: artOf(CELESTIAL_ID) },
          { kind: 'playlist', id: EUPHORIA_ID, label: 'Electronic Euphoria', cover: EUPHORIA_ART },
          { kind: 'playlist', id: 'PLplayedOldFav001', label: 'Old Favourites', look: { icon: 'music', bg: 'ocean' } },
        ]
      : [
          { kind: 'playlist', id: BROKEN_ID, label: 'Cover does not load', cover: artOf(BROKEN_ID) },
          { kind: 'playlist', id: GREY_ID, label: 'Cover is a grey stand-in', cover: artOf(GREY_ID) },
          { kind: 'playlist', id: 'PLplayedLookLast1', label: 'Song picture does not load', look: { icon: 'headphones', bg: 'synth' } },
        ];
  const list = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as unknown[];
  localStorage.setItem(SAVED_KEY, JSON.stringify([...list, ...saved]));
  devArts.set(artOf(CELESTIAL_ID), motif(0));
  devArts.set(artOf(BROKEN_ID), 'data:image/png;base64,broken');
  devArts.set(artOf(GREY_ID), `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><rect width="120" height="90" fill="#ccc"/></svg>')}`);
  const before = ownThumb.url;
  ownThumb.url = (v) => {
    if (!(v in SONG_PICS)) return before(v);
    const seed = SONG_PICS[v];
    return seed === null || seed === undefined ? 'data:image/svg+xml,broken' : motif(seed);
  };
}

function entries(kind: string, now: number): HistoryEntry[] {
  if (kind === 'lists') return playedLists(now);
  if (kind === 'fallback') return playedFallbacks(now);
  const out: HistoryEntry[] = [];
  const at = (n: number) => now - n * 12 * MIN;
  if (kind === 'long') {
    const t = 'A very long title about harbour lights, night trains and the slow way home across the water, part two of the full series';
    out.push({ kind: 'video', id: id(1), label: t, channel: 'The Extremely Long Channel Name of the Harbour Film Archive', playedAt: at(1), at: 600, duration: 4000 });
    out.push({ kind: 'playlist', id: 'PLlong0000000001', label: 'Night drive mix, the very long edition with every single track and all of the interludes', playedAt: at(2), index: 14, count: 124 });
    out.push({ kind: 'live', id: id(3), label: 'Lofi beats radio, live all night long, rain on the window and a quiet street', channel: 'Harbor Lofi Radio and Friends of the Night Shift', playedAt: at(3) });
    out.push({ kind: 'video', id: id(4), label: 'Short', playedAt: at(4), done: true, duration: 90 });
    out.push({ kind: 'video', id: id(5), label: 'Supercalifragilisticexpialidocious_and_other_unbreakable_words_in_one_single_title_string', channel: 'Cinder_Reel_Archive_Unbroken_Channel_Name_Too', playedAt: at(5), at: 30, duration: 3700 });
    return out.map((e, i) => ({ ...e, label: e.label.slice(0, 60), thumb: motif(i + 1) }));
  }
  if (kind === '0') return out;
  out.push({ kind: 'video', id: id(1), label: 'Glass Harbor', channel: 'Mira Vale', playedAt: at(1), at: 1500, duration: 1658 + 0 });
  out.push({ kind: 'live', id: id(2), label: 'Lofi beats radio, live', channel: 'Harbor Lofi Radio', playedAt: at(2) });
  out.push({ kind: 'video', id: id(3), label: 'Late show replay: the full director cut with every deleted scene and the long commentary track', channel: 'Cinder Reel Archive', playedAt: at(3), at: 600, duration: 4330 });
  out.push({ kind: 'playlist', id: 'PLmock000000004', label: 'Night drive mix', playedAt: at(4), index: 4, count: 24 });
  out.push({ kind: 'video', id: id(5), label: 'Violet Hour', channel: 'Juno Park', playedAt: at(5), done: true, duration: 612 });
  for (let n = 6; n <= 34; n += 1) {
    const dur = 300 + n * 37;
    // Spread over about 28 days, newest first.
    const e: HistoryEntry = { kind: 'video', id: id(n), label: `Invented clip ${n}: ${['Static Bloom', 'Low Tide Motel', 'Paper Lanterns', 'Copper Wind'][n % 4]}`, channel: ['The Night Shift', 'Aurora Set', 'Juno Park', 'Mira Vale'][n % 4], playedAt: now - n * 19 * 60 * MIN };
    if (n % 3 === 0) {
      e.done = true;
      e.duration = dur;
    } else {
      e.at = Math.floor(dur / 3);
      e.duration = dur;
    }
    out.push(e);
  }
  // Drawn pictures, so a still looks like the approved frame; no picture is fetched.
  return out.map((e, i) => ({ ...e, label: e.label.slice(0, 60), thumb: motif(i + 1) }));
}

/** Seeds the history from `?whist=`, before the first read of the panel. */
export function registerWatchHistoryMocks(): void {
  const kind = knob('whist');
  if (kind !== '34' && kind !== '0' && kind !== 'long' && kind !== 'lists' && kind !== 'fallback') return;
  const list = entries(kind, Date.now());
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    /* a page without storage shows none */
  }
  resetHistory(list);
  if (knob('whistopen') === '1') {
    const open = () => document.querySelector<HTMLInputElement>('.w-paste')?.click();
    setTimeout(open, 600);
    setTimeout(open, 1500);
  }
}
