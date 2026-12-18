import { invoke } from '../bridge/tauri';
import { beforeYtmCall } from '../settings/extras';

/**
 * What the wall may know about the YouTube sign-in: whether a Google client is set up, whether a
 * sign-in is stored, and one fixed word. The client id, the client secret and the tokens never
 * come back from Rust. `searchesLeft` is the search budget of the day (20 searches, counted from midnight
 * Pacific), only while signed in.
 */
export interface YoutubeStatus { setup: boolean; signedIn: boolean; reason: string | null; searchesLeft: number | null }
/** One of the owner's playlists. `thumb` is an address Rust built (`https://i.ytimg.com/vi/<id>/...`) or null. */
export interface YtPlaylist { id: string; title: string; count: number; thumb: string | null }
/** Whether a video can play outside YouTube: `embed` and `region` only on YouTube, `private`, or `removed`. */
export type YtPlayable = 'yes' | 'embed' | 'private' | 'removed' | 'region';
/**
 * One video. `seconds` is 0 when YouTube gives no length. The rest comes with the same details read and is absent or null
 * when YouTube gave none (a hidden like count): `views` and `likes` are counts, `published` is the upload day as
 * `YYYY-MM-DD`, `description` is one line of at most 600 characters.
 */
export interface YtVideo { id: string; title: string; channel: string; /** The channel's id when YouTube gave a valid one (older builds send none). */ channelId?: string | null; seconds: number; thumb: string | null; playable: YtPlayable; views?: number | null; likes?: number | null; published?: string | null; description?: string | null }
/** What YouTube says about one video of an own playlist. `seconds` is null for a live video or when no length came back. */
export interface YtDetail { id: string; title: string | null; channel: string | null; /** The channel's id when YouTube gave a valid one (older builds send none). */ channelId?: string | null; seconds: number | null; /** Views, when the details call says (older builds send none). */ views?: number | null; /** The upload day (YYYY-MM-DD), when Google gave one (older builds send none). */ published?: string | null; /** True when the video is streaming live right now, false when not (from the same details call; never stored). Absent when Google gave none or on older builds. */ live?: boolean | null; /** Development mocks only (a drawn motif, so no picture is fetched); Rust sends none. */ thumb?: string | null }
/** One play the wall made: a video id and when it started (seconds since 1970). Nothing else is kept. */
export interface YtPlayed { id: string; at: number }
/** A channel a mixed search found. `subscribers` is null when the channel hides its count. */
export interface YtChannel { id: string; title: string; pic: string | null; subscribers: number | null; videos: number | null }
/** A playlist a mixed search found, with its count, its cover and the channel that made it. */
export interface YtFoundPlaylist { id: string; title: string; count: number; thumb: string | null; channel: string | null; channelId: string | null }
/** The answer of a mixed search (Watch): the first channel found, up to four playlists, the videos, and the day's searches left. */
/** A channel's public playlists for its page (up to 50 that play) and how many YouTube says it has. */
export interface YtChannelLists { items: YtPlaylist[]; total: number }
export interface YtMixedSearch { channel: YtChannel | null; playlists: YtFoundPlaylist[]; videos: YtVideo[]; searchesLeft: number }
/** The answer of a playlist search: the playlists and what is left of the day's search budget. */
export interface YtPlaylistSearch { playlists: YtPlaylist[]; searchesLeft: number }
/**
 * A mood chip's answer: the videos, whether they were kept from an earlier click (no search spent), the mood
 * searches left in the rolling 7 days, and, only when the budget is spent and nothing is kept, the time (seconds
 * since 1970) the oldest search leaves the window.
 */
export interface YtMoodAnswer { items: YtVideo[]; cached: boolean; searchesLeft: number; backAt: number | null }
/** A YouTube Music search kind: `all` (top result and shelves, Watch), `featured` (YouTube Music's own playlists) or `albums`. */
export type YtmKind = 'all' | 'featured' | 'albums';
/** One row Rust kept from a YouTube Music search: a YouTube Music own playlist (`RDCLAK5uy_`) or an album (`OLAK5uy_`). */
export interface YtmRow { kind: 'playlist' | 'album'; id: string; title: string; by: string | null; count: number | null; year: number | null; thumb: string | null }
/** The search's state word: `off` while the switch in Tools is off. */
export type YtmState = 'ok' | 'degraded' | 'limited' | 'down' | 'off';
/** The reason Rust gives while down; `file` is off because the state file is there but could not be read. */
export type YtmReason = 'canary' | 'shape' | 'refused' | 'down' | 'file';
export interface YtmAnswer { items: YtmRow[]; state: YtmState; left: number }
/** Times are seconds since 1970. `until` is when a rest ends; `back` is set on the Pacific day it came back. */
export interface YtmHealth { state: YtmState; since: number | null; reason: YtmReason | null; lastOk: number | null; canaryAt: number | null; on: boolean; left: number; until: number | null; back: number | null }

