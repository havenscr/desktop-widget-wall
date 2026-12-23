import { mocks } from '../tauri';
import type { YtChannel, YtChannelLists, YtDetail, YtListInfo, YtMixedSearch, YtmAnswer, YtmDiscover, YtmDiscoverItem, YtmHealth, YtmRow, YtmState, YtMoodAnswer, YtPage, YtPlaylistSearch, YtPlayable, YtPlaylist, YtVideo } from '../../music/youtube';
import { FIVE_LINE, playFrom, queueList, setNote, setQueueRepeat, setQueueShuffle } from '../../unwind/ytmusic/queue';
import { MUSIC_KEY, devCovers, useMusicLists, type MusicList } from '../../unwind/ytmusic/musicLists';
import { devArts } from '../../unwind/ytmusic/model';
import { useWatchStore } from '../../unwind/watch/store';
import { LONG_CHANNEL, pageFigures, pageItems, pageLists, uploadCount } from './channelPage';

/**
 * `youtube=` picks what the YouTube row in Tools shows (a development knob only):
 * `off` (default, not set up), `out` (signed out), `waiting` (signed out, and Sign in never
 * finishes), `in` (signed in), `again` (the saved sign-in died), `broken` (signed in, Google
 * refused the client), `brokenout` (signed out, Google refused the client), `down` (the status
 * cannot be read), `refuse` (signed out, and Sign in is refused), `rejectsave` (not set up, and
 * Save is refused), `missing` (signed in, but the saved setup is gone), `unreadable` (signed out, the
 * saved setup cannot be read) and `reloaded` (a sign-in is waiting that the page did not start).
 *
 * `ytlib=` (with `youtube=in`) picks what the library shows: `full` (default: twelve playlists, 30 liked
 * videos, a playlist of 41 with one row of each greyed kind), `few` (two playlists, three liked), `empty`,
 * `slow` (never answers), `down`, `busy`, `again` (sign in again), `gone` (the playlist read answers
 * not found), `unset` (YouTube is not set up), `low` (12 searches left), `spent` (none left), `long` (very long names, a list of 2000).
 * `ytscroll=<px>` scrolls every list of rows to that many pixels once it has more rows than it shows (a still of the menu on a
 * row near the foot of the list). Names are invented; pictures are drawn motifs, never an address.
 * `ytplayed=` seeds the play record Discover's Played on the wall shelf reads (`none`, or a count up to 12, default 6) and `ytfy=down` makes that read fail.
 * `ytdisc=` picks what Discover's read answers: `ok` (default: 24 albums and 24 videos, 30 mood names), `down` or `shape`
 * (failed, the shelves of an earlier read stay), `downnew` (failed, nothing kept yet), `limited`, `spent`, `off` or `slow` (never
 * answers). Its switch in Tools flips the mock's own flag. Covers are plain drawn colours.
 * `ytmood=` picks the older mood search, which no screen asks now: `ok` (default: each mood answers twelve videos; the first click spends one of ten
 * searches a week, a mood opened again is kept and spends none), `spent` (no search left: the calm "Out of mood searches" line),
 * `down` or `empty`.
 * `ytlen=long` makes the first search rows very long videos (11:55:00, 99:59:59, 10:00:00, then 59:59) to check the length column.
 * `wmix=` picks what Watch's mixed search finds besides its twelve videos: `full` (default: the Lofi Harbor channel and four
 * playlists, two of which show), `nochannel`, `noplaylists` or `nothing` (videos only). The words `nothing` find nothing at all.
 * `wchanpage=` (Watch's channel page): `slow` (the reads never answer: the loading lines), `busy` (the feed reads in the
 * page's first second are busy, the retry answers), `noplaylists` (the Playlists tab is empty), `manylists` (fifty), `huge` (640
 * videos), `one` and `empty` (one video, none), `failpage` (the second page of videos fails once), `reading` (every page after
 * the first stays out), `nouploads` (the uploads cannot be read), `nolength` (no lengths), `hidden` (no subscriber count), `emptylist` (with `wplay`, the
 * saved list is emptied while the video plays), `longname` (a very long channel name and big counts); any value draws the uploads' pictures.
 * `ytdetails=` picks own-playlist details: `ok` (default), `none`, `down` or `slow`.
 * `ytmusic=` seeds the Saved tab's lists (replacing what is stored): `none`, `few` (two), `full` (nine: a mix, curated
 * lists with and without a count, albums with and without an artist) or `long` (50, very long names); `mix` is `full` plus a
 * personal mix whose songs answer not found (opening it marks its tile "Opens in YouTube Music"). Without the knob the stored
 * lists stay. Names are invented; covers are drawn motifs registered as development covers.
 * `ytqueue=two` (with `ytplay=`) lines up a second list with Queue after the pick, so Up next shows a "Then" divider.
 * `ytpm=` (with `ytplay=on`) sets the queue's shuffle and repeat after the pick, as the buttons would: `shuffle`, `all` or
 * `one`, joined by commas (`shuffle,one`).
 *
 * `ytplay=` (with `youtube=in` and the mock frame, `watch=mock`: it never loads a real player, and without it nothing
 * is played) starts a pick on the wall about 700 ms after the page is up, as a click on a row would, and sets what the
 * player would have reported: `on` (Night Drive from its first row, 1:06 of 3:34), `paused`, `refused` (autoplay was not
 * allowed: the line and "Start it on Watch"), `skipped` (the first video fails with code 101: the note line, its row
 * greyed, the next one plays a second later), `five` (stopped after five videos in a row would not play), `ended` (the
 * last entry of the list has ended), `watch` (a Watch video plays: the foot shows it), `liked` (a Liked row plays)
 * and `search` (a row of the search answer for `ytsearch=night` plays). Add `wtab=listen` to stay on Listen.
 */
