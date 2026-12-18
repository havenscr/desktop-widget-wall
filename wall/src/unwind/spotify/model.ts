import { create } from 'zustand';
import { spotify, type SpotifyDevice, type SpotifyItem } from '../../music/spotify';
import { PUBLIC_PAGE_KEY } from '../../settings/extrasKeys';
import { EXTRAS_WHERE, useSoundOnly } from '../../settings/extras';

export { PUBLIC_PAGE_KEY };

/** Which player Unwind's card follows: Spotify (browse and play) or YouTube Music (through Windows). */
export type ListenSource = 'spotify' | 'youtube';
export const LISTEN_SOURCE_KEY = 'wall2-unwind-source';

/** The stored choice itself, whether or not YouTube is offered now. */
export function readStoredSource(): ListenSource {
  try {
    return window.localStorage.getItem(LISTEN_SOURCE_KEY) === 'youtube' ? 'youtube' : 'spotify';
  } catch {
    return 'spotify';
  }
}

function readSource(): ListenSource {
  try {
    // YouTube as a source is offered only while "YouTube as sound only" is on (Tools, Unofficial extras); the stored choice is kept for when it is.
    return window.localStorage.getItem(LISTEN_SOURCE_KEY) === 'youtube' && useSoundOnly.getState().on ? 'youtube' : 'spotify';
  } catch {
    return 'spotify';
  }
}

interface SourceState {
  source: ListenSource;
  searchDraft: string | null;
  searchTransfer: { source: ListenSource; text: string } | null;
  setSearchDraft: (text: string) => void;
  takeSearchTransfer: () => string | null;
  setSource: (s: ListenSource) => void;
}

/** The switch on top of the card, kept per display in local storage (blocked storage keeps Spotify). */
export const useListenSource = create<SourceState>((set, get) => ({
  source: readSource(),
  // Search words last for this app session only, never in local storage.
  searchDraft: null,
  searchTransfer: null,
  setSearchDraft: (searchDraft) => set({ searchDraft }),
  takeSearchTransfer: () => {
    const { source, searchTransfer } = get();
    if (!searchTransfer || searchTransfer.source !== source) return null;
    set({ searchTransfer: null });
    return searchTransfer.text;
  },
  setSource: (source) => {
    if (source === 'youtube' && !useSoundOnly.getState().on) return;
    try {
      window.localStorage.setItem(LISTEN_SOURCE_KEY, source);
    } catch {
      /* storage can be blocked; the choice then lasts until the wall restarts */
    }
    const current = get();
    if (source !== current.source) {
      set({ source, searchTransfer: current.searchDraft === null ? null : { source, text: current.searchDraft } });
    }
  },
}));

/** Tests only: read the stored choice again. */
/** Turning "YouTube as sound only" off moves Listen to Spotify at once (the stored choice stays for when it is turned on). */
useSoundOnly.subscribe((s) => {
  if (!s.on && useListenSource.getState().source === 'youtube') useListenSource.setState({ source: 'spotify', searchTransfer: null });
});

/** The one line Listen shows when YouTube is not offered because "YouTube as sound only" is off. */
export const SOUND_ONLY_OFF_LINE = `YouTube as a source is off. Turn it on in ${EXTRAS_WHERE}.`;

export function resetListenSource(): void {
  useListenSource.setState({ source: readSource(), searchDraft: null, searchTransfer: null });
}

/** What went wrong with a Spotify call, from the bridge's error text. */
export type SpotifyProblem = 'notsetup' | 'needsSignIn' | 'busy' | 'starting' | 'notinstalled' | 'cancelled' | 'choose' | 'restricted' | 'devicegone' | 'nodevice' | 'notYours' | 'gone' | 'connection' | 'refused' | 'refusedScope' | 'refusedNotAllowedUser' | 'refusedPremium' | 'refusedMarket' | 'refusedBadRequest' | 'down' | `server:${number}` | `status:${number}` | 'failed';