/** One cover of a Discover shelf. An album's id is its list (`OLAK5uy_`), a video's its video id. `word` is Album, Single or EP. */
export interface YtmDiscoverItem { kind: 'album' | 'video'; id: string; title: string; word: string | null; by: string | null; thumb: string | null }
export interface YtmDiscoverShelf { title: string; items: YtmDiscoverItem[] }
/** Why a Discover read gave nothing new; the shelves beside it are then the last good ones (`stale`). */
export type YtmDiscoverProblem = 'down' | 'shape' | 'limited' | 'spent' | 'off';
export interface YtmDiscover { albums: YtmDiscoverShelf | null; videos: YtmDiscoverShelf | null; moods: string[]; readAt: number | null; stale: boolean; problem: YtmDiscoverProblem | null; health: YtmHealth }

/** A page of answers and the token of the next page (null at the end). */
export interface YtPage<T> { items: T[]; next: string | null }
/** A saved Music list's details from `playlists.list id=` (null fields when YouTube gave none; a count of 0 comes as null). */
export interface YtListInfo { id: string; title: string | null; channel: string | null; thumb: string | null; count: number | null }
/** A list id the Saved tab may ask about: 13 to 64 of the id letters (Rust checks the same). */
export const MUSIC_LIST_ID = /^[A-Za-z0-9_-]{13,64}$/;

/** One upload from a channel's feed: the video id, its title (cleaned, at most 200 characters) and when it went up (seconds since 1970). */
export interface YtUpload { id: string; title: string; at: number }
/** One channel's latest uploads, newest first (at most 15). `stale` is true when the last read failed and an older copy is shown. */
export interface YtChannelFeed { id: string; name: string; stale: boolean; /** The read ran out of time before this channel: no copy yet means "Checking", and it is asked again soon. */ pending?: boolean; uploads: YtUpload[] }
/** A channel looked up by its @handle: its id, name and, only when it is on one of Google's two picture hosts, its picture. */
export interface YtChannelFound { id: string; title: string; pic: string | null }

/** The same patterns Rust checks, so a bad id or token is refused before any call (attack rule 11). */
export const PLAYLIST_ID = /^[A-Za-z0-9_-]{2,64}$/;
export const PAGE_TOKEN = /^[A-Za-z0-9_-]{1,128}$/;
export const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const WORD = (max: number) => new RegExp(`^[A-Za-z0-9_-]{1,${max}}$`);
const ART_NAME = WORD(64);
const ART_WORD = WORD(200);
const ART_SIZE = WORD(40);
/** The longest checked art address (the rebuilt one): the one cap Rust (`ART_MAX_LEN`), `checkedArt` and the pins share. */
export const ART_MAX_LEN = 512;
const GOOGLE_IMAGE_HOSTS = ['yt3.ggpht.com', 'yt4.ggpht.com', 'lh3.googleusercontent.com', 'yt3.googleusercontent.com'];

/**
 * A YouTube Music list's own square art, checked part by part by the rules `thumb_kind` applies in `wall2_youtube.rs`
 * and rebuilt from the checked parts: `https://i.ytimg.com/s_p/<list id>/<file>.<jpg|jpeg|png|webp>` (or the same under `pl_c`, a list's own set square), or a path of one to four
 * words on a Google image host (the last word may end `=<size words>`). https only, an exact host (no port, no user), no
 * query or fragment, nothing else. Returns the rebuilt address, or null. The video-frame shape (`i.ytimg.com/vi/`) is not
 * handled here: it is kept as a video id.
 */