const PALETTES = [['#1b1440', '#ff5c96', '#ffb054', '#35e6ea'], ['#10243a', '#7dd3c7', '#f5cf77', '#f2b8c6'], ['#241038', '#9a7bff', '#ff3d9a', '#ffd9a0'], ['#0e2030', '#5cc4ff', '#d8f1ff', '#7df0c2'], ['#2a1430', '#ff7a6b', '#ffc24d', '#5df2b6'], ['#141a3c', '#92a8d1', '#f2b8c6', '#f5cf77']];
/** A drawn 16:9 motif (six shapes, six palettes) as a data address: stands in for a picture from YouTube. */
export function motif(seed: number): string {
  const [bg, a, b, c] = PALETTES[seed % PALETTES.length];
  const w = 160;
  const h = 90;
  const m = (seed * 7 + 3) % 6;
  let g = '';
  if (m === 0) g = `<circle cx="80" cy="41" r="23" fill="${b}"/><path d="M0 72 L58 38 L99 63 L128 47 L160 68 V90 H0Z" fill="${a}"/>`;
  if (m === 1) g = [0, 1, 2, 3].map((k) => `<rect x="0" y="${27 + k * 15}" width="${w}" height="8" fill="${[a, b, c, a][k]}" opacity="${0.95 - k * 0.15}"/>`).join('') + `<circle cx="115" cy="22" r="11" fill="${c}"/>`;
  if (m === 2) g = [38, 27, 16].map((r, k) => `<circle cx="80" cy="45" r="${r}" fill="${[a, bg, b][k]}"/>`).join('') + `<circle cx="80" cy="45" r="4" fill="${c}"/>`;
  if (m === 3) g = `<path d="M0 90 L112 0 H160 L48 90Z" fill="${a}"/><path d="M67 90 L160 16 V45 L106 90Z" fill="${b}"/><circle cx="38" cy="25" r="12" fill="${c}"/>`;
  if (m === 4) g = `<rect x="0" y="56" width="${w}" height="34" fill="${a}" opacity=".9"/><path d="M80 56 m-25 0 a25 25 0 0 1 50 0Z" fill="${b}"/>` + [63, 70, 79].map((y) => `<rect x="0" y="${y}" width="${w}" height="1.5" fill="${bg}" opacity=".6"/>`).join('');
  if (m === 5) g = `<circle cx="109" cy="29" r="16" fill="${c}"/><path d="M0 59 Q40 45 80 59 T160 59 V90 H0Z" fill="${a}"/><path d="M0 72 Q40 59 80 72 T160 72 V90 H0Z" fill="${b}"/>`;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${bg}"/>${g}</svg>`)}`;
}

const LIST_NAMES: [string, number][] = [['Night Drive', 41], ['Rainy Window', 28], ['Slow Sunday', 36], ['Neon Coast', 64], ['Late Shift', 19], ['Morning Light', 45], ['Paper Lanterns', 52], ['Open Road', 73], ['Harbor Lights', 30], ['Quiet Hours', 22], ['Glass Harbor Mix', 17], ['Static Bloom Sessions', 58]];
/** A mock upload day (YYYY-MM-DD): up to about three years back, from the id's hash. */
const mockDay = (hash: number): string => new Date(Date.now() - (1 + (hash % 1000)) * 86_400_000).toISOString().slice(0, 10);

const SONGS: [string, string][] = [['Glass Harbor', 'Mira Vale'], ['Low Tide Motel', 'Aurora Set'], ['Violet Hour', 'Juno Park'], ['Static Bloom', 'The Night Shift'], ['Afterglow Avenue', 'Mira Vale'], ['Cassette Rain', 'Aurora Set'], ['Northbound Lights', 'Juno Park'], ['Soft Circuit', 'The Night Shift'], ['Last Train West', 'Mira Vale'], ['Sleepwalk Radio', 'Aurora Set'], ['Paper Moon Café', 'Juno Park'], ['Slow Orbit', 'The Night Shift']];
const LONG_STEM = 'an extremely long name for late evenings when the lights are low and the rain keeps going and going';
const vid = (n: number) => `mock${String(n).padStart(7, '0')}`.slice(0, 11).padEnd(11, 'x');
const listId = (n: number) => `PLmocklist${String(n).padStart(3, '0')}`;
/** A channel id of the right shape (`UC` and 22 more) for a number: the now-playing channel link opens it. */
const mockChannelId = (n: number) => `UCmockchannel${String(n % 100_000_000_000).padStart(11, '0')}`;
/** The channel the mixed search mock finds (Watch search with `wmix=full|noplaylists`); the channel feeds mock answers it too. */
export const MIXED_CHANNEL = { id: mockChannelId(7), title: 'Lofi Harbor' };

