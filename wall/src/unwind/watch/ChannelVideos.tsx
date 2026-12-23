import { useEffect, type RefObject } from 'react';
import { useSignalStore } from '../../signals/store';
import { useYoutubeStatus, youtubeReady } from '../ytmusic/status';
import { compactCount, MORE_AT_PX, rowWords, type YtProblem } from '../ytmusic/model';
import { YtThumb } from '../ytmusic/YtParts';
import { canRead, isCapped, MAX_VIDEOS, readVideos, type ChanVideo, type VideoPages } from './channelBrowse';
import { nameTip } from './nameTip';
import type { ListMode } from './listViewStore';
import { lengthText, ownThumb } from './OwnParts';

const DAY = 86_400;

/** "today", "1 day ago", "5 days ago", "2 weeks ago", "3 months ago", "2 years ago": how long ago an upload went up (`at` in seconds). */
export function uploadAge(at: number, nowMs: number): string {
  const days = Math.floor(Math.max(0, nowMs / 1000 - at) / DAY);
  const n = (v: number, one: string) => `${v} ${one}${v === 1 ? '' : 's'} ago`;
  if (days < 1) return 'today';
  if (days < 7) return n(days, 'day');
  if (days < 30) return n(Math.floor(days / 7), 'week');
  if (days < 365) return n(Math.floor(days / 30), 'month');
  return n(Math.floor(days / 365), 'year');
}

/** "48K views", "1 view"; nothing when the count is not known. */
const viewsText = (n: number | null): string => (n === null ? '' : `${compactCount(n)} ${n === 1 ? 'view' : 'views'}`);

