import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { refKey, type WatchRef } from './links';
import { playerLink } from './playerLink';
import { loopsAtEnd, replaysAtEnd, restoreShuffle } from './playModes';
import { takePlaylistReport, usePlaylistNow, type PlaylistPlace } from './playlistNow';
import { indexOfSong, JUMP_HOLD_MS, songDone, songMissing, useSongJump, wantedSong, type WantedSong } from './songJump';
import { useWatchStore, type PlayerReport } from './store';
import {
  commandMessage,
  embedUrl,
  FRAME_ALLOW,
  FRAME_REFERRER,
  FRAME_SANDBOX,
  LISTENING_MESSAGE,
  pageWhere,
  playerOrigin,
  readPlayerMessage,
  type PlayerInfo,
  type PlayState,
} from './urls';

/**
 * Development only: the dev mocks (`?watch=mock`) set this so headless stills show a poster
 * picture where the frame would be. A production build never sets it, so it always renders
 * the frame.
 */
export const framePoster: { render: ((ref: WatchRef) => ReactNode) | null } = { render: null };

/** How long a play request may go without the picture starting before the pointer is let through. */
export const AUTOPLAY_WAIT_MS = 6000;
/** Twitch: how long the pointer may reach the frame after the hint opens it (or until one click). */
export const TWITCH_CLICK_MS = 10_000;
/** The "listening" handshake is sent at most once a second until the player answers, this many times. */
export const HANDSHAKE_EVERY_MS = 1000;
export const HANDSHAKE_TRIES = 10;
/** The position is taken from the player's own reports at most once a second, and not while the page is hidden. */
export const REPORT_EVERY_MS = 1000;
/** A change of the level under the clock reaches the player at most this often (the last value always does). */
export const LEVEL_EVERY_MS = 100;
/**
 * How long a resumed playlist may play (silently) before it goes to its saved video, and again, in full, from that jump until
 * the video is on; after that it plays on as an ordinary start. Time paused or spent buffering the saved video does not count.
 */
export const RESUME_WAIT_MS = 8000;
/** The most a resume may take from the player's first report, paused and buffering time too: a stall never leaves it muted. */
export const RESUME_CAP_MS = 30_000;
/** With no video id from the player since the jump, its index alone is believed once the right one has played this long. */
export const RESUME_INDEX_MS = 2000;
/** A resume this close to the video's end (or past it) starts the video from its top: a seek there would end it at once. */
export const RESUME_END_S = 5;
/** After the seek, times are not taken as the place until one is this near to where it went, or this long has passed. */
export const SEEK_NEAR_S = 3;
export const SEEK_SETTLE_MS = 5000;
/** A late report naming another of the playlist's videos stops the place's seconds this long; then the index is believed again. */
export const STRAY_ID_MS = 3000;
/** The player names about the first 200 videos of a playlist: with this many ids or more, a video not among them may still be in it. */
export const LONG_LIST_IDS = 190;

export { playerLink };

/**
 * The video's own title and channel from a player report, taken for a single video or a live
 * stream only, and only when the report names exactly the item this frame holds (a report for
 * another id, an advert's or a stale one, is ignored). Unchanged values set nothing. A title also
 * fills the saved label once while it is still the kind's default (see `fillLabel` in the store). For a playlist only
 * the current video's title is taken, into `playlistNow.ts`, when the report names the playlist's video at its index.
 */
export function takeVideoInfo(item: WatchRef, info: Pick<PlayerInfo, 'videoId' | 'title' | 'channel' | 'playlistIds'>): void {
  // A playlist's current video title is kept apart (`playlistNow.ts`), never in the report, and only for the video at the
  // index the player is on (the report's index is already taken when this runs).
  if (item.kind === 'playlist') takePlaylistReport(item, { ids: info.playlistIds, videoId: info.videoId, title: info.title }, useWatchStore.getState().report.index);
  if (item.kind !== 'video' && item.kind !== 'live') return;
  if (info.title === undefined && info.channel === undefined) return;
  if (info.videoId !== item.id) return;
  const st = useWatchStore.getState();
  const next: { title?: string; channel?: string } = {};
  if (info.title !== undefined) next.title = info.title;
  if (info.channel !== undefined) next.channel = info.channel;
  st.setReport(next);
  if (info.title !== undefined) st.fillLabel(refKey(item), info.title);
}

