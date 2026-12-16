import { useEffect, useState } from 'react';
import {
  IconMusic,
  IconVideo,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconPlayerSkipBackFilled,
  IconPlayerSkipForwardFilled,
} from '@tabler/icons-react';
import { anchorProgress, formatTime, isPlaying, isQuiet, type NowPlayingInfo, type ProgressAnchor } from '../music/model';
import { isKnownPlayer, isKnownPlayerName, playerName, sourceKey } from '../music/players';
import { FitTitle } from '../ui/FitTitle';
import { tip } from '../ui/HoverTip';
import { reanchorNowPlaying, rejectArt, seekMedia } from '../music/store';
import { useSkyKeepClear } from '../horizon/sky';
import { useNowPlaying } from '../music/useNowPlaying';
import { useVisible } from '../ui/useVisible';
import { useLastPlayed } from './lastPlayed';
import { canPlayLastOwn, lastPlace, playLastOwn } from './lastOwn';
import { isWallPlayer, ON_THE_WALL, PICK_IN_WATCH, shownSource } from './ownSource';
import { beforeSpotify } from './oneSource';
import { isSpotifySong, useConfirmSpotify, useSpotifySeen } from './spotifySource';
import { useHistory } from './watch/history';
import { useOwnView } from './watch/ownPlay';
import { ownThumb } from './watch/OwnParts';
import { useWatchStore } from './watch/store';
import { playerLink } from './watch/playerLink';
import { cycleRepeat, playModesFor, toggleShuffle, useEmbedModes } from './watch/playModes';
import { playlistTitleFor, usePlaylistNow } from './watch/playlistNow';
import { AUTOPLAY_LINE, cycleQueueRepeat, musicControls, next as queueNext, playAgain, previous as queuePrevious, setQueueShuffle, useMusicView, useQueueModes, type MusicView } from './ytmusic/queue';
import { nextRepeat, RepeatButton, ShuffleButton } from './PlayModeButtons';
import { spotifyReady, useSpotifyStatus } from './spotify/status';
import { useSpotifyModes } from './spotify/playModes';
import { usePcModes } from './pcPlayModes';
import { StartOnWatch } from './ytmusic/YtFoot';
import { SeekBar } from './SeekBar';
import { safeThumb } from './ytmusic/model';
import { savedVideoMatch, watchTitle } from './videoMatch';

