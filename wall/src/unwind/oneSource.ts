import { spotify, type SpotifyPlayback } from '../music/spotify';
import { spotifyReady, useSpotifyStatus } from './spotify/status';
import { useWatchStore } from './watch/store';

/** A read of Spotify's playback this young is trusted to pause at once, without asking again. */
export const KNOWN_PLAYBACK_MS = 15_000;
/** A lookup that has not answered in this long is given up on; the video never waits for it. */
export const LOOKUP_TIMEOUT_MS = 3_000;

/** Spotify plays on this computer: Spotify reports it playing and Rust marked its device as this PC (`thisPc`). A speaker, a phone, another computer or any other player is left alone. */
export function playsHere(p: SpotifyPlayback | null | undefined): boolean {
  return p?.playing === true && p.device?.thisPc === true;
}

let known: { at: number; playback: SpotifyPlayback | null } | null = null;

/** Remember the last read of Spotify's playback (the slider's poll and the lookup below both report here). */
export function noteSpotifyPlayback(playback: SpotifyPlayback | null): void {
  known = { at: Date.now(), playback };
}

/** Forget the last read (tests). */
export function resetKnownPlayback(): void {
  known = null;
}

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
 * for at most `LOOKUP_TIMEOUT_MS`, and paused if it plays here. Fire and forget: the video never waits, and every failure is silent.
 */
export function beforeVideo(): void {
  if (!spotifyReady(useSpotifyStatus.getState())) return;
  if (known && Date.now() - known.at <= KNOWN_PLAYBACK_MS && playsHere(known.playback)) {
    known = { at: known.at, playback: null };
    void spotify.pause().catch(() => undefined);
    return;
  }
  void lookup()
    .then((p) => {
      noteSpotifyPlayback(p);
      if (!playsHere(p)) return undefined;
      known = { at: Date.now(), playback: null };
      return spotify.pause();
    })
    .catch(() => undefined);
}

/** Spotify is about to play here: a wall video that is playing pauses. */
export function beforeSpotify(): void {
  const st = useWatchStore.getState();
  if (st.playing && !st.paused) st.setPaused(true);
}
