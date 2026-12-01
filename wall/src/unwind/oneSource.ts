import { spotify, type SpotifyPlayback } from '../music/spotify';
import { spotifyReady, useSpotifyStatus } from './spotify/status';
import { useWatchStore } from './watch/store';

/** Spotify plays on this computer: Spotify reports it playing and its active device is a computer. A speaker, a phone or any other player is left alone. */
export function playsHere(p: SpotifyPlayback | null | undefined): boolean {
  return p?.playing === true && p.device?.kind.toLowerCase() === 'computer';
}

/**
 * A wall video is about to start: Spotify pauses when it plays on this computer, so the two never sound together.
 * Fire and forget: the video never waits for the answer, and every failure is silent.
 */
export function beforeVideo(): void {
  if (!spotifyReady(useSpotifyStatus.getState())) return;
  void spotify
    .playback()
    .then((p) => (playsHere(p) ? spotify.pause() : undefined))
    .catch(() => undefined);
}

/** Spotify is about to play here: a wall video that is playing pauses. */
export function beforeSpotify(): void {
  const st = useWatchStore.getState();
  if (st.playing && !st.paused) st.setPaused(true);
}
