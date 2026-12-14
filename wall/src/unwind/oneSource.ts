import { invoke } from '../bridge/tauri';
import { spotify, type SpotifyPlayback } from '../music/spotify';
import { useSpotifyStart } from './spotify/model';
import { readSpotifyStatus, spotifyReady, useSpotifyStatus } from './spotify/status';
import { backstopMatch } from './spotifySource';
import { useWatchStore } from './watch/store';

/** A read of Spotify's playback this young is trusted to pause at once, without asking again. */
export const KNOWN_PLAYBACK_MS = 15_000;
/** A lookup that has not answered in this long is given up on; the video never waits for it. */
export const LOOKUP_TIMEOUT_MS = 3_000;

/** A media session on this PC that plays, as `wall2_media_playing` lists it. */
export interface PlayingSession {
  title: string;
  artist: string;
}

/**
 * Spotify plays on this computer: Spotify reports it playing and Rust marked its device as this PC (`thisPc`), or (the backstop for
 * the Spotify app installed from Edge, which Spotify names "Web Player (Microsoft Edge)") it plays on a Computer-type device
 * while any of the Windows media sessions that play, which only ever see this PC, has the same title and artist (`sessions`).
 * Every playing session counts, not only the current one: a wall video that just started is the current session itself.
 * A speaker, a phone, another computer or any other player is left alone. Known gap: a laptop's Spotify playing the same song
 * while a local app on this PC plays it too would be paused.
 */
export function playsHere(p: SpotifyPlayback | null | undefined, sessions: readonly PlayingSession[] = []): boolean {
  if (p?.playing !== true) return false;
  if (p.device?.thisPc === true) return true;
  return p.device?.kind?.toLowerCase() === 'computer' && sessions.some((s) => backstopMatch(p.track, s.title, s.artist));
}

/** Every Windows media session that plays now, for the backstop; a failed or slow read is none. */
function readPlaying(): Promise<PlayingSession[]> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), LOOKUP_TIMEOUT_MS);
    invoke<PlayingSession[]>('wall2_media_playing').then(
      (list) => {
        clearTimeout(timer);
        resolve(Array.isArray(list) ? list : []);
      },
      () => {
        clearTimeout(timer);
        resolve([]);
      },
    );
  });
}

/** Whether this read of Spotify plays here, asking the media sessions only when the cheap test cannot tell. */
async function playsHereNow(p: SpotifyPlayback | null): Promise<boolean> {
  if (p?.playing !== true) return false;
  if (playsHere(p)) return true;
  if (p.device?.kind?.toLowerCase() !== 'computer' || !p.track) return false;
  return playsHere(p, await readPlaying());
}

let known: { at: number; playback: SpotifyPlayback | null } | null = null;

/** Remember the last read of Spotify's playback (the slider's poll and the lookup below both report here). */
export function noteSpotifyPlayback(playback: SpotifyPlayback | null): void {
  known = { at: Date.now(), playback };
}

/** Forget the last read (tests). */
export function resetKnownPlayback(): void {
  known = null;
  statusInFlight = null;
  statusFailedAt = -Infinity;
}

/** Bumped by every beforeVideo and beforeSpotify: a pause that waited on a lookup does nothing when a newer start came first. */
let generation = 0;

function lookup(): Promise<SpotifyPlayback | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), LOOKUP_TIMEOUT_MS);
    spotify.playback().then(
      (p) => {
        clearTimeout(timer);
        resolve(p);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * A wall video is about to start or resume: Spotify pauses when it plays on this computer, so the two never sound together.
 * When the last read (younger than `KNOWN_PLAYBACK_MS`) says it plays here, it is paused at once. Otherwise Spotify is asked,
 * for at most `LOOKUP_TIMEOUT_MS`, and paused if it plays here; a failed or timed-out lookup is tried once more. Fire and forget: the video never waits, and every failure is silent.
 */
export function beforeVideo(): void {
  const mine = ++generation;
  // A Spotify cold start still under way would open Spotify and play over the video: stop it.
  if (useSpotifyStart.getState().starting) void spotify.cancelStart().catch(() => undefined);
  if (pauseFromKnown()) return;
  // The status is polled only while Listen shows, so a wall that opened on Watch has none yet: ask once (shared, with a timeout,
  // and not again for a minute after a failure), then go on. The video never waits.
  if (useSpotifyStatus.getState().status === null) {
    void statusOnce().then(() => {
      if (generation === mine && spotifyReady(useSpotifyStatus.getState())) pauseIfHere(mine);
    });
    return;
  }
  if (!spotifyReady(useSpotifyStatus.getState())) return;
  pauseIfHere(mine);
}

/** A failed status read is not repeated for this long. */
export const STATUS_RETRY_MS = 60_000;
let statusInFlight: Promise<void> | null = null;
let statusFailedAt = -Infinity;

function statusOnce(): Promise<void> {
  if (statusInFlight) return statusInFlight;
  if (Date.now() - statusFailedAt < STATUS_RETRY_MS) return Promise.resolve();
  const read = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, LOOKUP_TIMEOUT_MS);
    void readSpotifyStatus().finally(() => {
      clearTimeout(timer);
      resolve();
    });
  }).then(() => {
    if (useSpotifyStatus.getState().status === null) statusFailedAt = Date.now();
    statusInFlight = null;
  });
  statusInFlight = read;
  return read;
}

/** A fresh read that says Spotify plays here pauses it at once, with no further asking. */
function pauseFromKnown(): boolean {
  if (!(known && Date.now() - known.at <= KNOWN_PLAYBACK_MS && playsHere(known.playback))) return false;
  const id = known.playback?.device?.id ?? undefined;
  known = { at: known.at, playback: null };
  void spotify.pause(id).catch(() => undefined);
  return true;
}

function pauseIfHere(mine: number): void {
  if (pauseFromKnown()) return;
  const attempt = (retry: boolean): void => {
    void lookup()
      .then(async (p) => {
        noteSpotifyPlayback(p);
        if (!(await playsHereNow(p))) return undefined;
        // A newer video start or Spotify play came while this lookup ran: its answer is stale and must not pause anything.
        if (generation !== mine) return undefined;
        known = { at: Date.now(), playback: null };
        return spotify.pause(p?.device?.id ?? undefined);
      })
      .catch(() => (retry && generation === mine ? attempt(false) : undefined));
  };
  attempt(true);
}

/**
 * Spotify is about to play here: a wall video that plays pauses. Returns an undo for when the Spotify command fails: it resumes
 * that video, only when this call paused it and nothing has changed the video since.
 */
export function beforeSpotify(): () => void {
  generation++;
  const st = useWatchStore.getState();
  if (!(st.playing && !st.paused)) return () => undefined;
  const video = st.playing;
  st.setPaused(true);
  return () => {
    const now = useWatchStore.getState();
    if (now.playing === video && now.paused) now.setPaused(false);
  };
}