/** Retry only calls whose answer can change without a separate account or availability change. */
export function spotifyRetryable(problem: SpotifyProblem): boolean {
  return !['refusedScope', 'refusedNotAllowedUser', 'refusedPremium', 'refusedMarket', 'notYours', 'notinstalled', 'cancelled'].includes(problem);
}

export function spotifyProblem(e: unknown): SpotifyProblem {
  const text = (e instanceof Error ? e.message : typeof e === 'string' ? e : '').toLowerCase();
  if (text.includes('not set up')) return 'notsetup';
  if (text.includes('not installed')) return 'notinstalled';
  if (text.includes('cancelled')) return 'cancelled';
  if (text.includes('sign in')) return 'needsSignIn';
  if (text.includes('busy')) return 'busy';
  if (text.includes('starting')) return 'starting';
  if (text.includes('choose')) return 'choose';
  if (text.includes('device gone')) return 'devicegone';
  if (text.includes('restricted')) return 'restricted';
  if (text.includes('no device')) return 'nodevice';
  if (text.includes('not yours')) return 'notYours';
  if (text.includes('no longer offered')) return 'gone';
  if (text.includes('no connection')) return 'connection';
  if (text.includes('refused-scope')) return 'refusedScope';
  if (text.includes('refused-not-allowed-user')) return 'refusedNotAllowedUser';
  if (text.includes('refused-premium')) return 'refusedPremium';
  if (text.includes('refused-market')) return 'refusedMarket';
  if (text.includes('refused-bad-request')) return 'refusedBadRequest';
  if (text.includes('refused')) return 'refused';
  if (text.includes('down')) return 'down';
  const server = text.match(/server-(\d{3})/);
  if (server) return `server:${Number(server[1])}`;
  const status = text.match(/status-(\d{3})/);
  if (status) return `status:${Number(status[1])}`;
  return 'failed';
}

/** Spotify shows a playlist's songs only to the person who made or co-edits it: what to do instead (Retry never helps here). */
export const NOT_YOURS_LINE = 'Spotify shows the songs only for playlists you made. To see these, copy it into a playlist of your own in Spotify. Play and Shuffle still work.';
/** May the wall read a saved playlist's public web page? On by default (the owner's choice); only a stored 'off' turns it off. The switch in Tools, Unofficial extras changes it. */

