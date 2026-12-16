import { useEffect, useRef, useState } from 'react';
import { IconArrowLeft, IconArrowsShuffle, IconBrandYoutube, IconPlayerPlayFilled, IconPlaylistAdd, IconRefresh } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { openInBrowser, openMusicList } from '../watch/openInBrowser';
import { PinButton } from '../watch/PinButton';
import { useWatchStore } from '../watch/store';
import { MAX_PAGES, MUSIC_KICKER, PAGE_SIZE, nearEnd, readTime, songsLine, videosLine } from './model';
import { keepFirstSongCover, kindOf, markWeb } from './musicLists';
import { FULL_QUEUE_LINE, MAX_QUEUED, listIsOn, playAll, playFrom, queueList, queueable, queuedAfter, queuedState, useQueueActive, useYtQueue, type QueueFrom } from './queue';
import { backName, closePlaylist, loadList, refreshSongs, retryList, useYtLibrary } from './store';
import { RowSkeletons, YtEmpty, YtRows, YtState, YtThumb } from './YtParts';

/**
 * A playlist opened: Back, its picture, kicker, name and count, one real Refresh (it reads this
 * playlist from YouTube again) and its videos as rows, read 50 at a time as the list scrolls. Play and
 * Shuffle start the wall's queue (see `queue.ts`) from the first playable row or in a random order; a row
 * starts it from that row. At rest it is the header row of Spotify's songs view with Play, Shuffle and
 * Refresh at its right (when it was last read is in Refresh's hover card); tall, a left column of 248 (Play
 * and Shuffle under the facts, then Refresh and the time it was last read) and the rows on the right.
 * Escape goes back (the card's own Escape leaves a `.sp-songs` view alone).
 */