/** The Saved tab's invented lists: id, name, count, channel and the motif of its cover (null: drawn tile). */
const MUSIC_MOCK: [string, string, number | null, string | null, number | null][] = [
  ['RDTMAK5uy_mockReplayMix0000000000000', 'Replay Mix', 50, null, 60],
  ['RDCLAK5uy_mockEuphoria000000000000000', 'Electronic Euphoria', 75, null, 61],
  ['RDCLAK5uy_mockBliss000000000000000000', 'Electronic Bliss', null, null, 62],
  ['PLmockMusicAmbientBass00000000', 'Ambient Bass', null, null, 63],
  ['PLmockMusicDystopianSynth00000', 'Dystopian Synthwave', null, null, 64],
  ['OLAK5uy_mockAlbumHarborMother0000000', 'Harbor Mother', 12, 'Mira Vale - Topic', 65],
  ['OLAK5uy_mockAlbumInnerLight000000000', 'Inner Light', 10, 'Juno Park, Aurora Set and The Night Shift', 66],
  ['OLAK5uy_mockAlbumPetalsFall000000000', 'Petals Fall', 9, null, null],
  ['RDTMAK5uy_mockRecapYear0000000000000', 'Recap 2026', 40, null, 67],
];
/**
 * YouTube Music's own lists carry square art on `i.ytimg.com/s_p/`: the mock "Electronic Euphoria" answers one (in the
 * playlist search and the list details), and `devArts` stands a drawn square in for it, so no picture is fetched.
 */
export const EUPHORIA_ID = MUSIC_MOCK[1]![0];
export const EUPHORIA_ART = `https://i.ytimg.com/s_p/${EUPHORIA_ID}/sddefault.jpg`;
const squareArt = (): string => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="#241038"/><circle cx="80" cy="80" r="62" fill="#9a7bff"/><circle cx="80" cy="80" r="44" fill="#ff3d9a"/><circle cx="80" cy="80" r="26" fill="#ffd9a0"/><circle cx="80" cy="80" r="7" fill="#241038"/></svg>';
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};
devArts.set(EUPHORIA_ART, squareArt());
/** Playlists of `wsongs=one` and `wsongs=many`, by how many songs they hold. */
const SONGS_MOCK: Record<string, number> = { PLmockSongsOne0001: 1, PLmockSongsMany001: 200 };
/** The personal mix of `ytmusic=mix`: its songs answer not found. */
const UNREADABLE_MIX = 'RDTMAK5uy_mockPersonalMix000000000000';
const coverId = (n: number) => `mockCover${String(n).padStart(2, '0')}`;

function seedMusic(knob: string | null): void {
  for (let n = 60; n < 70; n += 1) devCovers.set(coverId(n), motif(n));
  if (!knob) return;
  const now = Date.now();
  let lists: MusicList[] = MUSIC_MOCK.map(([id, title, count, channel, cover], i) => ({ id, title, addedAt: now - i * 1000, infoAt: now, ...(count ? { count } : {}), ...(channel ? { channel } : {}), ...(cover !== null ? { cover: coverId(cover) } : {}) }));
  if (knob === 'none') lists = [];
  if (knob === 'few') lists = lists.slice(1, 3);
  if (knob === 'mix') lists = [{ id: UNREADABLE_MIX, title: 'My Supermix', addedAt: now + 1000, infoAt: now }, ...lists];
  if (knob === 'long')
    lists = Array.from({ length: 50 }, (_, i) => ({ id: `PLmockMusicLong${String(i).padStart(15, '0')}`, title: `Long list ${i + 1}, ${LONG_STEM}`, count: 100 + i, addedAt: now - i * 1000, infoAt: now, cover: coverId(60 + (i % 8)) }));
  localStorage.setItem(MUSIC_KEY, JSON.stringify(lists));
  useMusicLists.setState({ lists });
}