function readPublicPage(): boolean {
  try {
    return window.localStorage.getItem(PUBLIC_PAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export const usePublicPage = create<{ on: boolean; setOn: (on: boolean) => void }>((set) => ({
  on: readPublicPage(),
  setOn: (on) => {
    try {
      window.localStorage.setItem(PUBLIC_PAGE_KEY, on ? 'on' : 'off');
    } catch {
      // Storage is blocked: the choice holds for this run only.
    }
    set({ on });
  },
}));

/** Tests only: read the stored choice again. */
export function resetPublicPage(): void {
  usePublicPage.setState({ on: readPublicPage() });
}

/** Why the public page gave no list, from the bridge's fixed words. */
export type PageProblem = 'notPublic' | 'changed' | 'tooBig' | 'busy' | 'connection' | 'failed';

export function pageProblem(e: unknown): PageProblem {
  const text = (e instanceof Error ? e.message : typeof e === 'string' ? e : '').toLowerCase();
  if (text.includes('not public')) return 'notPublic';
  if (text.includes('page changed')) return 'changed';
  if (text.includes('page too big')) return 'tooBig';
  if (text.includes('busy')) return 'busy';
  if (text.includes('no connection')) return 'connection';
  return 'failed';
}

/** The quiet note beside a playlist read from the public page (short, so the facts line keeps its room). */
export const PAGE_NOTE = 'public page';
/** What the note's hover card adds when the page held fewer songs than the playlist: "Only the first N of M songs are listed." */
export function pageNoteMore(listed: number, total: number | null): string {
  return total !== null && total > 0 && listed < total ? ` Only the first ${listed} of ${total} songs are listed.` : '';
}
export const PAGE_NOTE_TIP = "Read from Spotify's public playlist page, not through the sign-in. Spotify's app rules hide the songs of playlists you did not make. Reading the page is against Spotify's developer terms and may stop working. Turn it off in Tools, Unofficial extras.";
export const PAGE_READING = "Reading Spotify's public page.";
export const WHILE_PLAYS = 'Press Play or Shuffle: while it plays, this page shows the song playing, what comes next and what you have heard.';
/** The line when the public page is turned off (no page is read). */
export const PAGE_OFF_LINE = 'Spotify lists the songs only for playlists you made.';

/** The switch in Tools, Unofficial extras: its button words and helper text (the choice is stored with `PUBLIC_PAGE_KEY`). */
export const PAGE_SWITCH_TIP = "Lists the songs of playlists you saved but did not make, from their public web page. Off: those playlists show their songs only while they play. Reading the page is against Spotify's developer terms and may stop working.";
/** The off line points at the switch, since the playlist page no longer holds it. */
export const PAGE_OFF_HINT = 'Turn on public page reads in Tools, Unofficial extras, to list them.';

/** The line for no list: the switch is off (`null`) or the page failed. */
export function pageLine(p: PageProblem | 'empty' | null): string {
  switch (p) {
    case null:
      return PAGE_OFF_LINE;
    case 'empty':
      return 'Spotify\'s public page listed no songs for this playlist.';
    case 'notPublic':
      return "Spotify's public page does not list this playlist. It may be private.";
    case 'changed':
      return "Spotify's public page has changed, so the wall cannot read it.";
    case 'tooBig':
      return "Spotify's public page for this playlist is too large to read.";
    case 'busy':
      return "The wall reads Spotify's public page at most 20 times an hour. Try again later.";
    default:
      return "Spotify's public page did not answer.";
  }
}

export const WHILE_HEADINGS = { now: 'Playing now', paused: 'Paused', next: 'Up next in Spotify', heard: 'Heard from this playlist' } as const;
/** The off line says in plain words, without a hover, what reading the page is. */
export const PAGE_TERMS = "Reading the page is against Spotify's developer terms and may stop working.";
/** After a failed page read the failure is kept for a minute: Retry comes back after it. */
export const PAGE_TRY_LATER = 'Try again in a minute.';
export const PAGE_RETRY_MS = 60_000;
export const QUEUE_FAILED = 'Could not read the queue just now.';
/** The most Up next rows the page shows, so Heard stays in sight; the rest is one line away. */
export const WHILE_NEXT_ROWS = 8;
export const moreInQueue = (n: number) => `${n} more in Up next`;
export const NOTHING_QUEUED = 'Nothing queued.';
export const NOTHING_HEARD = 'Nothing heard yet. Spotify adds a song here after about half a minute of play.';

/** The dim second line of the tall view, where there is room; "Up next" in it is a button. */
export const NOT_YOURS_UP_NEXT = ['While it plays, ', 'Up next', ' shows what is coming.'] as const;

/** The one line the card shows for a problem with a list read. */
export function problemLine(p: SpotifyProblem): string {
  switch (p) {
    case 'notsetup':
      return 'Spotify is not set up on this wall.';
    case 'needsSignIn':
      return 'Sign in to Spotify in Tools to browse here.';
    case 'busy':
      return 'Spotify is busy, try in a minute.';
    case 'starting':
      return 'Spotify is still starting.';
    case 'notinstalled':
      return NOT_INSTALLED_LINE;
    case 'cancelled':
      return '';
    case 'choose':
      return 'More than one computer is signed in to Spotify. Pick this PC in Spotify once, then press Play.';
    case 'restricted':
      return 'Spotify on this PC does not allow remote control right now. Press Play in Spotify.';
    case 'devicegone':
      return GONE_LINE;
    case 'nodevice':
      return 'Open Spotify on this PC first.';
    case 'notYours':
      return NOT_YOURS_LINE;
    case 'gone':
      return 'Spotify no longer offers this to the wall.';
    case 'connection':
      return 'No connection to Spotify.';
    case 'refused':
    case 'refusedBadRequest':
      return 'Spotify refused this list.';
    case 'refusedScope':
      return "Spotify says the wall's sign-in lacks a permission for this. Sign out of Spotify in Tools and sign in again.";
    case 'refusedNotAllowedUser':
      return "Spotify says this account is not on the app's user list. Add it in Spotify's developer dashboard under User management.";
    case 'refusedPremium':
      return 'Spotify says this needs a Premium account.';
    case 'refusedMarket':
      return 'Spotify says this is not available in your country.';
    case 'down':
      return 'Spotify is not answering right now.';
    default:
      if (p.startsWith('server:')) return `Spotify has a problem right now (${p.slice(7)}).`;
      if (p.startsWith('status:')) return `Spotify answered with status ${p.slice(7)}.`;
      return 'Could not read Spotify.';
  }
}

/** The start found no Spotify entry on this PC (no Retry: opening Spotify first is the fix). */
export const NOT_INSTALLED_LINE = 'Spotify was not found on this PC. Open Spotify, then press Play.';
/** A chosen player that went to sleep: Play does nothing and says so. */
export const GONE_LINE = 'That player is not awake. Choose where to play.';
/** A chosen player that does not allow control from here. */
export const LOCKED_LINE = 'That player does not allow control from here. Choose where to play.';

/** The one line after a play that did not start. `named`: the play named a player the owner chose. */
export function playProblemLine(p: SpotifyProblem, named = false): string {
  if (p === 'devicegone') return GONE_LINE;
  if (p === 'restricted' && named) return LOCKED_LINE;
  if (p === 'nodevice') return 'Spotify opened but did not show up as a player. Press Play in Spotify once, then try again.';
  if (p === 'starting') return 'Spotify is still starting.';
  if (p === 'choose') return 'More than one computer is signed in to Spotify. Pick this PC in Spotify once, then press Play.';
  if (p === 'restricted') return 'Spotify on this PC does not allow remote control right now. Press Play in Spotify.';
  if (p === 'busy') return 'Spotify is busy, try in a minute.';
  if (p === 'needsSignIn') return 'Sign in to Spotify in Tools first.';
  return problemLine(p);
}

/** "Playlist, the owner · 58 songs", "Aurora Set · 12 songs", or the subtitle alone. */
export function itemLine(item: SpotifyItem): string {
  const parts: string[] = [];
  if (item.subtitle) parts.push(item.subtitle);
  else if (item.kind === 'album') parts.push('Album');
  else if (item.kind === 'playlist') parts.push('Playlist');
  if (item.count !== null && item.kind !== 'track') parts.push(songs(item.count));
  return parts.join(' · ');
}

export function songs(n: number): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;
}

/** "3:05" for a track length; "1:02:10" past an hour. */
export function trackLength(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Search waits this long after the last key (or runs on Enter), with at least two characters. */
export const SEARCH_WAIT_MS = 400;
export const SEARCH_MIN = 2;

export type UpNextPlan = { kind: 'skip'; skips: number } | { kind: 'none'; line: string };

/** The quiet line when Up next cannot reach a track without replacing the queue. */
export const UP_NEXT_NONE_LINE = 'Open its list to play it';

/**
 * How Up next reaches a queued track without ever replacing the queue: by skipping forward
 * through Windows (the n-th row is n skips, never more than the queue holds), and only when
 * Spotify is the player Windows reports as current (a skip could reach another player).
 * Otherwise nothing is sent and one quiet line says why. It never starts a list: the wall
 * cannot know which list is playing, so a play with a list could replace the queue with the wrong one.
 */
export function upNextPlan(index: number, queued: number, spotifyIsCurrent: boolean): UpNextPlan {
  if (spotifyIsCurrent && queued > 0) return { kind: 'skip', skips: Math.min(index + 1, queued) };
  return { kind: 'none', line: UP_NEXT_NONE_LINE };
}

/** The song Spotify is playing, by id, from the last playback or queue read (null when unknown). */
export const useSpotifyNow = create<{ id: string | null }>(() => ({ id: null }));

/**
 * Whether a row is the song playing now: by track id when a Spotify read gave one, else by the
 * title and the artist Windows reports (never the title alone, so two songs of one name are not
 * both marked).
 */
export function isNowPlaying(t: { id: string | null; name: string; artists?: string | null }, nowId: string | null, title: string, artist: string): boolean {
  if (nowId) return !!t.id && t.id === nowId;
  if (!title || !artist || !t.artists) return false;
  return t.name === title && t.artists.toLowerCase().includes(artist.toLowerCase());
}

/**
 * The kind and owner or artist said once: "Playlist by Robin Vale", "Playlist", "Album by
 * Aurora Set", "Song by Mira Vale". The bridge's playlist subtitle is "Playlist" or
 * "Playlist, <owner>", so the kind word is never repeated.
 */
export function kindLine(item: SpotifyItem): string {
  const word = item.kind === 'track' ? 'Song' : item.kind === 'album' ? 'Album' : 'Playlist';
  const sub = (item.subtitle ?? '').trim();
  if (!sub) return word;
  if (item.kind === 'playlist') {
    if (/^playlist$/i.test(sub)) return word;
    const owner = sub.replace(/^playlist,\s*/i, '');
    return `${word} by ${owner}`;
  }
  return `${word} by ${sub}`;
}

/** The second line under a tile: the song count when known, else the owner or artist. */
export function tileLine(item: SpotifyItem): string {
  if (item.count !== null && item.kind !== 'track') return songs(item.count);
  return kindLine(item);
}

/** The tall view opens by itself after the pointer has rested on the card this long. */
export const TALL_OPEN_MS = 750;

/** The tall view closes by itself this long after the pointer has left the card. */
export const TALL_CLOSE_MS = 500;

/** A player the owner picked in "Play on": the next Play goes there. An empty id is "this PC" (Spotify is started there). */
export interface SpotifyTarget {
  id: string;
  name: string;
  kind: string;
}

interface TargetState {
  /** The owner's own pick, kept until the wall restarts. */
  target: SpotifyTarget | null;
  /** The device Spotify last said is active and allows control (what the music follows when nothing was picked). */
  activeId: string | null;
  setTarget: (t: SpotifyTarget | null) => void;
  setActiveId: (id: string | null) => void;
}

export const useSpotifyTarget = create<TargetState>((set) => ({
  target: null,
  activeId: null,
  setTarget: (target) => set({ target }),
  setActiveId: (activeId) => set({ activeId }),
}));

/** The device id a Play sends: the owner's pick, else the active device; none means "this PC" as before. */
export function playDeviceId(): string | undefined {
  const { target, activeId } = useSpotifyTarget.getState();
  if (target) return target.id || undefined;
  return activeId ?? undefined;
}

/** Tests only. */
export function resetSpotifyTarget(): void {
  useSpotifyTarget.setState({ target: null, activeId: null });
}

/** True while the wall waits for Spotify to start on this PC; `rev` changes when a play ends, so the device list is read again. */
export const useSpotifyStart = create<{ starting: boolean; rev: number; name: string; startedAt: number | null }>(() => ({ starting: false, rev: 0, name: '', startedAt: null }));

/**
 * How long the start line counts and fills, in seconds. It is the wait of the Rust start (`START_WAIT` in
 * src-tauri/src/wall2_spotify.rs); the two change together:
 *   Rust START_WAIT   30 s   the wait for a computer to show in Spotify's player list, launch time included
 *   here START_WAIT_S 30 s   the filling line and the seconds count
 */
export const START_WAIT_S = 30;

/** The note the card shows while the wall starts Spotify (the card draws it as its status line). */
export const STARTING_NOTE = 'Starting Spotify';

/** "Computer", "Phone", "Speaker", or Spotify's own word for another kind. */
export function deviceKindWord(kind: string): string {
  const k = kind.toLowerCase();
  if (k === 'computer') return 'Computer';
  if (k === 'smartphone' || k === 'phone') return 'Phone';
  if (k === 'speaker') return 'Speaker';
  if (k === 'tv') return 'TV';
  if (!k || k === 'unknown') return 'Player';
  return kind;
}

/** A position (0 to 1) along the time bar as a track position, never past the end. */
export function seekPosition(fraction: number, durationMs: number): number {
  if (!Number.isFinite(fraction) || !Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return Math.round(Math.min(1, Math.max(0, fraction)) * durationMs);
}

/** The players Spotify last listed (null before the first read) and whether the last read failed, so the list may be stale. */
export const useSpotifyDevices = create<{ devices: SpotifyDevice[] | null; stale: boolean; problem: string | null }>(() => ({ devices: null, stale: false, problem: null }));

/**
 * Read the players now. A good answer replaces the list, records which player is active and allows control, and forgets
 * a pick that is no longer awake (a "This PC" pick once a computer is listed). A failed read keeps the old list but marks it stale.
 */
export async function readDevices(): Promise<SpotifyDevice[] | null> {
  try {
    const got = await spotify.devices();
    const list = Array.isArray(got) ? got : [];
    useSpotifyDevices.setState({ devices: list, stale: false, problem: null });
    const active = list.find((d) => d.active && !d.restricted);
    const state = useSpotifyTarget.getState();
    state.setActiveId(active ? active.id : null);
    const t = state.target;
    if (t && ((t.id && !list.some((d) => d.id === t.id)) || (!t.id && list.some((d) => d.kind.toLowerCase() === 'computer')))) state.setTarget(null);
    return list;
  } catch (e) {
    useSpotifyDevices.setState({ stale: true, problem: problemLine(spotifyProblem(e)) });
    return null;
  }
}

/**
 * Before a Play that names a player (the owner's pick, or the active one): read the list again. A picked player that is gone
 * (a computer included; only the pick "This PC", which has no id, is started by Play as before) or does not allow control stops the Play with a fixed word,
 * clears the pick and plays nothing, so music never lands on another player while the chip names this one. A failed read lets
 * the play go on: Rust checks the same thing against Spotify's own list.
 */
export async function confirmPlayer(): Promise<{ deviceId?: string }> {
  const before = useSpotifyTarget.getState().target;
  if (!before && !useSpotifyTarget.getState().activeId) return {};
  const list = await readDevices();
  if (before && before.id && list) {
    const found = list.find((d) => d.id === before.id);
    if (!found) {
      // Any listed player that is gone is refused, a computer too (with a phone active, Play would land on the phone). The pick
      // "This PC" (no id) is not in this branch: Play starts Spotify there, built on purpose.
      useSpotifyTarget.getState().setTarget(null);
      throw new Error('device gone');
    } else if (found.restricted) {
      useSpotifyTarget.getState().setTarget(null);
      throw new Error('restricted');
    }
  }
  const id = playDeviceId();
  return id ? { deviceId: id } : {};
}

/** The line for a play that failed; a gone player also clears the pick and reads the list again so the chip tells the truth. */
export function playFailureLine(e: unknown, named: boolean): string | null {
  const p = spotifyProblem(e);
  if (p === 'devicegone' || (p === 'restricted' && named)) {
    useSpotifyTarget.getState().setTarget(null);
    useSpotifyStart.setState((s) => ({ rev: s.rev + 1 }));
  }
  // A start the owner cancelled ends quietly: no line, so no note (never an empty string).
  return playProblemLine(p, named) || null;
}