export function YtSongs({ tall }: { tall: boolean }) {
  const opened = useYtLibrary((s) => s.opened);
  const songs = useYtLibrary((s) => s.songs);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // An open library menu or chooser takes this Escape; the playlist closes on the next one.
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.u-lib-menu')) closePlaylist();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const failed = useYtQueue((s) => s.failed);
  const [openFailed, setOpenFailed] = useState(false);
  const failTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (failTimer.current !== null) clearTimeout(failTimer.current);
  }, []);
  const segs = useYtQueue((s) => s.segments);
  const qEntries = useYtQueue((s) => s.entries);
  const qSeg = useYtQueue((s) => s.seg);
  const qFrom = useYtQueue((s) => s.from);
  const qReadTo = useYtQueue((s) => s.readTo);
  const qPos = useYtQueue((s) => s.pos);
  const qActive = useQueueActive();
  const qEnded = useWatchStore((s) => s.report.ended);
  // A Music list keeps its first song's picture as its cover when YouTube gave the list none; one that answers
  // `not found` is one the wall cannot read (a personal mix): its tile opens it in YouTube Music from now on.
  const firstSong = songs.items.find((v) => v.playable === 'yes')?.id;
  useEffect(() => {
    if (opened?.music && firstSong) keepFirstSongCover(opened.id, firstSong);
  }, [opened?.music, opened?.id, firstSong]);
  const gone = songs.problem === 'gone';
  useEffect(() => {
    if (opened?.music && gone) markWeb(opened.id);
  }, [opened?.music, opened?.id, gone]);
  if (!opened) return null;
  const list: QueueFrom = { list: 'songs', playlistId: opened.id };
  const music = !!opened.music;
  const backTo = backName(music, useYtLibrary.getState().tab);
  const qNow = { entries: qEntries, segments: segs, seg: qSeg, from: qFrom, pos: qPos, failed, readTo: qReadTo };
  const inQueue = queuedState(qNow, list, listIsOn(qNow, qActive, qEnded));
  const full = !inQueue && queuedAfter({ entries: qEntries, segments: segs, seg: qSeg }).length >= MAX_QUEUED;
  const readable = songs.items.some((v) => queueable(v, failed));
  const NONE = 'None of these videos plays outside YouTube';
  const capped = !!songs.next && songs.pages >= MAX_PAGES;
  const first = songs.items.length === 0;
  // With no rows yet (the first page still loading) the button waits, so `queueList` never answers 'none' from here.
  const queueTip = inQueue ? 'Already in Up next' : full ? FULL_QUEUE_LINE : readable ? 'Play this list after what is in Up next' : first && songs.loading ? 'Waiting for the songs' : NONE;
  const queueOff = !!inQueue || full || !readable;
  const queueBtn = (
    <button
      type="button"
      className={`sp-btn plain big yt-queue${tall ? '' : ' icon'}`}
      aria-label={inQueue ? 'Queued' : 'Queue'}
      aria-disabled={queueOff}
      data-disabled={queueOff ? '' : undefined}
      {...tip(queueTip)}
      onClick={() => {
        if (queueOff) return;
        queueList(songs.items, list, { title: opened.title, thumb: opened.thumb, count: opened.count || null, next: songs.next, pages: songs.pages });
      }}
    >
      <IconPlaylistAdd size={tall ? 20 : 18} aria-hidden="true" />
      {tall ? (inQueue ? 'Queued' : 'Queue') : null}
    </button>
  );
  const queueRow = tall ? <span className="yt-queuerow">{queueBtn}</span> : null;
  return (
    <div className={`sp-songs yt-songs${tall ? ' tall' : ''}`}>
      <div className="sp-shead">
        <span className="sp-backrow">
          <button type="button" className="sp-back" aria-label={`Back to ${backTo}`} title={`Back to ${backTo} (Escape)`} onClick={closePlaylist}>
            <IconArrowLeft size={20} stroke={2} aria-hidden="true" />
          </button>
          {tall ? (
            <button type="button" className="sp-backlabel" title={`Back to ${backTo}`} onClick={closePlaylist}>
              {backTo}
            </button>
          ) : null}
        </span>
        <YtThumb src={opened.thumb} className={`yt-songthumb${music ? ' square' : ''}`} />
        <span className="sp-text">
          <span className="sp-kick">{music ? MUSIC_KICKER[kindOf(opened.id)] : 'Playlist'}</span>
          <span className="sp-name">{opened.title}</span>
          <span className="sp-line">{music ? songsLine(opened.count) : videosLine(opened.count)}</span>
        </span>
        <span className="yt-shactions">
          <span className="yt-playbtns">
            <button type="button" className="sp-btn fill big yt-playall" aria-disabled={!readable} data-disabled={readable ? undefined : ''} {...tip(readable ? 'Play this playlist on the wall, sound only' : NONE)} onClick={() => readable && playAll(songs.items, false, list)}>
              <IconPlayerPlayFilled size={18} aria-hidden="true" />
              Play
            </button>
            <button type="button" className="sp-btn plain big yt-shuffle" aria-disabled={!readable} data-disabled={readable ? undefined : ''} {...tip(readable ? 'Play it in a random order' : NONE)} onClick={() => readable && playAll(songs.items, true, list)}>
              <IconArrowsShuffle size={18} aria-hidden="true" />
              Shuffle
            </button>
            {tall ? null : queueBtn}
            <PinButton
              entry={{ kind: 'playlist', id: opened.id, name: opened.title, art: opened.thumb ?? undefined }}
              name={opened.title}
              className="sp-btn plain big yt-pin"
              // An icon at rest too: with Queue beside Shuffle, a worded Pin left the name under 120 px.
              icon
              cannotLine="This playlist cannot be pinned."
            />
          </span>
          {queueRow}
          <span className="yt-refreshrow">
            <button
              type="button"
              className="u-rd sm yt-refresh"
              aria-label="Refresh"
              disabled={songs.loading}
              {...tip(!songs.readAt ? 'Reads this playlist from YouTube again' : `Reads this playlist from YouTube again. Last read at ${readTime(songs.readAt)}`)}
              onClick={refreshSongs}
            >
              <IconRefresh size={22} stroke={1.8} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="u-rd sm yt-openyt"
              aria-label={music ? 'Open in YouTube Music' : 'Open in YouTube'}
              {...tip(openFailed ? 'Could not open the browser' : music ? 'Open in YouTube Music' : 'Open in YouTube')}
              onClick={() => {
                setOpenFailed(false);
                // The id passes the same check as everywhere (`validRef`) before the wall asks for the link; the default browser opens it.
                void (music ? openMusicList(opened.id) : openInBrowser({ kind: 'playlist', id: opened.id })).then((ok) => {
                  if (!ok) {
                    setOpenFailed(true);
                    if (failTimer.current !== null) clearTimeout(failTimer.current);
                    failTimer.current = setTimeout(() => setOpenFailed(false), 5000);
                  }
                });
              }}
            >
              <IconBrandYoutube size={22} stroke={1.8} aria-hidden="true" />
            </button>
          </span>
        </span>
      </div>
      <div
        className="yt-scroll yt-rowscroll"
        tabIndex={0}
        role="region"
        aria-label={`Videos in ${opened.title}`}
        onScroll={(e) => {
          if (songs.next && !songs.loading && !songs.problem && nearEnd(e)) void loadList('songs', true);
        }}
      >
        {songs.problem && first ? (
          <YtState problem={songs.problem} onRetry={() => void loadList('songs')} onBack={closePlaylist} />
        ) : !songs.loaded && first ? (
          <RowSkeletons count={9} />
        ) : songs.loaded && first && !songs.loading ? (
          <YtEmpty text="No videos in this playlist." />
        ) : first ? (
          <RowSkeletons count={9} />
        ) : (
          <YtRows
            items={songs.items}
            list={list}
            onPlay={(i) => playFrom(songs.items, i, list)}
            foot={
              songs.problem ? (
                <YtState problem={songs.problem} onRetry={() => retryList('songs')} onBack={closePlaylist} />
              ) : capped ? (
                <div className="yt-cap">Showing the first {(MAX_PAGES * PAGE_SIZE).toLocaleString('en-US')}</div>
              ) : null
            }
          />
        )}
      </div>
    </div>
  );
}