/** Discover's shelves: the titles YouTube Music showed on one day, with invented ids and plain coloured covers. */
const NEW_ALBUMS: [string, string, string][] = [['Southern Soul', 'Album', 'Sir Charles Jones'], ['The Last Show: One More for the Road - The Finale (Live From Nashville)', 'Album', 'Alan Jackson'], ['Grand Theft Auto VI: Original Score', 'Album', 'Justice & Grand Theft Auto VI'], ['Valhalla Reckoning', 'Album', 'RAVNLORE'], ['NITROUS', 'Album', 'Don Toliver'], ['Insuperables', 'Album', "Los Player's de Tuzantla"], ['This Ain’t For Entertainment Purposes (feat. Rockdale Tony)', 'Single', 'Butter Knife Shawty'], ['Country Hits 2026, Vol. 17 (instrumental)', 'Album', 'Party Tyme'], ['Knew Better', 'Album', 'Big Yak'], ['Pop Out', 'Single', 'Fetty P Franklin'], ['Special Ed', 'Album', 'Eddie Valero'], ['En la Sierra Fiesta Privada', 'EP', 'alameños de la sierra']];
const NEW_VIDEOS: [string, string][] = [['Moresson - Anesthesia (Original Mix 🎧) | BASS BOOSTED', 'Moresson'], ['RESENHA 062 (Medley) [Live] (feat. Mc Dricka, Bruno & Denner, MC Davi & Vitti)', 'Humberto & Ronaldo, MC Livinho & MC MARI'], ['N8KIND® – Ich hab an dich gedacht | Offizielles Musikvideo 2026', 'N8KIND'], ['James Malikey - Anemoia | Relaxing Piano (Official Video)', 'James Malikey'], ['Resenha 075', 'Thay Oliveira, Vitorinha, Wilson Castro & Petter Ferraz'], ['Behind the Rain', 'Novi'], ['LNMLDM', 'Hades66'], ['Nico Cain - Black Snow (Music Video)', 'Nico Cain'], ['Tu Kya Hai Mere Liye', 'Aarzoo Khaan'], ['Que Retumbe El Norte', 'Eirik Varen'], ['Baile y Recuerdos', 'Los Felinos'], ['por ahora', 'Alleh']];
const MOOD_NAMES = ['Chill', 'Commute', 'Energize', 'Feel good', 'Focus', 'Gaming', 'Party', 'Romance', 'Sad', 'Sleep', 'Workout', 'African', 'Arabic', 'Blues', 'Classical', 'Country & Americana', 'Dance & electronic', 'Decades', 'Folk & acoustic', 'Hip-hop', 'Indie & alternative', 'J-Pop', 'Jazz', 'K-Pop', 'Latin', 'Metal', 'Pop', 'R&B & soul', 'Reggae & caribbean', 'Rock'];
const plainCover = (n: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><rect width="160" height="160" fill="hsl(${(n * 47) % 360} 45% ${28 + (n % 3) * 9}%)"/></svg>`)}`;
const discoverAlbums = (): YtmDiscoverItem[] =>
  Array.from({ length: 24 }, (_, i) => {
    const [title, word, by] = NEW_ALBUMS[i % NEW_ALBUMS.length]!;
    const thumb = `https://yt3.googleusercontent.com/mockDiscover${i}=w544-h544`;
    devArts.set(thumb, plainCover(i));
    return { kind: 'album', id: `OLAK5uy_mockDiscover${String(i).padStart(21, '0')}`, title, word, by, thumb };
  });
const discoverVideos = (): YtmDiscoverItem[] =>
  Array.from({ length: 24 }, (_, i) => {
    const [title, by] = NEW_VIDEOS[i % NEW_VIDEOS.length]!;
    const id = `mockDisc${String(i).padStart(3, '0')}`;
    devCovers.set(id, plainCover(i + 5));
    return { kind: 'video', id, title, word: null, by, thumb: plainCover(i + 5) };
  });

export function registerYoutubeMocks(): void {
  // The saved video's cover is drawn from its id, so the pictures are registered before the Saved tab shows.
  const albums = discoverAlbums();
  const videos = discoverVideos();
  seedMusic(new URLSearchParams(window.location.search).get('ytmusic'));
  const mode = () => new URLSearchParams(window.location.search).get('youtube') ?? 'off';
  let setup = !['off', 'rejectsave', 'missing'].includes(mode());
  let signedIn = ['in', 'broken', 'missing'].includes(mode());
  let damaged = mode() === 'unreadable';
  let waitingNative = mode() === 'reloaded';
  const lib = () => new URLSearchParams(window.location.search).get('ytlib') ?? 'full';
  const long = () => lib() === 'long';
  let searched = 0;
  const left = () => (lib() === 'spent' ? 0 : Math.max(0, (lib() === 'low' ? 12 : 100) - searched));
  const video = (n: number, playable: YtPlayable = 'yes', stem = SONGS[n % SONGS.length]): YtVideo => ({
    id: vid(n),
    title: long() ? `${stem[0]}, ${LONG_STEM}` : stem[0],
    channel: long() ? `${stem[1]} and the Lantern Choir with the Quiet Geometry Orchestra, a very long channel name` : stem[1],
    channelId: mockChannelId(n % SONGS.length),
    seconds: playable === 'removed' || playable === 'private' ? 0 : n === 0 ? 214 : 150 + ((n * 37) % 240),
    thumb: motif(n),
    playable,
    ...(playable === 'yes' || playable === 'embed' || playable === 'region' ? extras(n) : {}),
  });
  /** Views, likes, upload day and description of a mock video: invented, the same for the same number. */
  const VIEWS = [2_400_000, 1_100_000, 312_000, 4_800_000, 87_000, 9_600_000, 640_000, 22_000, 900, 15_300, 2_000_000, 48_000];
  const LIKES = [58_000, 24_000, 6_000, 61_000, 2_000, 140_000, null, 900, 41, 480, 39_000, 1_200];
  const WORDS = 'Two hours of slow synth and city pop for late night drives and focus. Tracklist in the comments. Artwork by the channel, all music licensed for this mix. Thanks for listening, and see you in the next one.';
  const extras = (n: number): Pick<YtVideo, 'views' | 'likes' | 'published' | 'description'> => ({
    views: VIEWS[n % VIEWS.length]!,
    likes: LIKES[n % LIKES.length]!,
    published: `${2019 + (n % 6)}-${String(1 + ((n * 5) % 12)).padStart(2, '0')}-14`,
    description: n % 7 === 6 ? null : WORDS,
  });
  const failing = () => {
    const m = lib();
    if (m === 'unset') throw new Error('not set up');
    if (m === 'down' || m === 'busy' || m === 'again') throw new Error(m === 'again' ? 'sign in again' : m);
  };
  const never = <T,>() => new Promise<T>(() => undefined);
  const paged = <T,>(all: T[], token: unknown): YtPage<T> => {
    const start = typeof token === 'string' ? Number(token.replace('p', '')) : 0;
    const end = Math.min(all.length, start + 50);
    return { items: all.slice(start, end), next: end < all.length ? `p${end}` : null };
  };
  const playlists = (): YtPlaylist[] => {
    const m = lib();
    if (m === 'empty') return [];
    const names = m === 'few' ? LIST_NAMES.slice(0, 2) : LIST_NAMES;
    return names.map(([title, count], i) => ({ id: listId(i), title: long() ? `${title}, ${LONG_STEM}` : title, count: long() ? 2000 : count, thumb: motif(i) }));
  };
  const GREY: Record<number, YtPlayable> = { 4: 'embed', 11: 'region', 19: 'private', 27: 'removed' };
  mocks.set('wall2_youtube_playlists', (args) => {
    failing();
    if (lib() === 'slow') return never();
    return paged(playlists(), args?.pageToken);
  });
  mocks.set('wall2_youtube_items', (args) => {
    failing();
    // `wsongs=` with `youtube=out`: the songs page of a signed-out wall. The other states keep their drawn rows.
    if (!signedIn && new URLSearchParams(window.location.search).has('wsongs')) throw new Error('sign in again');
    const onPage = pageItems(String(args?.playlistId), args?.pageToken, motif);
    if (onPage) return onPage;
    if (lib() === 'slow') return never();
    if (lib() === 'gone') throw new Error('not found');
    if (lib() === 'empty') return { items: [], next: null };
    if (args?.playlistId === UNREADABLE_MIX) throw new Error('not found');
    const music = MUSIC_MOCK.findIndex(([id]) => id === args?.playlistId);
    if (music >= 0) {
      const count = MUSIC_MOCK[music]![2] ?? 30;
      return paged(Array.from({ length: count }, (_, i) => video(300 + music * 100 + i, 'yes', SONGS[(i + music) % SONGS.length])), args?.pageToken);
    }
    const list = playlists().find((p) => p.id === args?.playlistId);
    const n = SONGS_MOCK[String(args?.playlistId)] ?? list?.count ?? 41;
    const all = Array.from({ length: n }, (_, i) => video(i, n >= 30 && !long() ? GREY[i] ?? 'yes' : 'yes'));
    return paged(all, args?.pageToken);
  });
  // List details for the Saved tab: the invented lists answer; any other id (a pasted link) answers as a curated list of
  // 20 songs named after its id, and the personal mix answers nothing.
  mocks.set('wall2_youtube_list_info', (args) => {
    failing();
    const ids: string[] = Array.isArray(args?.ids) ? args.ids : [];
    return ids.flatMap((id): YtListInfo[] => {
      if (id === UNREADABLE_MIX) return [];
      const m = MUSIC_MOCK.find(([x]) => x === id);
      if (m) return [{ id, title: m[1], channel: m[3], thumb: id === EUPHORIA_ID ? EUPHORIA_ART : m[4] === null ? null : motif(m[4]), count: m[2] }];
      return [{ id, title: `Pasted list ${id.slice(-4)}`, channel: null, thumb: motif(68), count: 20 }];
    });
  });
  mocks.set('wall2_youtube_liked', (args) => {
    failing();
    if (lib() === 'slow') return never();
    const m = lib();
    const n = m === 'empty' ? 0 : m === 'few' ? 3 : 30;
    return paged(Array.from({ length: n }, (_, i) => video(100 + i, i === 6 ? 'embed' : 'yes', SONGS[(i + 5) % SONGS.length])), args?.pageToken);
  });
  // The mood chips: ten searches a week, a mood kept after its first answer (the week itself is not simulated).
  const moodKept = new Map<string, YtVideo[]>();
  let moodSpent = 0;
  mocks.set('wall2_youtube_mood', (args): YtMoodAnswer => {
    const knob = new URLSearchParams(window.location.search).get('ytmood') ?? 'ok';
    if (knob === 'down') throw new Error('down');
    const name = String(args?.mood ?? '').trim().toLowerCase();
    const kept = moodKept.get(name);
    if (kept) return { items: kept, cached: true, searchesLeft: 10 - moodSpent, backAt: null };
    if (knob === 'spent' || moodSpent >= 10) return { items: [], cached: false, searchesLeft: 0, backAt: Math.floor(Date.now() / 1000) + 3 * 86400 };
    moodSpent += 1;
    const seed = 300 + [...name].reduce((n, c) => n + c.charCodeAt(0), 0) % 40;
    const items = knob === 'empty' ? [] : Array.from({ length: 12 }, (_, i) => video(seed + i, 'yes', SONGS[(seed + i) % SONGS.length]));
    moodKept.set(name, items);
    return { items, cached: false, searchesLeft: 10 - moodSpent, backAt: null };
  });
  const searchItems = (): YtVideo[] => {
    const longLen = [42_900, 359_999, 36_000, 3_599];
    const items = Array.from({ length: 12 }, (_, i) => video(200 + i, 'yes', SONGS[i % SONGS.length]));
    if (new URLSearchParams(window.location.search).get('ytlen') === 'long') longLen.forEach((seconds, i) => { items[i] = { ...items[i]!, seconds }; });
    return items;
  };
  mocks.set('wall2_youtube_search', (args) => {
    failing();
    if (lib() === 'slow') return never();
    if (left() <= 0) throw new Error('quota');
    searched += 1;
    const words = String(args?.query ?? '').trim().toLowerCase();
    if (words === 'nothing') return { items: [], next: null };
    return { items: searchItems(), next: null };
  });
  // Watch's mixed search: the same budget and slow knob as the search above, plus a channel and playlists (`wmix=`).
  // `ytm=` picks the YouTube Music search state: ok (default), degraded, empty, down, shape, limited, spent, off or file (off
  // because the state file could not be read; either press of the switch writes it again).
  // The switch in Tools flips the mock's own on flag, so the off round trip works without a reload.
  const ytmKnob = () => new URLSearchParams(window.location.search).get('ytm') ?? 'ok';
  let ytmOn = ytmKnob() !== 'off' && ytmKnob() !== 'file';
  let ytmFile = ytmKnob() === 'file';
  const minutesAgo = (m: number) => Math.floor(Date.now() / 1000) - m * 60;
  const ytmHealth = (): YtmHealth => {
    const knob = ytmKnob();
    const state: YtmState = !ytmOn ? 'off' : knob === 'down' || knob === 'shape' ? 'down' : knob === 'limited' ? 'limited' : knob === 'degraded' ? 'degraded' : 'ok';
    return {
      state, on: ytmOn, since: state === 'ok' ? null : minutesAgo(47), reason: ytmFile ? 'file' : state === 'down' ? (knob === 'shape' ? 'shape' : 'canary') : null,
      lastOk: minutesAgo(state === 'down' ? 60 * 20 : 12), canaryAt: minutesAgo(90), left: knob === 'spent' ? 0 : 57,
      until: state === 'limited' ? minutesAgo(-31) : null, back: null,
    };
  };
  const YTM_ROWS: YtmRow[] = [
    { kind: 'playlist', id: EUPHORIA_ID, title: 'Electronic Euphoria', by: 'YouTube Music', count: 75, year: null, thumb: EUPHORIA_ART },
    { kind: 'playlist', id: MUSIC_MOCK[2]![0], title: 'Electronic Bliss', by: 'YouTube Music', count: 100, year: null, thumb: null },
    { kind: 'album', id: MUSIC_MOCK[5]![0], title: 'Harbor Mother', by: 'Mira Vale', count: null, year: 2023, thumb: null },
    { kind: 'album', id: MUSIC_MOCK[6]![0], title: 'Inner Light', by: 'Juno Park', count: null, year: 2024, thumb: null },
  ];
  mocks.set('wall2_ytmusic_health', (): YtmHealth => ytmHealth());
  mocks.set('wall2_ytmusic_set_on', (args): YtmHealth => { ytmOn = args?.on === true; ytmFile = false; return ytmHealth(); });
  const discKnob = () => new URLSearchParams(window.location.search).get('ytdisc') ?? 'ok';
  let discOn = discKnob() !== 'off';
  const discHealth = (): YtmHealth => {
    const knob = discKnob();
    const down = knob === 'down' || knob === 'downnew' || knob === 'shape';
    const state: YtmState = !discOn ? 'off' : down ? 'down' : knob === 'limited' ? 'limited' : 'ok';
    return { state, on: discOn, since: down ? minutesAgo(47) : null, reason: state === 'down' ? (knob === 'shape' ? 'shape' : 'down') : null, lastOk: knob === 'downnew' ? null : minutesAgo(down ? 60 * 20 : 12), canaryAt: null, left: knob === 'spent' ? 0 : 11, until: state === 'limited' ? minutesAgo(-31) : null, back: null };
  };
  mocks.set('wall2_ytmusic_discover_health', (): YtmHealth => discHealth());
  mocks.set('wall2_ytmusic_discover_set_on', (args): YtmHealth => { discOn = args?.on === true; return discHealth(); });
  mocks.set('wall2_ytmusic_discover', () => {
    const knob = discKnob();
    if (knob === 'slow') return never();
    const health = discHealth();
    const bare = knob === 'downnew' || knob === 'off';
    const problem: YtmDiscover['problem'] = !discOn ? 'off' : knob === 'downnew' ? 'down' : knob === 'down' || knob === 'shape' || knob === 'limited' || knob === 'spent' ? knob : null;
    const answer: YtmDiscover = {
      albums: bare && problem ? null : { title: 'New albums & singles', items: albums },
      videos: bare && problem ? null : { title: 'New music videos', items: videos },
      moods: bare && problem ? [] : MOOD_NAMES, readAt: bare && problem ? null : health.lastOk, stale: problem !== null, problem, health,
    };
    return answer;
  });
  mocks.set('wall2_ytmusic_search', (args): YtmAnswer => {
    const knob = ytmKnob();
    if (!ytmOn) throw new Error('off');
    if (knob === 'down' || knob === 'shape' || knob === 'limited' || knob === 'spent') throw new Error(knob);
    const kind = String(args?.kind ?? 'all');
    const words = String(args?.query ?? '').trim().toLowerCase();
    const items = knob === 'empty' || words === 'nothing' ? [] : YTM_ROWS.filter((r) => kind === 'all' || (kind === 'featured' ? r.kind === 'playlist' : r.kind === 'album'));
    return { items, state: ytmHealth().state, left: 57 };
  });

  mocks.set('wall2_youtube_search_mixed', (args): YtMixedSearch | Promise<YtMixedSearch> => {
    failing();
    if (lib() === 'slow') return never<YtMixedSearch>();
    if (left() <= 0) throw new Error('quota');
    searched += 1;
    const words = String(args?.query ?? '').trim().toLowerCase();
    if (words === 'nothing') return { channel: null, playlists: [], videos: [], searchesLeft: left() };
    const mix = new URLSearchParams(window.location.search).get('wmix') ?? 'full';
    const channel = mix === 'nochannel' || mix === 'nothing' ? null : { ...MIXED_CHANNEL, pic: null, subscribers: 1_200_000, videos: 340 };
    const found: [string, number, string, number][] = [['Rainy window lofi', 84, 'Lofi Harbor', 7], ['Lofi beats to code to', 52, 'Juno Park', 8], ['Night bus home', 31, 'Glass Harbor', 9], ['Tape hiss Sundays', 19, 'Mira Vale', 10]];
    const playlists = mix === 'noplaylists' || mix === 'nothing' ? [] : found.map(([title, count, name, n], i) => ({ id: `PLmockFoundList${String(i).padStart(4, '0')}`, title, count, thumb: motif(40 + i), channel: name, channelId: mockChannelId(n) }));
    return { channel, playlists, videos: searchItems(), searchesLeft: left() };
  });
  // The channel page's reads: any mock channel answers (Lofi Harbor by its own name, the rest by a song's channel name).
  const chanPage = () => new URLSearchParams(window.location.search).get('wchanpage');
  const chanNumber = (id: string) => Number(id.slice(-11)) || 0;
  mocks.set('wall2_youtube_channel_info', (args): YtChannel | Promise<YtChannel> => {
    if (!signedIn) throw new Error('sign in again');
    const id = String(args?.id ?? '');
    if (!/^UCmockchannel\d{11}$/.test(id)) throw new Error('not found');
    if (chanPage() === 'slow') return never<YtChannel>();
    if (chanPage() === 'longname') return { id, title: LONG_CHANNEL, pic: null, subscribers: 123_000_000, videos: 12_340 };
    return { id, title: id === MIXED_CHANNEL.id ? MIXED_CHANNEL.title : SONGS[chanNumber(id) % SONGS.length]![1], pic: null, subscribers: chanPage() === 'hidden' ? null : 1_200_000, videos: uploadCount() };
  });
  mocks.set('wall2_youtube_channel_playlists', (args): YtChannelLists | Promise<YtChannelLists> => {
    if (!signedIn) throw new Error('sign in again');
    if (!/^UCmockchannel\d{11}$/.test(String(args?.id ?? ''))) throw new Error('invalid');
    if (chanPage() === 'slow') return never<YtChannelLists>();
    if (chanPage() === 'noplaylists') return { items: [], total: 0 };
    const items = pageLists(motif);
    return { items, total: items.length };
  });
  // A playlist search is its own call: it spends one search, and the same words again are free.
  const heardLists = new Set<string>();
  mocks.set('wall2_youtube_search_playlists', (args): YtPlaylistSearch => {
    failing();
    const words = String(args?.query ?? '').trim().toLowerCase();
    if (!words) throw new Error('invalid');
    if (!heardLists.has(words)) {
      if (left() <= 0) throw new Error('quota');
      searched += 1;
      heardLists.add(words);
    }
    const n = words === 'nothing' ? 0 : 20;
    const found = Array.from({ length: n }, (_, i) => ({ id: `PLfound${i}`, title: LIST_NAMES[i % LIST_NAMES.length][0], count: 10 + i * 3, thumb: motif(30 + i) }));
    // YouTube Music's own list leads a search for it, with its square art.
    if (n > 0 && words.includes('electronic')) found.unshift({ id: EUPHORIA_ID, title: 'Electronic Euphoria', count: 76, thumb: EUPHORIA_ART });
    return { playlists: found, searchesLeft: left() };
  });
  mocks.set('wall2_youtube_videos', (args) => {
    if (!signedIn) throw new Error('sign in again');
    const detailMode = new URLSearchParams(window.location.search).get('ytdetails') ?? 'ok';
    if (detailMode === 'slow') return never<YtDetail[]>();
    if (detailMode === 'down') throw new Error('down');
    if (detailMode === 'none') return [];
    const ids = Array.isArray(args?.ids) ? args.ids.filter((id): id is string => typeof id === 'string') : [];
    return ids.map((id) => {
      const hash = Array.from(id).reduce((sum, char) => (sum * 33 + char.charCodeAt(0)) >>> 0, 0);
      const song = SONGS[hash % SONGS.length];
      return { id, title: song[0], channel: song[1], channelId: mockChannelId(hash % SONGS.length), seconds: 150 + (hash % 240), views: 1000 + (hash % 900_000), published: mockDay(hash), thumb: motif(hash), ...pageFigures(id) } satisfies YtDetail;
    });
  });
  // The play record: `ytplayed=` seeds it in a development build (`none`, or a count up to 12; default 6; the times are days back).
  const playedSeed = (): { id: string; at: number }[] => {
    const knob = new URLSearchParams(window.location.search).get('ytplayed') ?? '6';
    const n = knob === 'none' ? 0 : Math.min(12, Math.max(0, Number(knob) || 0));
    const now = Math.floor(Date.now() / 1000);
    const days = [0.2, 1, 2, 4, 7, 9, 12, 15, 20, 24, 27, 29];
    return Array.from({ length: n }, (_, i) => ({ id: vid(300 + i), at: now - Math.round(days[i]! * 86400) }));
  };
  let played: { id: string; at: number }[] | null = null;
  mocks.set('wall2_youtube_played', () => {
    if (!signedIn) throw new Error('sign in again');
    if (new URLSearchParams(window.location.search).get('ytfy') === 'down') throw new Error('down');
    played ??= playedSeed();
    return played.slice();
  });
  mocks.set('wall2_youtube_note_play', (args) => {
    const id = typeof args?.id === 'string' ? args.id : '';
    played ??= playedSeed();
    played = [{ id, at: Math.floor(Date.now() / 1000) }, ...played.filter((p) => p.id !== id)].slice(0, 200);
  });
  mocks.set('wall2_youtube_forget_played', () => { played = []; });
  mocks.set('wall2_youtube_status', () => {
    if (mode() === 'down') throw new Error('failed');
    const reason = mode() === 'missing' && !setup && signedIn ? 'setup missing' : !setup ? 'not set up' : waitingNative ? 'signing in' : damaged ? 'setup unreadable' : mode() === 'again' && !signedIn ? 'sign in again' : mode().startsWith('broken') ? 'setup broken' : null;
    return { setup, signedIn, reason, searchesLeft: signedIn ? left() : null };
  });
  mocks.set('wall2_youtube_set_client', () => {
    if (mode() === 'rejectsave') throw new Error('invalid');
    setup = true;
    damaged = false;
  });
  mocks.set('wall2_youtube_forget_client', () => {
    setup = false;
    damaged = false;
  });
  mocks.set('wall2_youtube_sign_in', () => {
    if (mode() === 'waiting') return new Promise<void>(() => undefined);
    if (mode() === 'refuse') throw new Error('denied');
    signedIn = true;
  });
  mocks.set('wall2_youtube_cancel_sign_in', () => {
    waitingNative = false;
  });
  mocks.set('wall2_youtube_sign_out', () => { signedIn = false; played = []; });
  const scrolled = Number(new URLSearchParams(window.location.search).get('ytscroll'));
  if (scrolled > 0) {
    const seen = new WeakSet<Element>();
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('.yt-rowscroll')) {
        if (seen.has(el) || !el.querySelector('.yt-row') || el.scrollHeight - el.clientHeight < scrolled) continue;
        seen.add(el);
        // The scroll event of this one move reaches no listener (a menu opened on a row at once would close on it).
        el.addEventListener('scroll', (e) => e.stopImmediatePropagation(), { once: true, capture: true });
        el.scrollTop = scrolled;
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
  const play = new URLSearchParams(window.location.search).get('ytplay');
  if (play && new URLSearchParams(window.location.search).get('watch') === 'mock') setTimeout(() => startPlayMock(play), 700);

  /** What `ytplay=` does: the same calls a click makes, then the reports the player would send. */
  function startPlayMock(what: string): void {
    const night = Array.from({ length: 41 }, (_, i) => video(i, GREY[i] ?? 'yes'));
    const songs = { list: 'songs', playlistId: listId(0) } as const;
    const report = (v: YtVideo, time: number) => useWatchStore.getState().setReport({ started: true, time, duration: v.seconds || 214, title: v.title, channel: v.channel });
    if (what === 'watch') {
      const st = useWatchStore.getState();
      const item = st.saved[0];
      if (!item) return;
      st.play(item);
      st.setTab('listen');
      st.setReport({ started: true, time: 754, duration: 2710, title: item.label, channel: 'Night Garden Radio' });
      return;
    }
    if (what === 'liked') {
      const liked = Array.from({ length: 30 }, (_, i) => video(100 + i, i === 6 ? 'embed' : 'yes', SONGS[(i + 5) % SONGS.length]));
      playFrom(liked, 2, { list: 'liked' });
      report(liked[2]!, 66);
      return;
    }
    if (what === 'search') {
      const found = Array.from({ length: 12 }, (_, i) => video(200 + i, 'yes', SONGS[i % SONGS.length]));
      playFrom(found, 1, { list: 'found', query: 'night' });
      report(found[1]!, 66);
      return;
    }
    if (what === 'ended') {
      playFrom(night, 40, songs);
      report(night[40]!, night[40]!.seconds);
      useWatchStore.getState().setReport({ ended: true });
      useWatchStore.getState().setPaused(true);
      return;
    }
    const two = new URLSearchParams(window.location.search).get('ytqueue') === 'two';
    // With a list queued, Night Drive plays near its end (four songs left), so Up next shows the "Then" divider in view.
    let at = 0;
    if (two) {
      let left = 0;
      for (at = night.length - 1; at > 0 && left < 4; at -= 1) if (night[at]!.playable === 'yes') left += 1;
      while (at > 0 && night[at]!.playable !== 'yes') at -= 1;
    }
    playFrom(night, at, songs);
    if (two) {
      const [id, title, count, , cover] = MUSIC_MOCK[1]!;
      const rows = Array.from({ length: 50 }, (_, i) => video(400 + i, 'yes', SONGS[(i + 1) % SONGS.length]));
      queueList(rows, { list: 'songs', playlistId: id }, { title, thumb: cover === null ? null : motif(cover), count, next: 'p50', pages: 1 });
    }
    if (what === 'refused') {
      useWatchStore.getState().setNeedsClick(true);
      return;
    }
    const pm = (new URLSearchParams(window.location.search).get('ytpm') ?? '').split(',');
    if (pm.includes('shuffle')) setQueueShuffle(true);
    if (pm.includes('all')) setQueueRepeat('all');
    if (pm.includes('one')) setQueueRepeat('one');
    report(night[at]!, 66);
    if (what === 'paused') useWatchStore.getState().setPaused(true);
    if (what === 'skipped') setTimeout(() => useWatchStore.getState().setReport({ error: 101 }), 60);
    if (what === 'five') {
      useWatchStore.getState().stop();
      setNote(FIVE_LINE);
    }
  }
}