export function checkedArt(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > 2048 || !url.startsWith('https://')) return null;
  const rest = url.slice('https://'.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return null;
  const host = rest.slice(0, slash);
  const path = rest.slice(slash + 1).split(/[?#]/)[0]!;
  if (host === 'i.ytimg.com') {
    const parts = path.split('/');
    if (parts.length !== 3 || (parts[0] !== 's_p' && parts[0] !== 'pl_c') || !PLAYLIST_ID.test(parts[1]!)) return null;
    const dot = parts[2]!.lastIndexOf('.');
    if (dot < 0) return null;
    const name = parts[2]!.slice(0, dot);
    const ext = parts[2]!.slice(dot + 1);
    const built = `https://i.ytimg.com/${parts[0]}/${parts[1]}/${name}.${ext}`;
    return ART_NAME.test(name) && ['jpg', 'jpeg', 'png', 'webp'].includes(ext) && built.length <= ART_MAX_LEN ? built : null;
  }
  if (!GOOGLE_IMAGE_HOSTS.includes(host)) return null;
  const words = path.split('/');
  if (words.length > 4) return null;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i]!;
    const eq = i === words.length - 1 ? w.indexOf('=') : -1;
    const head = eq < 0 ? w : w.slice(0, eq);
    if (!ART_WORD.test(head) || (eq >= 0 && !ART_SIZE.test(w.slice(eq + 1)))) return null;
  }
  const built = `https://${host}/${path}`;
  return built.length <= ART_MAX_LEN ? built : null;
}
export const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
export const HANDLE = /^[A-Za-z0-9._-]{3,30}$/;
const refuse = <T,>(): Promise<T> => Promise.reject(new Error('invalid'));
const tokenOk = (t?: string | null) => t == null || PAGE_TOKEN.test(t);

/** The two links YouTube API Services asks every app that uses them to show; Rust owns the addresses. */
export type YoutubeLink = 'youtube-terms' | 'google-privacy';

const NOT_YET_HEALTH: YtmHealth = { state: 'off', since: null, reason: null, lastOk: null, canaryAt: null, on: false, left: 0, until: null, back: null };

