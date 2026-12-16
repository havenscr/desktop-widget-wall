import { create } from 'zustand';
import { useSignalStore } from '../../signals/store';
import { refKey, validId, type WatchRef } from './links';
import { useOwnLists } from './ownLists';
import { isOwnActive, jump, playOwn, setFollow, useOwnPlay } from './ownPlay';
import { NO_REPORT, useWatchStore, type WatchState } from './store';

/**
 * A song pressed on the songs page (`SongsPage.tsx`): its playlist plays from that song and carries on from there.
 *
 * A row's place is not the player's index: the page joins repeated songs, the player leaves some out, and shuffle mixes
 * its order. So a song is held here by its video id (`want`) until the player has named the playlist's ids, and the frame
 * (`PlayerFrame.tsx`) finds the index there (`indexOfSong`) and jumps once. With the playlist already in the frame that is
 * at once, with no reload. A playlist that is still starting is silent until the jump, for `JUMP_HOLD_MS` at most.
 *
 * One song is wanted at a time: the last press wins. A stop, another play (the same playlist pressed again too) and a page
 * reload drop it (nothing is stored). An id the player does not name is never guessed at: `missing` says so on its row.
 */
export interface WantedSong {
  /** The playlist (`playlist:id`) the song is wanted in. */
  key: string;
  /** The video's id; null is any of them (Shuffle starts on one picked at random). */
  video: string | null;
  /** The row's place in the page, which picks among repeats of the same video. */
  place: number;
  /** Turn the player's own shuffle on once the song is on. */
  shuffle: boolean;
}

interface SongJump {
  want: WantedSong | null;
  missing: { key: string; video: string; place: number } | null;
}

/** The longest a starting playlist is kept silent for its jump, counted from the player's first report. */
export const JUMP_HOLD_MS = 4000;
/** How long a row says that the player does not list its song. */
export const MISSING_MS = 5000;

export const useSongJump = create<SongJump>(() => ({ want: null, missing: null }));

let missingTimer: ReturnType<typeof setTimeout> | undefined;
/** True while this file starts a play itself: that play is not the one that drops the song. */
let starting = false;

function setWant(want: WantedSong | null): void {
  if (useSongJump.getState().want !== want) useSongJump.setState({ want });
}

function clearMissing(): void {
  clearTimeout(missingTimer);
  if (useSongJump.getState().missing) useSongJump.setState({ missing: null });
}

/** The song wanted in this playlist, if any. */
export function wantedSong(key: string): WantedSong | null {
  const { want } = useSongJump.getState();
  return want?.key === key ? want : null;
}

/** The jump was made, or given up: only the song it was for is cleared, never a newer one. */
export function songDone(want: WantedSong): void {
  if (useSongJump.getState().want === want) setWant(null);
}

/** The player's ids do not hold the song: its row says so for a while, and what plays is left alone. */
export function songMissing(want: WantedSong): void {
  songDone(want);
  clearMissing();
  if (want.video === null) return;
  useSongJump.setState({ missing: { key: want.key, video: want.video, place: want.place } });
  missingTimer = setTimeout(clearMissing, MISSING_MS);
}

/** Where the player has a video: its index among the ids it named, the one nearest the row's place when it is there twice; -1 when it is not. */
export function indexOfSong(ids: readonly (string | null)[], video: string, place: number): number {
  let best = -1;
  ids.forEach((id, i) => {
    if (id === video && (best < 0 || Math.abs(i - place) < Math.abs(best - place))) best = i;
  });
  return best;
}

/** Whether this YouTube playlist is what Watch has in the frame. */
export function listInFrame(w: Pick<WatchState, 'playing' | 'source'>, key: string): boolean {
  return w.source === 'watch' && !!w.playing && refKey(w.playing) === key;
}

/** Starting is refused during a call; what is already on may still be moved, as its row allows. */
function refused(key: string): boolean {
  return useSignalStore.getState().call !== null && !listInFrame(useWatchStore.getState(), key);
}

/** Start the playlist from its top, as its row does (a saved one as itself, any other as a pin is played), with `want` held for it. */
function start(id: string, name: string, want: WantedSong | null): boolean {
  const ref: WatchRef = { kind: 'playlist', id };
  const st = useWatchStore.getState();
  clearMissing();
  starting = true;
  try {
    setWant(want);
    if (st.saved.some((i) => refKey(i) === refKey(ref))) {
      st.play(ref, null, true);
      return true;
    }
    const ok = st.playPinned(ref, name, null, true);
    if (!ok) setWant(null);
    return ok;
  } finally {
    starting = false;
  }
}

/** Play or Shuffle of a YouTube playlist's page: from the top, or on a song picked at random with Watch's shuffle on. */
export function playList(id: string, name: string, shuffle = false): boolean {
  const key = `playlist:${id}`;
  if (!validId('playlist', id) || refused(key)) return false;
  return start(id, name, shuffle ? { key, video: null, place: 0, shuffle: true } : null);
}

/** A pressed song of a YouTube playlist: a jump when the playlist is in the frame, else the playlist starts and jumps to it. */
export function playSong(id: string, name: string, video: string, place: number): boolean {
  const key = `playlist:${id}`;
  if (!validId('playlist', id) || !validId('video', video) || refused(key)) return false;
  const want: WantedSong = { key, video, place, shuffle: wantedSong(key)?.shuffle ?? false };
  const st = useWatchStore.getState();
  if (!listInFrame(st, key)) return start(id, name, want);
  clearMissing();
  if (st.paused) st.setPaused(false);
  setWant(want);
  return true;
}

/** Start a playlist made on the wall with its songs page left open (a play from its row opens the card's follow view instead). */
function startOwn(listId: string, video?: string): boolean {
  if (useSignalStore.getState().call !== null && !isOwnActive()) return false;
  const ok = playOwn(listId, video);
  if (ok) setFollow(false);
  return ok;
}

/** Play or Shuffle of a playlist made on the wall. Its shuffle is the saved switch its own card shows. */
export function playOwnList(listId: string, shuffle = false): boolean {
  if (shuffle) useOwnLists.getState().setShuffle(listId, true);
  return startOwn(listId);
}

/** A pressed song of a playlist made on the wall. */
export function playOwnSong(listId: string, video: string): boolean {
  if (isOwnActive() && useOwnPlay.getState().listId === listId) {
    jump(video);
    return true;
  }
  return startOwn(listId, video);
}

/** Tests only. */
export function resetSongJump(): void {
  clearMissing();
  setWant(null);
}

// A stop or any other play lets the wanted song go. A play of the same playlist is known by its new item and empty report.
useWatchStore.subscribe((s, p) => {
  const { want } = useSongJump.getState();
  if (!want || starting) return;
  const again = s.playing !== p.playing && s.report === NO_REPORT;
  if (!listInFrame(s, want.key) || s.restart !== p.restart || again) setWant(null);
});
