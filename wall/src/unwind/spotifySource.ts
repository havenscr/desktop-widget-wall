import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { playerName } from '../music/players';
import { spotify } from '../music/spotify';
import { spotifyReady, useSpotifyStatus } from './spotify/status';

/** The song Spotify itself confirmed for one source, kept only for the at-rest line after the session ends. */
interface Seen {
  source: string;
  title: string;
  artist: string;
}

export const useSpotifySeen = create<{ seen: Seen | null }>(() => ({ seen: null }));

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** One session's identity: its source id, title and artist. A later session from another app never shares it. */
const keyOf = (source: string | null | undefined, title: string | null | undefined, artist: string | null | undefined) =>
  [norm(source), norm(title), norm(artist)].join('\u0000');

/**
 * True when the saved confirmation is for this very source and song. The at-rest line has only the saved record, so it
 * needs the artist on both sides; a record without one is never labelled.
 */
export function isSpotifySong(seen: Seen | null, source: string | null | undefined, title: string | null | undefined, artist: string | null | undefined): boolean {
  if (!seen || !norm(source) || !norm(title) || !norm(artist) || !norm(seen.artist)) return false;
  return norm(seen.source) === norm(source) && norm(seen.title) === norm(title) && norm(seen.artist) === norm(artist);
}

/**
 * True when Spotify's track is the song a session shows: the same title and, when both sides name an artist, the same artist.
 * `needArtist` also refuses a match where either side has no artist (the one-source pause uses it, since a wrong pause is worse than a missed one).
 */
export function sameSong(track: { name: string; artists: string } | null | undefined, title: string | null | undefined, artist: string | null | undefined, needArtist = false): boolean {
  if (!track || !norm(title) || norm(track.name) !== norm(title)) return false;
  if (needArtist && (!norm(artist) || !norm(track.artists))) return false;
  return !(norm(artist) && norm(track.artists) && norm(track.artists) !== norm(artist));
}

/** Rust cuts Spotify's track name and artists to this many characters (`clean` in wall2_spotify.rs: trim, then take 80 chars). */
const SPOTIFY_TEXT_CHARS = 80;
const cut80 = (s: string | null | undefined) => Array.from((s ?? '').trim()).slice(0, SPOTIFY_TEXT_CHARS).join('');
/** The first artist of a list joined with `,` `;` `&` or "feat."/"ft."/"featuring", normalised; '' when none. */
const firstArtist = (s: string | null | undefined) => norm((s ?? '').split(/[,;&]|\s(?:feat\.?|ft\.|featuring)\s/i)[0]);

/**
 * The one-source backstop's match of Spotify's track against a media session: Spotify's text is cut to 80 characters, so the
 * session's is cut the same way before the title is compared, and the artists match when their first artists do (Spotify joins
 * them with ", ", a session may use "&", ";" or give only the first). Both sides need a first artist. `sameSong` is unchanged.
 */
export function backstopMatch(track: { name: string; artists: string } | null | undefined, title: string | null | undefined, artist: string | null | undefined): boolean {
  if (!track || !norm(title) || norm(track.name) !== norm(cut80(title))) return false;
  const a = firstArtist(track.artists);
  return a !== '' && a === firstArtist(cut80(artist));
}

/**
 * Spotify played in a browser's installed web app reports the browser's raw app id, which says nothing. When the session
 * is such an unnamed one and Spotify is set up and signed in, ask Spotify which song it plays; only a playing answer
 * with this session's title (and artist, when both sides have one) makes the source Spotify. The answer belongs to the
 * session it was asked for: any new session, failed, empty, paused or different answer leaves it false. `pending` is true
 * while that question for this session is asked and not yet answered.
 */
export function useConfirmSpotify(source: string | null | undefined, title: string | null | undefined, artist: string | null | undefined, unnamed: boolean): { confirmed: boolean; pending: boolean } {
  const ready = useSpotifyStatus(spotifyReady);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  /** The session whose question was last answered (any answer, or a failure). */
  const [answered, setAnswered] = useState<string | null>(null);
  const key = keyOf(source, title, artist);
  useEffect(() => {
    setConfirmed(null);
    // Every new run asks afresh (after a pause, or back from another session), so an older answer never stands for it.
    setAnswered(null);
    // A live session of another source or song makes the kept record stale; with no session the record is all the at-rest line has.
    const kept = useSpotifySeen.getState().seen;
    if (kept && title && (norm(kept.source) !== norm(playerName(source)) || norm(kept.title) !== norm(title))) useSpotifySeen.setState({ seen: null });
    if (!unnamed || !title || !ready) return;
    let live = true;
    const unconfirmed = () => {
      if (!live) return;
      setConfirmed(null);
      setAnswered(key);
    };
    spotify.playback().then((p) => {
      if (!live) return;
      setAnswered(key);
      const t = p?.track;
      if (!p || p.playing !== true || !t || !sameSong(t, title, artist)) {
        unconfirmed();
        // A different song, or none, on that source: the kept record is stale.
        const kept = useSpotifySeen.getState().seen;
        if (kept && norm(kept.source) === norm(playerName(source)) && p?.playing === true && t && norm(t.name) !== norm(kept.title)) useSpotifySeen.setState({ seen: null });
        return;
      }
      setConfirmed(key);
      if (norm(t.artists) && playerName(source)) useSpotifySeen.setState({ seen: { source: playerName(source) ?? '', title: t.name, artist: t.artists } });
    }, unconfirmed);
    return () => {
      live = false;
    };
  }, [key, unnamed, ready, source, title, artist]);
  return { confirmed: confirmed === key, pending: unnamed && !!title && ready && answered !== key };
}