export const youtube = {
  status: () => invoke<YoutubeStatus>('wall2_youtube_status'),
  /** Rust checks both values and refuses while signed in. Nothing is returned, and nothing reads them back. */
  setClient: (clientId: string, clientSecret: string) => invoke<void>('wall2_youtube_set_client', { clientId, clientSecret }),
  forgetClient: () => invoke<void>('wall2_youtube_forget_client'),
  signIn: () => invoke<void>('wall2_youtube_sign_in'),
  cancelSignIn: () => invoke<void>('wall2_youtube_cancel_sign_in'),
  signOut: () => invoke<void>('wall2_youtube_sign_out'),
  /** Only the kind word goes over; the address is fixed in Rust. */
  /** The owner's playlists, a page at a time. `fresh` reads this one list from YouTube again. */
  playlists: (pageToken?: string | null, fresh?: boolean): Promise<YtPage<YtPlaylist>> =>
    tokenOk(pageToken) ? invoke<YtPage<YtPlaylist>>('wall2_youtube_playlists', { pageToken: pageToken ?? null, fresh: fresh === true }) : refuse(),
  /** One page of a playlist's videos. */
  items: (playlistId: string, pageToken?: string | null, fresh?: boolean): Promise<YtPage<YtVideo>> =>
    PLAYLIST_ID.test(playlistId) && tokenOk(pageToken) ? invoke<YtPage<YtVideo>>('wall2_youtube_items', { playlistId, pageToken: pageToken ?? null, fresh: fresh === true }) : refuse(),
  /** One page of the owner's liked videos. */
  liked: (pageToken?: string | null, fresh?: boolean): Promise<YtPage<YtVideo>> =>
    tokenOk(pageToken) ? invoke<YtPage<YtVideo>>('wall2_youtube_liked', { pageToken: pageToken ?? null, fresh: fresh === true }) : refuse(),
  /** A music search (Rust counts it against the day's budget; the same words again are free). */
  search: (query: string, anyCategory = false): Promise<YtPage<YtVideo>> => invoke<YtPage<YtVideo>>('wall2_youtube_search', anyCategory ? { query, anyCategory: true } : { query }),
  /** A playlist search, run only when asked (one search call of the day's budget; the same words again are free). */
  searchPlaylists: (query: string): Promise<YtPlaylistSearch> => invoke<YtPlaylistSearch>('wall2_youtube_search_playlists', { query }),
  /** Watch's search: videos, the first channel and up to four playlists from one search call (one of the day's 20; the same words again are free). */
  searchMixed: (query: string): Promise<YtMixedSearch> => invoke<YtMixedSearch>('wall2_youtube_search_mixed', { query }),
  /** One mood's music (Focus, Energize, ...): kept 7 days in Rust, at most 10 searches in any 7 days across all moods. */
  mood: (mood: string): Promise<YtMoodAnswer> => invoke<YtMoodAnswer>('wall2_youtube_mood', { mood }),
  /** YouTube Music search (anonymous, its own budget in Rust). Errors are fixed words: invalid, off, spent, limited, down, shape, busy. */
  ytmSearch: (query: string, kind: YtmKind): Promise<YtmAnswer> => beforeYtmCall().then(() => invoke<YtmAnswer>('wall2_ytmusic_search', { query, kind })),
  /** The search's health; the first read of a Pacific day runs Rust's daily check. */
  // Rust runs a real search when it reads this health with no state file, so it waits for the new-install off-apply like a search does; until then it reads off.
  ytmHealth: (): Promise<YtmHealth> => beforeYtmCall('search').then(() => invoke<YtmHealth>('wall2_ytmusic_health'), () => NOT_YET_HEALTH),
  /** The off switch, kept natively: off makes Rust refuse every call. */
  ytmSetOn: (on: boolean): Promise<YtmHealth> => invoke<YtmHealth>('wall2_ytmusic_set_on', { on }),
  /** YouTube Music's public new releases and mood names, kept for hours by Rust. A failed read still answers, with its problem. */
  ytmDiscover: (): Promise<YtmDiscover> => beforeYtmCall('discover').then(() => invoke<YtmDiscover>('wall2_ytmusic_discover')),
  ytmDiscoverHealth: (): Promise<YtmHealth> => invoke<YtmHealth>('wall2_ytmusic_discover_health'),
  ytmDiscoverSetOn: (on: boolean): Promise<YtmHealth> => invoke<YtmHealth>('wall2_ytmusic_discover_set_on', { on }),
  /** Title, channel and length for 1 to 50 video ids from an own playlist. */
  videos: (ids: readonly string[]): Promise<YtDetail[]> =>
    ids.length >= 1 && ids.length <= 50 && ids.every((id) => VIDEO_ID.test(id)) ? invoke<YtDetail[]>('wall2_youtube_videos', { ids: [...ids] }) : refuse(),
  /** Names, counts and covers of 1 to 50 saved Music lists (a day's cache in Rust, at most 6 calls an hour). */
  listInfo: (ids: readonly string[]): Promise<YtListInfo[]> =>
    ids.length >= 1 && ids.length <= 50 && ids.every((id) => MUSIC_LIST_ID.test(id)) ? invoke<YtListInfo[]>('wall2_youtube_list_info', { ids: [...ids] }) : refuse(),
  /** The latest uploads of 1 to 50 channels, from YouTube's public feeds (no sign-in, no quota). A channel whose read failed and that was never read before is left out. */
  channelFeeds: (ids: readonly string[]): Promise<YtChannelFeed[]> =>
    ids.length >= 1 && ids.length <= 50 && ids.every((id) => CHANNEL_ID.test(id)) ? invoke<YtChannelFeed[]>('wall2_youtube_channel_feeds', { ids: [...ids] }) : refuse(),
  /** A channel's id, name and picture from its @handle (without the @). Signed in only: signed out Rust answers `sign in again`. */
  resolveChannel: (handle: string): Promise<YtChannelFound> =>
    HANDLE.test(handle) ? invoke<YtChannelFound>('wall2_youtube_channel_resolve', { handle }) : refuse(),
  /** A channel's name, picture and counts for its page. Signed in only; one read (a channel the search found is free), 12 page reads an hour. */
  channelInfo: (id: string): Promise<YtChannel> => (CHANNEL_ID.test(id) ? invoke<YtChannel>('wall2_youtube_channel_info', { id }) : refuse()),
  /** A channel's public playlists for its page. Signed in only; one read, kept an hour, under the same 12 an hour. */
  channelPlaylists: (id: string): Promise<YtChannelLists> => (CHANNEL_ID.test(id) ? invoke<YtChannelLists>('wall2_youtube_channel_playlists', { id }) : refuse()),
  /** The wall started this video: Rust adds it to the play record (ids and times only). */
  notePlay: (id: string): Promise<void> => (VIDEO_ID.test(id) ? invoke<void>('wall2_youtube_note_play', { id }) : refuse()),
  /** What the wall played in the last 30 days, newest first (at most 200). */
  played: () => invoke<YtPlayed[]>('wall2_youtube_played'),
  /** Forget the whole record. */
  forgetPlayed: () => invoke<void>('wall2_youtube_forget_played'),
  openLink: (kind: YoutubeLink) => invoke<void>('wall2_open_link', { kind }),
};