/** Position and duration, advanced locally between polls while playing. Re-renders twice a second, only while visible. */
function useProgress(info: NowPlayingInfo | null, anchor: ProgressAnchor | null) {
  const visible = useVisible();
  const [now, setNow] = useState(() => Date.now());
  const running = visible && isPlaying(info);
  useEffect(() => {
    setNow(Date.now());
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [running, anchor]);
  return anchorProgress(anchor, now);
}

/**
 * The idle view's cover could not be decoded: drop it from the store (`rejectArt`, a no-op
 * when the store holds none) and from the remembered last track, so the placeholder tile
 * shows instead of a broken image.
 */
function dropIdleArt(src: string | null): void {
  rejectArt();
  if (src && useLastPlayed.getState().art === src) useLastPlayed.setState({ art: null });
}

/**
 * The album art's video icon: a 36 px dark round chip with a white video camera in the bottom right of the art, drawn
 * only when the caller knows the shown track has a video (`show`). It switches Unwind to the Watch tab.
 */
function VideoCorner({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <button type="button" className="u-video" title="Watch the video" aria-label="Watch the video" onClick={() => useWatchStore.getState().setTab('watch')}>
      <IconVideo size={22} aria-hidden="true" />
    </button>
  );
}

/**
 * Now playing as the owner chose it (7A, "cover on top, controls in the sky"): the 224 px
 * cover at the top of the centre, the source app in pink capitals, a 64 px title and the
 * artist beside it, then one row right under them: previous, play, next, the position with
 * its times, and the app's volume. Everything ends above the dancing lines. When nothing
 * plays it keeps the same footprint: the last track this wall played with "Play again" in
 * the row (or "Open Spotify to play again" when no media session exists, since play and
 * pause need one), or, before anything has played, a calm line over dim buttons.
 */
export function Player() {
  const { info, art, sentAt, anchor, command } = useNowPlaying();
  const lastPlayed = useLastPlayed();
  const quiet = isQuiet(info);
  const progress = useProgress(quiet ? null : info, quiet ? null : anchor);
  const playing = isPlaying(info);
  // A media session exists (stopped or paused counts); with none, play and pause do nothing.
  const hasSession = !!info && !!info.playback_status && info.playback_status !== 'unknown';
  const source = sourceKey(info);
  const rawSourceLabel = playerName(source);
  const watchPlaying = useWatchStore((s) => s.playing);
  const watchStopped = useWatchStore((s) => s.lastStopped);
  const watchLength = useWatchStore((s) => s.report.duration);
  const watchCount = useWatchStore((s) => s.report.count);
  const watchSource = useWatchStore((s) => s.source);
  // Watch is playing (not paused by the player or the wall, and not at its end).
  const watchLive = useWatchStore((s) => !s.paused && !s.report.ended);
  const embedShuffle = useEmbedModes((s) => s.shuffle);
  const embedRepeat = useEmbedModes((s) => s.repeat);
  const embedModes = { shuffle: embedShuffle, repeat: embedRepeat };
  const webView = isWallPlayer(rawSourceLabel);
  const savedItems = useWatchStore((s) => s.saved);
  const sessionTitle = watchTitle(info?.title);
  // The web view's id changes by build, so an unknown id counts too, but only for what Watch plays right now (never lastStopped).
  const unknownId = source !== null && !isKnownPlayer(source);
  // An unnamed source (a browser's web app id) is Spotify only when Spotify itself says it plays this song.
  const { confirmed: spotifyConfirmed, pending: spotifyChecking } = useConfirmSpotify(source, info?.title, info?.artist, unknownId && !webView && playing);
  const spotifySeen = useSpotifySeen((s) => s.seen);
  // While playing, only a fresh confirmation counts; at rest, the saved record for this source, title and artist.
  const isSpotify = unknownId && !webView && (playing ? spotifyConfirmed : isSpotifySong(spotifySeen, rawSourceLabel, info?.title, info?.artist));
  const isTitle = (t: string | null | undefined) => watchTitle(t) === sessionTitle;
  // A YouTube playlist's session is titled with its current video, not the playlist's name: the title the player
  // reported for that video counts too (the store holds it for the play on only; a stop clears it). The named web view
  // takes it whenever that playlist is on; an unknown id only while Watch is playing it (never paused), since a song in
  // another app can share the title.
  const playlistNow = usePlaylistNow();
  const playingVideo = playlistTitleFor(watchPlaying, playlistNow);
  const videoTitleMatch = webView ? isTitle(playingVideo) : unknownId && watchLive && isTitle(playingVideo);
  // The wall's own video is the web view by name, or any session whose title is what Watch plays
  // (or last stopped) under an id that is not a known player: the web view's id changes by build.
  // A session Spotify confirms is Spotify's, never Watch's.
  const ownVideo = webView || unknownId;
  const watchMatch = !!sessionTitle && ownVideo && !isSpotify && ([watchPlaying?.label, watchStopped?.label].some(isTitle) || videoTitleMatch);
  // The video icon's own, stricter test: only the wall's own web view counts (never an unknown player, whose title can
  // equal a Watch item's), and a playing wall playlist is matched on its current video's title, not the playlist label.
  const ownPlaylist = useOwnView();
  const iconWatch =
    !!sessionTitle &&
    ((webView && [watchPlaying?.label, watchStopped?.label, ownPlaylist?.title].some(isTitle)) || (unknownId && [watchPlaying?.label, ownPlaylist?.title].some(isTitle)) || videoTitleMatch);
  const sourceLabel = watchMatch ? 'Watch' : isSpotify ? 'Spotify' : shownSource(rawSourceLabel);
  // The horizon's moon keeps 40 px clear of the player (it moves to another of its places).
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  // The item the wall's own player refused to start (Play falls to the unknown state for it).
  const [refused, setRefused] = useState<string | null>(null);
  // The address of the song picture that failed to load: the note shows for that address only, so a new one tries again.
  const [badSongArt, setBadSongArt] = useState<string | null>(null);
  useSkyKeepClear('listen-player', box);

  // The idle view: the session's own stopped track first, then the last one seen here.
  const idleSeen = quiet
    ? info?.title
      ? { title: info.title, artist: info.artist || info.album || '', source: sourceLabel ?? '', art }
      : lastPlayed.last
        ? {
            ...lastPlayed.last,
            source: !isKnownPlayerName(lastPlayed.last.source) && isSpotifySong(spotifySeen, lastPlayed.last.source, lastPlayed.last.title, lastPlayed.last.artist) ? 'Spotify' : lastPlayed.last.source,
            art: lastPlayed.art,
          }
        : null
    : null;
  // Whether the card is about the wall's own item. Two ways in: the record says the last thing played was the wall's own
  // player (any case of its process name, no live session title), or a quiet session of the web view (or of an id that is
  // not a known player) carries the title of the saved item: after a restart Windows keeps that stopped session with its
  // title while the stores are empty.
  const own = lastPlayed.own;
  const ownPlace = useHistory((s) => lastPlace(own, s.items) !== null);
  const ownLabel = own ? watchTitle(own.label) : undefined;
  const sessionIsOwn = quiet && !!info?.title && ownVideo && !!ownLabel && sessionTitle === ownLabel;
  const recordIsWall = quiet && !info?.title && !!lastPlayed.last && isWallPlayer(lastPlayed.last.source);
  const fromWall = !!idleSeen && !watchMatch && (sessionIsOwn || recordIsWall);
  // One rule for Play: it starts the saved item, so the card offers it only when the title it shows is that item's own
  // label. When the record's title is another one (a sound the web view made, or an item that began just before a close),
  // the card shows the saved item's label instead; with no playable saved item it shows the record and no Play.
  const ownKey = own ? `${own.kind}:${own.id}` : null;
  const ownKnown = fromWall && canPlayLastOwn(own, savedItems) && refused !== ownKey && lastPlayed.bad !== ownKey;
  const idle =
    ownKnown && own && idleSeen && watchTitle(idleSeen.title) !== ownLabel
      ? { title: own.label, artist: '', source: idleSeen.source, art: null }
      : idleSeen;
  // The wall's own song with no cover of its own (a list's art, or the session's) shows its video's picture, which always
  // exists; the note stays only when there is neither.
  // Only when the card shows that item: Play is offered for it, or the title shown is its label. A record of another title
  // (a failed pick, a sound the web view made) keeps the note.
  const showsOwn = !!idle && (ownKnown || watchTitle(idle.title) === ownLabel);
  const songArt = fromWall && own && showsOwn && (own.kind === 'video' || own.kind === 'live') ? ownThumb.url(own.id) : null;
  // Whether the shown track is known to have a video (never a guess): the wall's own Watch item (playing, or the idle
  // card's playable own item), or a saved Watch video whose name is this track's exact title in a YouTube player.
  const idleOwnVideo = fromWall && ownKnown && !!own && own.from === 'watch';
  const hasVideo = quiet
    ? iconWatch || idleOwnVideo || (!!idle && !fromWall && savedVideoMatch(idle.title, idle.source, savedItems))
    : iconWatch || savedVideoMatch(info?.title, rawSourceLabel, savedItems);
  const startOwn = () => {
    if (!playLastOwn(own, { resume: true })) setRefused(ownKey);
  };

  // The wall's own music (a pick from the YouTube library) is drawn from the stores, not from Windows: while it plays when
  // Windows names it (or offers no playing session), and, stopped or ended, when nothing else was played since. Spotify or
  // another app playing at the same time keeps today's rule (the Windows session shows).
  const music = useMusicView();
  const lastOwn = !lastPlayed.last || isWallPlayer(lastPlayed.last.source) || [music?.entry.title, music?.title].some((t) => !!t && watchTitle(lastPlayed.last?.title) === watchTitle(t));
  const ownMusic = music !== null && (music.state === 'playing' || music.state === 'paused' ? quiet || watchMatch : quiet && lastOwn);
  // Spotify's own shuffle and repeat: only while the session shown is Spotify playing (or paused) and the wall's Spotify
  // account is connected, so the buttons act on what is heard.
  const spotifyConnected = useSpotifyStatus(spotifyReady);
  const spotifyNow = !quiet && !watchMatch && !ownMusic && (isSpotify || rawSourceLabel === 'Spotify') && spotifyConnected;
  const spotifyModes = useSpotifyModes(spotifyNow);
  // Any other app on this PC: its own shuffle and repeat through its Windows media session, only the parts it reports and
  // lets the wall change. Never the wall's own video and never Spotify, which has its own buttons above (nor while Spotify
  // is still being asked whether it plays this unnamed session's song).
  const pcNow = !quiet && !watchMatch && !webView && !ownMusic && !isSpotify && !spotifyChecking && rawSourceLabel !== 'Spotify';
  const pcModes = usePcModes(info, sentAt, pcNow);
  if (ownMusic && music) return <MusicPlayer music={music} setBox={setBox} />;
  const sm = spotifyNow ? spotifyModes.modes : null;
  const pm = !sm && pcNow ? pcModes.modes : null;
  const pmShuffle = pm?.shuffle ?? null;
  const pmRepeat = pm?.repeat ?? null;
  // Watch's own YouTube playlist: the Watch row's shuffle and repeat, the same state and commands (`watch/playModes.ts`),
  // so a press here shows on the Watch row and the other way round. A playlist in Watch's frame only, never a single video.
  const wm = !quiet && watchMatch && watchPlaying?.kind === 'playlist' && watchSource === 'watch' ? playModesFor(watchPlaying, null, null, watchCount, embedModes) : null;
  const wmShuffle = wm?.shuffle ?? null;
  const wmRepeat = wm?.repeat ?? null;

  // A jump: the wall's own video takes it over the player link (always possible once its length is known); an outside
  // app takes it through its media session, and only when that session says it allows one.
  // Only when the shown session is the wall's own video (the web view, or a session titled as the Watch item), never
  // an unknown app that merely has no known name.
  const ownSeek = (webView || watchMatch) && !!watchPlaying && !!watchLength && watchLength > 0;
  const canSeek = ownSeek || !!info?.can_seek;
  // What a press is aimed at: the Watch item too for its own video, so a seek is dropped when Watch moved on to another one.
  const seekGuard = ownSeek ? `${anchor?.key ?? ''}#${watchPlaying.kind}:${watchPlaying.id}` : (anchor?.key ?? '');
  const jump = (seconds: number, guard: string) => {
    if (ownSeek) {
      if (guard === seekGuard && anchor && musicControls.seek(seconds)) reanchorNowPlaying(seconds, anchor.key);
    } else seekMedia(seconds, guard);
  };
  const progressBar = progress ? (
    <div className="u-progress">
      <span className="u-t">{formatTime(progress.position)}</span>
      <SeekBar position={progress.position} duration={progress.duration} guard={seekGuard} onSeek={jump} enabled={canSeek} />
      <span className="u-t">{formatTime(progress.duration)}</span>
    </div>
  ) : null;

  // Play on a Spotify session that is not playing: a wall video that plays pauses first, so the two never sound together.
  const playSession = () => {
    const undo = sourceLabel === 'Spotify' && !playing ? beforeSpotify() : undefined;
    // A failed Spotify play brings the paused wall video back.
    void command('media_play_pause').then((ok) => {
      if (!ok && undo) undo();
    });
  };

  // The idle row's own words beside the buttons: Play again, or why play cannot start here.
  const again = fromWall ? (
    ownKnown ? (
      <button type="button" className="u-again" onClick={startOwn}>
        <IconPlayerPlayFilled size={22} aria-hidden="true" />
        {own && own.from === 'watch' && ((own.at && own.at > 5) || ownPlace) ? 'Resume' : 'Play again'}
      </button>
    ) : (
      <div className="u-again-off">{PICK_IN_WATCH}</div>
    )
  ) : watchMatch ? null : idle ? (
    hasSession ? (
      <button type="button" className="u-again" onClick={playSession}>
        <IconPlayerPlayFilled size={22} aria-hidden="true" />
        Play again
      </button>
    ) : (
      <div className="u-again-off">{idle.source ? `Open ${shownSource(idle.source)} to play again` : 'Open the player to play again'}</div>
    )
  ) : quiet ? (
    <div className="u-again-off">Play picks up where you stopped</div>
  ) : null;

  // Next and Previous go through Windows; the wall's own player is told that the owner moved on.
  const move = (cmd: 'media_previous' | 'media_next') => {
    if (watchMatch) playerLink.moved();
    void command(cmd);
  };

  const transport = (
    <div className="u-transport">
      {sm ? <ShuffleButton className="u-rd" size={30} on={sm.shuffle} onToggle={() => spotifyModes.setShuffle(!sm.shuffle)} /> : null}
      {pmShuffle !== null ? <ShuffleButton className="u-rd" size={30} on={pmShuffle} onToggle={() => pcModes.setShuffle(!pmShuffle)} /> : null}
      {wmShuffle !== null ? <ShuffleButton className="u-rd" size={30} on={wmShuffle} onToggle={() => watchPlaying && toggleShuffle(watchPlaying, null, wmShuffle)} /> : null}
      <button type="button" className="u-rd" aria-label="Previous" disabled={quiet || fromWall} onClick={() => move('media_previous')}>
        <IconPlayerSkipBackFilled size={30} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="u-rd big"
        aria-label={playing ? 'Pause' : 'Play'}
        disabled={fromWall ? !ownKnown : quiet && !(idle && hasSession)}
        onClick={() => (fromWall ? startOwn() : playSession())}
      >
        {playing ? <IconPlayerPauseFilled size={40} aria-hidden="true" /> : <IconPlayerPlayFilled size={40} aria-hidden="true" />}
      </button>
      <button type="button" className="u-rd" aria-label="Next" disabled={quiet || fromWall} onClick={() => move('media_next')}>
        <IconPlayerSkipForwardFilled size={30} aria-hidden="true" />
      </button>
      {sm ? <RepeatButton className="u-rd" size={30} mode={sm.repeat} onCycle={() => spotifyModes.setRepeat(nextRepeat(sm.repeat, true))} /> : null}
      {pmRepeat !== null ? <RepeatButton className="u-rd" size={30} mode={pmRepeat} onCycle={() => pcModes.setRepeat(nextRepeat(pmRepeat, true))} /> : null}
      {wm && wmRepeat !== null ? <RepeatButton className="u-rd" size={30} mode={wmRepeat} onCycle={() => watchPlaying && cycleRepeat(watchPlaying, null, wm)} /> : null}
      {progressBar}
      {again}
    </div>
  );

  if (quiet && !idle) {
    return (
      <div ref={setBox} className="u-player quiet" data-state="empty">
        <div className="u-now u-calm">
          <span className="u-k">Quiet</span>
          <div className="u-np u-none">Nothing playing</div>
          <div className="u-artist">Start something in Spotify or YouTube Music and it shows here.</div>
        </div>
        {transport}
      </div>
    );
  }

  if (idle) {
    return (
      <div ref={setBox} className="u-player quiet" data-state="idle">
        <div className="u-now">
          <div className="u-art dim">
            {idle.art ? (
              <img src={idle.art} alt="" onError={() => dropIdleArt(idle.art)} />
            ) : songArt && badSongArt !== songArt ? (
              <img src={songArt} alt="" onError={() => setBadSongArt(songArt)} />
            ) : (
              <IconMusic size={72} stroke={1.25} aria-hidden="true" />
            )}
            <VideoCorner show={hasVideo} />
          </div>
          <div className="u-meta">
            <span className="u-k">{watchMatch ? 'Last played in Watch' : fromWall ? ON_THE_WALL : idle.source ? `Last played on ${shownSource(idle.source)}` : 'Last played'}</span>
            <FitTitle top={64} boxH={68} lh={1.06} className="u-np u-was" {...tip(idle.title)}>
              {idle.title}
            </FitTitle>
            <FitTitle top={32} boxH={39} lh={1.2} className="u-artist" {...tip(idle.artist)}>
              {idle.artist}
            </FitTitle>
            {transport}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div ref={setBox} className="u-player" data-state="playing">
      <div className="u-now">
        <div className="u-art">
          {art ? <img src={art} alt="" onError={rejectArt} /> : <IconMusic size={72} stroke={1.25} aria-hidden="true" />}
          <VideoCorner show={hasVideo} />
        </div>
        <div className="u-meta">
          {sourceLabel ? <span className="u-k u-src">{watchMatch ? 'Playing in Watch' : sourceLabel}</span> : null}
          <FitTitle top={64} boxH={68} lh={1.06} className="u-np" {...tip(info?.title || 'Unknown title')}>
            {info?.title || 'Unknown title'}
          </FitTitle>
          <FitTitle top={32} boxH={39} lh={1.2} className="u-artist" {...tip(info?.artist || info?.album || '')}>
            {info?.artist || info?.album || ''}
          </FitTitle>
          {transport}
        </div>
      </div>
    </div>
  );
}

/**
 * The top player for the wall's own music: kicker "YouTube, on the wall", the title and channel, the picture of the
 * pick, the time bar from the frame's once-a-second report, and previous, play or pause and next that drive the
 * queue (not Windows' media keys), with the queue's shuffle (a list only) and repeat around them while it plays. Stopped or ended with the queue kept it says "Last played on the wall" with
 * "Play again". Autoplay refused: one line and a button to Watch. No volume here: the slider under the clock is the
 * wall's video level.
 */
function MusicPlayer({ music, setBox }: { music: MusicView; setBox: (el: HTMLDivElement | null) => void }) {
  const live = music.state === 'playing' || music.state === 'paused';
  const dur = music.duration ?? 0;
  const pos = Math.min(dur, music.time ?? 0);
  const art = safeThumb(music.thumb);
  const [failed, setFailed] = useState<string | null>(null);
  const showArt = art && failed !== art;
  const toggle = () => (live ? musicControls.togglePause() : playAgain());
  const modes = useQueueModes();
  const bar =
    live && dur > 0 ? (
      <div className="u-progress">
        <span className="u-t">{formatTime(pos)}</span>
        <SeekBar position={pos} duration={dur} guard={music.entry.id} onSeek={(s, g) => g === music.entry.id && musicControls.seek(s)} enabled />
        <span className="u-t">{formatTime(dur)}</span>
      </div>
    ) : null;
  const transport = (
    <div className="u-transport">
      {live && modes.shuffle !== null ? <ShuffleButton className="u-rd" size={30} on={modes.shuffle} onToggle={() => setQueueShuffle(!modes.shuffle)} /> : null}
      <button type="button" className="u-rd" aria-label="Previous" disabled={!live} onClick={queuePrevious}>
        <IconPlayerSkipBackFilled size={30} aria-hidden="true" />
      </button>
      <button type="button" className="u-rd big" aria-label={music.state === 'playing' ? 'Pause' : 'Play'} onClick={toggle}>
        {music.state === 'playing' ? <IconPlayerPauseFilled size={40} aria-hidden="true" /> : <IconPlayerPlayFilled size={40} aria-hidden="true" />}
      </button>
      <button type="button" className="u-rd" aria-label="Next" disabled={!live || !music.hasNext} onClick={queueNext}>
        <IconPlayerSkipForwardFilled size={30} aria-hidden="true" />
      </button>
      {live ? <RepeatButton className="u-rd" size={30} mode={modes.repeat} onCycle={cycleQueueRepeat} /> : null}
      {bar}
      {music.needsClick ? (
        <>
          <span className="u-again-off">{AUTOPLAY_LINE}</span>
          <StartOnWatch />
        </>
      ) : !live ? (
        <button type="button" className="u-again" onClick={playAgain}>
          <IconPlayerPlayFilled size={22} aria-hidden="true" />
          Play again
        </button>
      ) : null}
    </div>
  );
  return (
    <div ref={setBox} className={`u-player${live ? '' : ' quiet'}`} data-state={live ? 'playing' : 'idle'} data-wall-music="true">
      <div className="u-now">
        <div className={`u-art${live ? '' : ' dim'}`}>
          {showArt ? <img src={art} alt="" referrerPolicy="no-referrer" onError={() => setFailed(art)} /> : <IconMusic size={72} stroke={1.25} aria-hidden="true" />}
          {/* The wall's own YouTube pick: shown only while its video is in Watch's frame (playing or paused), where the click lands. */}
          <VideoCorner show={live} />
        </div>
        <div className="u-meta">
          <span className="u-k u-src">{live ? 'YouTube, on the wall' : 'Last played on the wall'}</span>
          <FitTitle top={64} boxH={68} lh={1.06} className={`u-np${live ? '' : ' u-was'}`} {...tip(music.title)}>
            {music.title}
          </FitTitle>
          <FitTitle top={32} boxH={39} lh={1.2} className="u-artist" {...tip(music.channel)}>
            {music.channel}
          </FitTitle>
          {transport}
        </div>
      </div>
    </div>
  );
}
