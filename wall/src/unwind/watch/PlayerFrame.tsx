import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { refKey, type WatchRef } from './links';
import { playerLink } from './playerLink';
import { loopsAtEnd, replaysAtEnd, restoreShuffle } from './playModes';
import { takePlaylistReport, usePlaylistNow } from './playlistNow';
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
/** How long a resumed playlist may play (silently) before its saved video is on; after that it plays on as an ordinary start. */
export const RESUME_WAIT_MS = 8000;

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

/** The place this play was asked to start at, still to be gone to; null for an ordinary start. */
function startingPlace(): { video: string; at: number; shuffle: boolean; sent: boolean } | null {
  const p = useWatchStore.getState().startPlace;
  return p ? { ...p, sent: false } : null;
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
 * video that plays). Until then it is muted and reports no place. A video the list no longer holds, or that the player
 * refuses, leaves an ordinary start.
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
  // A playlist's resume still to be done (`sent`: its video was asked for), the last video the player named, and whether it plays.
  const resume = useRef(item.kind === 'playlist' ? startingPlace() : null);
  const resumeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onVideo = useRef<string | null>(null);
  const isPlaying = useRef(false);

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
    if (useWatchStore.getState().muted || resume.current) post(commandMessage('mute'));
    else {
      post(commandMessage('unMute'));
      sendLevel();
    }
  };

  // The resume is over, done or given up: the sound comes on and the place is followed from here.
  const endResume = () => {
    clearTimeout(resumeTimer.current);
    resumeTimer.current = undefined;
    resume.current = null;
    fullVolume();
  };

  /** One report while a resume waits: ask for the saved video once its row is known, then seek and shuffle once it plays. */
  const stepResume = () => {
    const want = resume.current;
    if (!want) return;
    if (isPlaying.current && resumeTimer.current === undefined) resumeTimer.current = setTimeout(endResume, RESUME_WAIT_MS);
    const now = usePlaylistNow.getState();
    const ids = now.key === refKey(item) ? now.ids : null;
    const st = useWatchStore.getState();
    if (!want.sent) {
      if (!ids) return;
      const row = ids.indexOf(want.video);
      if (row < 0) {
        endResume();
        return;
      }
      // Asking for a row starts it, so a pause the owner pressed meanwhile holds the resume back until play.
      if (st.paused) return;
      if (row !== st.report.index) {
        if (!post(commandMessage('playVideoAt', [row]))) return;
        isPlaying.current = false;
      }
      want.sent = true;
    }
    if (!isPlaying.current || (onVideo.current !== want.video && ids?.[st.report.index] !== want.video)) return;
    if (want.at > 0) post(commandMessage('seekTo', [want.at, true]));
    if (want.shuffle) restoreShuffle();
    onVideo.current = want.video;
    st.setReport({ place: { video: want.video, at: want.at } });
    endResume();
  };

  const followPlayer = (paused: boolean) => {
    const st = useWatchStore.getState();
    if (st.paused === paused) return;
    fromPlayer.current = true;
    st.setPaused(paused);
  };

  useEffect(() => {
    if (!youtube || poster) return;
    playerLink.send = (func, args = []) => post(commandMessage(func, args));
    return () => {
      playerLink.send = () => false;
    };
  }, [youtube, poster, target]);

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
      if (info.state !== undefined) isPlaying.current = info.state === 'playing';
      // Set when this very report ends the resume: its time is from before the seek.
      const resuming = resume.current !== null;
      if (item.kind === 'playlist') {
        if (info.videoId !== undefined) onVideo.current = info.videoId;
        if (resuming) stepResume();
        else {
          // A video that is not one of the playlist's own (an advert) never becomes its place.
          const v = onVideo.current;
          if (v && useWatchStore.getState().report.place?.video !== v && usePlaylistNow.getState().ids?.includes(v)) st.setReport({ place: { video: v, at: null } });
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
      if (!resuming && place && place.video === onVideo.current && info.time !== undefined) pos.place = { video: place.video, at: Math.floor(info.time) };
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
    post(commandMessage(paused ? 'pauseVideo' : 'playVideo'));
  }, [paused, youtube, poster]);
  useEffect(() => {
    if (!youtube || poster) return;
    if (muted) post(commandMessage('mute'));
    else {
      post(commandMessage('unMute'));
      sendLevel();
    }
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
      clearTimeout(resumeTimer.current);
      resumeTimer.current = undefined;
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