/** A channel's videos in one of the three views. `ageOnly`: the large tiles of the small card have no room for the views. A tap plays. */
export function ChannelVideos({ videos, mode, ageOnly = false, playingId, onPlay }: { videos: readonly ChanVideo[]; mode: ListMode; ageOnly?: boolean; playingId: string | null; onPlay: (v: ChanVideo) => void }) {
  const inCall = useSignalStore((s) => s.call !== null);
  const now = Date.now();
  return (
    <ol className={`wcp-list m-${mode}`}>
      {videos.map((v) => {
        const on = playingId === v.id;
        const wait = inCall && !on;
        const off = v.off ? rowWords(v.off) : null;
        const len = off ?? (v.seconds ? lengthText(v.seconds) : '');
        const age = v.at === null ? '' : uploadAge(v.at, now);
        const meta = [age, mode === 'large' && ageOnly ? '' : viewsText(v.views)].filter(Boolean).join(' · ');
        const words = off ? 'Its owner or YouTube keeps this video off the wall' : wait ? 'Video waits until the call ends' : 'Play on the wall';
        return (
          <li key={v.id} className={`wcp-item${on ? ' on' : ''}`}>
            <button
              type="button"
              className="wcp-play"
              aria-disabled={wait || off !== null || undefined}
              aria-current={on ? 'true' : undefined}
              aria-label={off ? `${v.title}, ${off}` : `Play ${v.title}${[age, len].filter(Boolean).length ? `, ${[age, len].filter(Boolean).join(' · ')}` : ''}`}
              {...nameTip(v.title, words, '.wcp-title')}
              onClick={() => (wait || off ? undefined : onPlay(v))}
            >
              {mode === 'list' ? null : (
                <span className="wcp-pic">
                  <YtThumb src={ownThumb.url(v.id)} className="wcp-thumb" />
                  {mode === 'large' && len ? <span className="wcp-chip">{len}</span> : null}
                </span>
              )}
              <span className="wcp-text">
                <span className="wcp-title">{v.title}</span>
                {meta ? <span className="wcp-meta">{meta}</span> : null}
              </span>
              {mode !== 'large' && len ? <span className="wcp-len">{len}</span> : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Reads a list on: the next page as the last rows come near (looked at on a scroll, and again as each page lands: one that adds nothing to see brings no scroll), and, with `all`, the rest
 * of it one page after another (another order, or words to look for). It stops with the page that asked. Gives the box's scroll handler.
 */
export function useReadOn(box: RefObject<HTMLElement | null>, id: string, listId: string | null, pages: VideoPages | undefined, all: boolean, on = true): () => void {
  const ready = useYoutubeStatus(youtubeReady);
  const more = on && ready && listId !== null && !!pages?.loaded && pages.next !== null && canRead(pages);
  const readNear = () => {
    const el = box.current;
    if (more && listId && el && el.clientHeight > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - MORE_AT_PX) void readVideos(id, listId);
  };
  useEffect(() => {
    if (!more || !listId) return;
    if (all) return void readVideos(id, listId);
    const el = box.current;
    if (!el) return;
    readNear();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(readNear);
    ro.observe(el);
    return () => ro.disconnect();
  }, [more, all, id, listId, pages?.pages, box]);
  return readNear;
}

/** " of 340": the whole a read is part of, never less than what is known and never more than is read of a list. */
const ofTotal = (total: number | null, known: number): string => (total === null ? '' : ` of ${Math.min(MAX_VIDEOS, Math.max(total, known)).toLocaleString('en-US')}`);

/** Whether the videos to show stop at 500: more of the list is there, or it is whole and a newer feed video took the last place. */
const atMost = (pages: VideoPages, known: number): boolean => isCapped(pages) || (pages.loaded && known >= MAX_VIDEOS);

/** The line over the videos while an order or words cover less than everything: how far the read is, or that it stops at 500. `known` is how many videos there are to show. */
export function coverLine(pages: VideoPages | undefined, wanted: boolean, known: number, total: number | null, first = false): string | null {
  if (!wanted || !pages?.loaded) return null;
  if (atMost(pages, known)) return `Of the ${first ? 'first' : 'newest'} ${MAX_VIDEOS}`;
  // Once a longer list is whole the line stays, so the videos under it do not jump.
  if (pages.next === null) return pages.pages > 1 ? `All ${known} videos` : null;
  const read = `${known}${ofTotal(total, known)}`;
  return pages.problem ? `Only ${read} read` : `Reading ${read}`;
}

/**
 * The line over the videos while words narrow them: how many match, and in how much of the list. `known` is how many videos the
 * words went through; `reading` says more of the list can still come. From the first letter to the last there is always a line,
 * so the videos under it stay where they are while it changes. Null only while there is nothing to look through.
 */
export function matchLine(found: number, known: number, pages: VideoPages | undefined, total: number | null, { first = false, reading = true } = {}): string | null {
  if (known === 0) return null;
  const whole = (all: string) => (found === 0 ? `No match in ${all}` : `${found} of ${all}`);
  if (pages && atMost(pages, known)) return whole(`the ${first ? 'first' : 'newest'} ${MAX_VIDEOS}`);
  if (pages?.loaded && pages.next === null) return known === 1 ? (found === 0 ? 'No match in 1 video' : '1 of 1 video') : whole(`all ${known} videos`);
  const got = found === 0 ? 'No match' : `${found} found`;
  if (pages?.loaded) {
    const read = `${known}${ofTotal(total, known)}`;
    return pages.problem ? `${got}, only ${read} read` : `${got}${found === 0 ? ' yet' : ''}, reading ${read}`;
  }
  // Only the feed's newest are known: the uploads are on their way, or cannot be read.
  if (reading && !pages?.problem) return `${got}${found === 0 ? ' yet' : ''}, reading the rest`;
  return whole(known === 1 ? 'the newest video' : `the newest ${known}`);
}

/** Problems that asking again does not help: the sign-in and the setup are Tools' to mend, and a list that is gone is gone. */
const NO_RETRY: readonly YtProblem[] = ['needsSignIn', 'notsetup', 'gone'];

/** A page failed in a way that another try can help. */
export const canRetry = (pages: VideoPages | undefined): boolean => !!pages?.problem && !NO_RETRY.includes(pages.problem);
/** The end of the list after a page that failed, the first one too (the feed's videos show then): what is shown stays, and Retry asks for that page again. */
export function MoreFailed({ id, listId, pages }: { id: string; listId: string; pages: VideoPages | undefined }) {
  if (!canRetry(pages)) return null;
  return (
    <div className="yt-state wcp-end" role="status">
      <span>Could not read more videos.</span>
      <button type="button" className="sp-btn" onClick={() => void readVideos(id, listId, true)}>
        Retry
      </button>
    </div>
  );
}