/** A resume under way: `sent`, its video was asked for; since then, its `length` and when its index began to play with no id named. */
interface Resuming extends PlaylistPlace {
  sent: boolean;
  length: number | null;
  indexSince: number | null;
}

/** A jump sent to the player and not yet known to have landed: for which press, the row and the video there (null when the player did not
 * name it), whether the list holds that video once, and since when its index has played with no id named. */
interface Jump {
  want: WantedSong;
  row: number;
  video: string | null;
  once: boolean;
  indexSince: number | null;
}

/** The place this play was asked to start at, still to be gone to; null for an ordinary start. */
function startingPlace(): Resuming | null {
  const p = useWatchStore.getState().startPlace;
  return p ? { ...p, sent: false, length: null, indexSince: null } : null;
}

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * The one player frame, built only by `embedUrl` from a checked kind and id. It takes no
 * pointer (`pointer-events: none` on the frame itself), so the player's hover overlays never
 * show; the pointer is let through only after a refused autoplay (YouTube, until it plays) or,
 * for Twitch, for one click or `TWITCH_CLICK_MS` after the hint opens it. YouTube is driven by
 * `postMessage` to its exact embed origin, only once the frame has loaded, and read only
 * through `readPlayerMessage` (this frame's window, that origin, known shapes). A change the
 * player reports (playing, paused, ended) is never echoed back as a command. Twitch has no
 * message interface for a frame and is stopped by removing it. While the stage is out of sight
 * (`shown` false) the pointer never reaches it, whatever the player asked for; the element itself
 * is the same one either way (only its class changes), so the player never reloads.
 *
 * A playlist asked to start at a place (`startPlace`) loads as any playlist does; once the player has named its videos,
 * the saved one is found by id, started by its row, sought to its seconds, and shuffle is turned on last (it keeps the
 * video that plays). Until then it is muted and reports no place. The seek waits for the player to name that video and its
 * length. A video the list no longer holds, or that the player refuses, leaves an ordinary start. In a list too long for the
 * player to name whole, the list plays from its top and the saved place is kept (`held`) until its video comes on or the
 * owner moves to another one.
 *
 * A song pressed on the songs page (`songJump.ts`) is the owner's own choice of place: it ends a resume and lets a held place
 * go, then the frame starts it by the index the player has it at. A playlist that has not played yet is muted until then.
 * The jump is over only once the player names that video (or plays at its index and names none), or after `JUMP_HOLD_MS`.
 */
export function PlayerFrame({ item, title, shown = true }: { item: WatchRef; title: string; shown?: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const paused = useWatchStore((s) => s.paused);
  const muted = useWatchStore((s) => s.muted);
  const started = useWatchStore((s) => s.report.started);
  const needsClick = useWatchStore((s) => s.needsClick);
  const take = needsClick && shown;
  const src = useMemo(() => embedUrl(item, pageWhere(), useWatchStore.getState().startAt), [item.kind, item.id]);
  const youtube = item.kind !== 'twitch';
  const target = playerOrigin(item);
  const poster = framePoster.render;
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const heard = useRef(false);
  const lastReport = useRef(0);
  // The playlist index the last message named (null until the frame has named one), and whether the playlist moved to an item
  // whose own length has not come yet (its time then stays unshown: with no length it would read as Live).
  const lastIndex = useRef<number | null>(null);
  const noLength = useRef(false);
  // The playlist index of the item that last started playing: repeat "this one" goes back to it (the player can name the
  // next index just before it says the item ended).
  const playingIndex = useRef<number | null>(null);
  // The playlist moved and the new item has not yet said whether it has a length: the length held may be its own (a player can
  // send it just before the index), so it stays until the item answers with a length (taken) or a 0 (the old one is dropped).
  const moved = useRef(false);
  // Set while the store follows the player, so the paused effect does not send it back.
  const fromPlayer = useRef(false);
  const posted = useRef<number | null>(null);
  const volTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const volSentAt = useRef(0);
  // A playlist's resume still to be done, the timers of its wait and its cap, what is left of the wait and since when that runs.
  const resume = useRef(item.kind === 'playlist' ? startingPlace() : null);
  const resumeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const resumeCap = useRef<ReturnType<typeof setTimeout>>(undefined);
  const resumeLeft = useRef(RESUME_WAIT_MS);
  const resumeSince = useRef(0);
  // The saved video is not among the ids of a long list: its place stays as it is.
  const held = useRef(false);
  // A resume's seek that has not shown yet: where it went, and until when times from before it may still come.
  const seeking = useRef<{ at: number; until: number } | null>(null);
  // The sound held back (never the owner's own mute or level) while a starting playlist has not reached its pressed song, its
  // timer, the pressed song the player was already sent to, and how long that one is waited for.
  const hush = useRef(item.kind === 'playlist' && wantedSong(refKey(item)) !== null);
  const hushTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const jump = useRef<Jump | null>(null);
  const jumpTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The last video the player named and when, and the last state it named (both since the jump, for a resume).
  const onVideo = useRef<string | null>(null);
  const namedAt = useRef(0);
  const state = useRef<PlayState | null>(null);

  // Posts go only to the loaded frame's own window and only to the exact embed origin, never `*`.
  const post = (msg: string): boolean => {
    if (!loadedRef.current || !target) return false;
    const win = ref.current?.contentWindow;
    if (!win) return false;
    try {
      win.postMessage(msg, target);
      return true;
    } catch {
      return false;
    }
  };

  // The store's level (the slider under the clock) goes to the player; `posted` is the last one that reached it.
  const sendLevel = () => {
    const level = useWatchStore.getState().volume;
    const sent = post(commandMessage('setVolume', [level]));
    if (sent) posted.current = level;
    return sent;
  };

  const fullVolume = () => {
    if (useWatchStore.getState().muted || resume.current || hush.current) post(commandMessage('mute'));
    else {
      post(commandMessage('unMute'));
      sendLevel();
    }
  };

  /** The player's ids of this playlist and the index it is on. */
  const listNow = () => {
    const now = usePlaylistNow.getState();
    return { ids: now.key === refKey(item) ? now.ids : null, index: useWatchStore.getState().report.index };
  };

  // The resume is over, done or given up: the sound comes on and the place is followed from here.
  const endResume = () => {
    clearTimeout(resumeTimer.current);
    resumeTimer.current = undefined;
    clearTimeout(resumeCap.current);
    resumeCap.current = undefined;
    resume.current = null;
    fullVolume();
  };

  /** The saved video is on: seek (not to its very end, nor with its length unknown), shuffle, and follow it from there. */
  const finishResume = (want: Resuming) => {
    const at = want.length !== null && want.at < want.length - RESUME_END_S ? want.at : 0;
    if (at > 0 && post(commandMessage('seekTo', [at, true]))) seeking.current = { at, until: Date.now() + SEEK_SETTLE_MS };
    if (want.shuffle) restoreShuffle();
    onVideo.current = want.video;
    useWatchStore.getState().setReport({ place: { video: want.video, at } });
    endResume();
  };

  /** The time is up. With the saved video on (by its id, or by its index when the player names none), what can be done still is. */
  const giveUpResume = () => {
    const want = resume.current;
    if (!want) return;
    const { ids, index } = listNow();
    if (want.sent && (onVideo.current ?? ids?.[index]) === want.video) finishResume(want);
    else endResume();
  };

  /** The resume's wait runs only while it can get anywhere: never while paused, nor while the saved video buffers. */
  const runResumeTimer = () => {
    const want = resume.current;
    const run = !!want && !useWatchStore.getState().paused && (want.sent ? state.current !== 'buffering' : state.current === 'playing');
    if (run && resumeTimer.current === undefined) {
      resumeSince.current = Date.now();
      resumeTimer.current = setTimeout(giveUpResume, resumeLeft.current);
    } else if (!run && resumeTimer.current !== undefined) {
      clearTimeout(resumeTimer.current);
      resumeTimer.current = undefined;
      resumeLeft.current = Math.max(0, resumeLeft.current - (Date.now() - resumeSince.current));
    }
  };

  /** One report while a resume waits: ask for the saved video once its row is known, then seek and shuffle once it plays. */
  const stepResume = (info: PlayerInfo) => {
    const want = resume.current;
    if (!want) return;
    resumeCap.current ??= setTimeout(giveUpResume, RESUME_CAP_MS);
    // A length that comes with another video's id is that one's.
    if (info.duration && (info.videoId === undefined || info.videoId === want.video)) want.length = Math.floor(info.duration);
    runResumeTimer();
    const { ids, index } = listNow();
    if (!want.sent) {
      if (!ids) return;
      const row = ids.indexOf(want.video);
      if (row < 0) {
        held.current = ids.length >= LONG_LIST_IDS;
        endResume();
        return;
      }
      // Asking for a row starts it, so a pause the owner pressed meanwhile holds the resume back until play.
      if (useWatchStore.getState().paused) return;
      if (row !== index) {
        if (!post(commandMessage('playVideoAt', [row]))) return;
        // Whatever was heard so far was about the video before.
        state.current = null;
        onVideo.current = null;
        want.length = null;
      }
      want.sent = true;
      // The jump has the whole wait to itself.
      clearTimeout(resumeTimer.current);
      resumeTimer.current = undefined;
      resumeLeft.current = RESUME_WAIT_MS;
      runResumeTimer();
    }
    if (state.current !== 'playing') {
      want.indexSince = null;
      return;
    }
    if (onVideo.current !== want.video) {
      // The index can come ahead of the id, so it counts only when the player names no video at all.
      if (onVideo.current !== null || ids?.[index] !== want.video) {
        want.indexSince = null;
        return;
      }
      want.indexSince ??= Date.now();
      if (Date.now() - want.indexSince < RESUME_INDEX_MS) return;
    }
    if (want.at > 0 && want.length === null) return;
    finishResume(want);
  };

  /** The sound held back for a pressed song comes on again, as the owner has it. */
  const endHush = () => {
    clearTimeout(hushTimer.current);
    hushTimer.current = undefined;
    if (!hush.current) return;
    hush.current = false;
    fullVolume();
  };

  /** The pressed song is on (or its time is up): shuffle, the sound, and the place is followed from here. */
  const finishJump = (want: WantedSong) => {
    clearTimeout(jumpTimer.current);
    jumpTimer.current = undefined;
    jump.current = null;
    if (want.shuffle) restoreShuffle();
    songDone(want);
    endHush();
  };

  /** A jump that was sent is waited for no longer: its time is up, or the owner moved on to another video. */
  const dropJump = () => {
    const sent = jump.current;
    if (sent && wantedSong(refKey(item)) === sent.want) finishJump(sent.want);
  };

  /**
   * Whether the player is on the song it was sent to. A report can give the new index while it still names the video before, so
   * the video it names decides (with the index too where the list holds that video more than once). With no video named, which
   * is so for a song that was on already, the index counts once it has played there for a while, as for a resume.
   */
  const landed = (sent: Jump): boolean => {
    const at = listNow().index === sent.row;
    if (sent.video !== null && onVideo.current !== null) return onVideo.current === sent.video && (sent.once || at);
    if (!at || state.current !== 'playing') {
      sent.indexSince = null;
      return false;
    }
    sent.indexSince ??= Date.now();
    if (Date.now() - sent.indexSince < RESUME_INDEX_MS) return false;
    onVideo.current ??= sent.video;
    return true;
  };

  /** Go to the pressed song once the player has named its ids, then wait until it is on: the place, shuffle and the sound follow only then. */
  const stepJump = () => {
    const want = item.kind === 'playlist' ? wantedSong(refKey(item)) : null;
    if (!want) return;
    if (hush.current && heard.current) hushTimer.current ??= setTimeout(endHush, JUMP_HOLD_MS);
    const { ids } = listNow();
    if (!ids?.length) return;
    if (jump.current?.want === want) {
      if (landed(jump.current)) finishJump(want);
      return;
    }
    // Asking for a row starts it: a pause pressed meanwhile holds the jump back until play.
    if (useWatchStore.getState().paused) return;
    const row = want.video === null ? Math.floor(Math.random() * ids.length) : indexOfSong(ids, want.video, want.place);
    if (row < 0) {
      songMissing(want);
      endHush();
      return;
    }
    if (!post(commandMessage('playVideoAt', [row]))) return;
    const video = ids[row] ?? null;
    jump.current = { want, row, video, once: ids.indexOf(video!) === ids.lastIndexOf(video!), indexSince: null };
    clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(dropJump, JUMP_HOLD_MS);
    // Whatever was heard so far was about the video before.
    state.current = null;
    onVideo.current = null;
  };

  /** A song was pressed while this playlist is in the frame. */
  const takeSong = () => {
    if (resume.current || !useWatchStore.getState().report.started) hush.current = true;
    held.current = false;
    seeking.current = null;
    if (resume.current) endResume();
    stepJump();
  };

  /** The playlist's video now on becomes its place: the one the player names, when it is the one at its index (never an advert or a late report). */
  const takePlace = () => {
    const v = onVideo.current;
    if (!v) return;
    const { ids, index } = listNow();
    const st = useWatchStore.getState();
    if (held.current ? v !== st.startPlace?.video : ids?.[index] !== v) return;
    held.current = false;
    if (st.report.place?.video === v) return;
    seeking.current = null;
    st.setReport({ place: { video: v, at: null } });
  };

  /** Whether a time from the player is the place's own: its video is at the index, and the player names no other one (a late name is forgotten after a while). */
  const timeIsOf = (video: string): boolean => {
    const { ids, index } = listNow();
    const v = onVideo.current;
    if (!ids || !v) return false;
    if (index >= ids.length) return v === video;
    return ids[index] === video && (v === video || (ids.includes(v) && Date.now() - namedAt.current >= STRAY_ID_MS));
  };

  const followPlayer = (paused: boolean) => {
    const st = useWatchStore.getState();
    if (st.paused === paused) return;
    fromPlayer.current = true;
    st.setPaused(paused);
  };

  useEffect(() => {
    if (!youtube || poster) return;
    // The owner chose another video: a place kept for one the player did not name is let go.
    playerLink.moved = () => {
      held.current = false;
      dropJump();
    };
    playerLink.send = (func, args = []) => {
      const sent = post(commandMessage(func, args));
      if (sent && (func === 'nextVideo' || func === 'previousVideo')) playerLink.moved();
      return sent;
    };
    return () => {
      playerLink.send = () => false;
      playerLink.moved = () => undefined;
    };
  }, [youtube, poster, target]);

  useEffect(() => {
    if (item.kind !== 'playlist' || poster) return;
    // A song pressed before this frame was there to hear of it (a resume and a press in one go): it wins over that resume.
    if (wantedSong(refKey(item)) && resume.current) takeSong();
    return useSongJump.subscribe((s, p) => {
      if (s.want === p.want) return;
      if (s.want?.key === refKey(item)) takeSong();
      // Dropped (a play of the playlist from its row): nothing is waited for any more.
      else if (!s.want) endHush();
    });
  }, [poster]);

  useEffect(() => {
    if (!youtube || poster) return;
    heard.current = false;
    lastIndex.current = null;
    playingIndex.current = null;
    noLength.current = false;
    moved.current = false;
    const on = (e: MessageEvent) => {
      const info = readPlayerMessage(e.origin, e.source, ref.current?.contentWindow ?? null, e.data);
      if (!info) return;
      const first = !heard.current;
      heard.current = true;
      // This frame's own item: once the store plays something else (the queue moved on), nothing this frame hears may touch it.
      const mine = () => {
        const p = useWatchStore.getState().playing;
        return !!p && p.kind === item.kind && p.id === item.id;
      };
      if (!mine()) return;
      const st = useWatchStore.getState();
      // The pause sent at the frame's load can come before the player listens: the first word heard from it is the
      // moment to say again that it should be paused, once. Nothing here ever asks it to play.
      if (first && st.paused) post(commandMessage('pauseVideo'));
      if (info.error !== undefined) {
        // The saved video is refused (removed, private): the playlist starts from its first one, as if nothing was saved.
        if (resume.current?.sent) {
          post(commandMessage('playVideoAt', [0]));
          endResume();
        } else st.setReport({ error: info.error });
      }
      if (info.ready) fullVolume();
      const list: { count?: number; index?: number } = {};
      if (info.count !== undefined) list.count = info.count;
      if (info.index !== undefined) list.index = info.index;
      if (Object.keys(list).length) st.setReport(list);
      takeVideoInfo(item, info);
      if (info.state !== undefined) state.current = info.state;
      // Set when this very report ends the resume: its time is from before the seek.
      const resuming = resume.current !== null;
      if (item.kind === 'playlist') {
        if (info.videoId !== undefined) {
          onVideo.current = info.videoId;
          namedAt.current = Date.now();
        }
        if (resuming) stepResume(info);
        else {
          stepJump();
          // Not the song before a jump still to come: the place is the pressed song's.
          if (!wantedSong(refKey(item))) takePlace();
        }
      }
      if (info.state === 'playing') {
        playingIndex.current = useWatchStore.getState().report.index;
        followPlayer(false);
        if (!st.report.started) {
          st.setReport({ started: true, ended: false });
          fullVolume();
        } else if (st.report.ended) st.setReport({ ended: false });
        st.setNeedsClick(false);
      } else if (info.state === 'paused') {
        followPlayer(true);
      } else if (info.state === 'ended' && replaysAtEnd()) {
        // Repeat "this one": the item starts again and its end is never published, so nothing moves on (a playlist made
        // on the wall, Next). A YouTube playlist may already have named the next item, so it is sent back to the item that
        // started playing (the index held then, not the last one heard).
        if (item.kind === 'playlist') post(commandMessage('playVideoAt', [playingIndex.current ?? useWatchStore.getState().report.index]));
        else {
          post(commandMessage('seekTo', [0, true]));
          post(commandMessage('playVideo'));
        }
      } else if (info.state === 'ended') {
        // A playlist moves on by itself after each item: only the end of its last item (or of a
        // single video or stream) shows as ended, and no command is ever sent for it. With repeat
        // the whole list on, the player starts it again itself, so its last item is not an end either.
        const r = useWatchStore.getState().report;
        const more = item.kind === 'playlist' && ((r.count > 1 && r.index < r.count - 1) || loopsAtEnd());
        if (!more) {
          // This item is paused first, then its end is published: publishing can make the queue load the next entry at once.
          followPlayer(true);
          st.setReport({ ended: true });
          // The end was published and a queue may have restarted this same video at once (`playQueued` sets `paused: false`
          // for the same id), so the paused state set just above is gone before React renders it and the effect below would
          // never run to clear this flag: it would swallow the owner's next pause.
          if (!useWatchStore.getState().paused) fromPlayer.current = false;
        }
      }
      // After a write that can have advanced the queue, a frame that is no longer the playing one writes nothing more.
      if (!mine()) return;
      // A playlist moving to another item is noticed on any message that names the index, before the early return below, so a
      // bare `playlistIndex` message counts.
      if (info.index !== undefined) {
        if (lastIndex.current !== null && info.index !== lastIndex.current) moved.current = true;
        lastIndex.current = info.index;
      }
      if (info.time === undefined && info.duration === undefined) return;
      // The player reports its position several times a second; the wall takes it once a second and not while hidden.
      // It sends only what changed, so a length comes once per item (a playlist's next item too): a message carrying a
      // new length above 0 is taken at once, hidden or not, with its position, or that item would show as Live or keep an
      // earlier item's length. A live stream's growing length waits for the usual once a second and the shown page. A 0
      // never replaces a length held (a stream reports 0 from the start, so it never holds one and still shows Live).
      const now = Date.now();
      const held = useWatchStore.getState().report.duration;
      const length = info.duration === undefined ? 0 : Math.floor(info.duration);
      // The item the playlist just moved to has no length yet: nothing of its position is shown (no bar, and no Live for what
      // is an ordinary video) until its own length comes.
      if (moved.current && info.duration !== undefined) {
        moved.current = false;
        // The new item says it has no length: the one held was the item before's, and goes with its time.
        if (length === 0) {
          noLength.current = true;
          st.setReport({ duration: null, time: null });
          return;
        }
      }
      if (noLength.current && length === 0) return;
      const newLength = length > 0 && length !== held && item.kind !== 'live';
      if (!newLength && (pageHidden() || now - lastReport.current < REPORT_EVERY_MS)) return;
      lastReport.current = now;
      const pos: Partial<PlayerReport> = {};
      if (info.time !== undefined) pos.time = Math.floor(info.time);
      else if (length > 0 && useWatchStore.getState().report.time === null) pos.time = 0;
      if (info.duration !== undefined && (length > 0 || !held)) pos.duration = length;
      if (length > 0) noLength.current = false;
      const place = useWatchStore.getState().report.place;
      if (!resuming && place && info.time !== undefined && timeIsOf(place.video)) {
        const seek = seeking.current;
        if (seek && (Math.abs(info.time - seek.at) <= SEEK_NEAR_S || now >= seek.until)) seeking.current = null;
        if (!seeking.current) pos.place = { video: place.video, at: Math.floor(info.time) };
      }
      st.setReport(pos);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [youtube, poster]);

  // The handshake: once the frame has loaded, "listening" once a second until the player answers
  // (ten tries at most), never while the page is hidden (it resumes when the page shows again).
  useEffect(() => {
    if (!youtube || poster || !loaded) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hello = () => {
      timer = undefined;
      if (heard.current || tries >= HANDSHAKE_TRIES || pageHidden()) return;
      tries += 1;
      post(LISTENING_MESSAGE);
      timer = setTimeout(hello, HANDSHAKE_EVERY_MS);
    };
    const onShow = () => {
      if (!pageHidden() && timer === undefined) hello();
    };
    document.addEventListener('visibilitychange', onShow);
    hello();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [youtube, poster, loaded]);

  // Once the frame has loaded, it is told the store's paused state once: a pause or play pressed while it was still
  // loading (from Home, say) was dropped by `post` and the store already says what was asked.
  useEffect(() => {
    if (!youtube || poster || !loaded) return;
    post(commandMessage(useWatchStore.getState().paused ? 'pauseVideo' : 'playVideo'));
  }, [youtube, poster, loaded]);

  useEffect(() => {
    if (fromPlayer.current) {
      fromPlayer.current = false;
      return;
    }
    if (!youtube || poster) return;
    if (!paused && useWatchStore.getState().report.ended) useWatchStore.getState().setReport({ ended: false });
    // Play pressed with a song still to go to: straight to it, so the one before is not heard first.
    if (!paused) stepJump();
    post(commandMessage(paused ? 'pauseVideo' : 'playVideo'));
  }, [paused, youtube, poster]);
  // A pause stops a resume's wait where it is; play lets it run on.
  useEffect(runResumeTimer, [paused]);
  useEffect(() => {
    if (!youtube || poster) return;
    // Unmuted while a resume or a pressed song holds the sound back: it comes on when that is over.
    fullVolume();
  }, [muted, youtube, poster]);

  // A change of the level while sound is on: sent at most every `LEVEL_EVERY_MS`, and always ending on the last value.
  const volume = useWatchStore((s) => s.volume);
  useEffect(() => {
    if (!youtube || poster || useWatchStore.getState().muted || volume === posted.current) return;
    if (volTimer.current !== undefined) return;
    const send = () => {
      volTimer.current = undefined;
      if (!useWatchStore.getState().muted && sendLevel()) volSentAt.current = Date.now();
    };
    const wait = volSentAt.current + LEVEL_EVERY_MS - Date.now();
    if (wait <= 0) send();
    else volTimer.current = setTimeout(send, wait);
  }, [volume, youtube, poster]);
  useEffect(
    () => () => {
      clearTimeout(volTimer.current);
      volTimer.current = undefined;
      clearTimeout(resumeCap.current);
      resumeCap.current = undefined;
      clearTimeout(resumeTimer.current);
      resumeTimer.current = undefined;
      clearTimeout(hushTimer.current);
      hushTimer.current = undefined;
      clearTimeout(jumpTimer.current);
      jumpTimer.current = undefined;
    },
    [],
  );

  // Autoplay refused (YouTube): a play request that has not started within the wait lets the
  // pointer through until it plays. Twitch never says it started: after the same wait the
  // control row offers the hint, which opens the pointer for one click or a short while.
  useEffect(() => {
    if (poster || paused || started) return;
    const id = setTimeout(() => {
      const st = useWatchStore.getState();
      if (youtube) st.setNeedsClick(true);
      else {
        st.setClickHint(true);
        st.setNeedsClick(true);
      }
    }, AUTOPLAY_WAIT_MS);
    return () => clearTimeout(id);
  }, [poster, paused, started, youtube, item.kind, item.id]);

  // Twitch: the pointer reaches the frame for one click (the frame takes focus) or `TWITCH_CLICK_MS`.
  useEffect(() => {
    if (youtube || poster || !needsClick) return;
    const close = () => useWatchStore.getState().setNeedsClick(false);
    const id = setTimeout(close, TWITCH_CLICK_MS);
    let check: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      // A click into the frame moves the focus into it, which blurs this window.
      clearTimeout(check);
      check = setTimeout(() => {
        if (ref.current && document.activeElement === ref.current) close();
      }, 0);
    };
    window.addEventListener('blur', onBlur);
    return () => {
      clearTimeout(id);
      clearTimeout(check);
      window.removeEventListener('blur', onBlur);
    };
  }, [youtube, poster, needsClick]);

  if (poster) return <div className={`w-frame w-poster${take ? ' w-take' : ''}`}>{poster(item)}</div>;
  if (!src) return <div className="w-frame w-noframe">This page cannot hold a player. Use the Open button beside the controls.</div>;
  return (
    <iframe
      ref={ref}
      className={`w-frame${take ? ' w-take' : ''}`}
      src={src}
      title={title}
      allow={FRAME_ALLOW}
      referrerPolicy={FRAME_REFERRER}
      sandbox={FRAME_SANDBOX}
      tabIndex={take ? 0 : -1}
      onLoad={() => {
        loadedRef.current = true;
        setLoaded(true);
      }}
    />
  );
}
