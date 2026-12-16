import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { youtube } from '../../music/youtube';
import { rowThumb, safeThumb } from '../ytmusic/model';
import { readYoutubeStatus, useYoutubeStatus, youtubeReady } from '../ytmusic/status';
import { countText, ownThumb } from './OwnParts';
import { useOwnLists } from './ownLists';
import { artFailed, isStandIn, markArtFailed } from './pinArtModel';
import { LOOK_ICONS, lookCss, type RowLook } from './rowLook';

/** What a playlist cover draws: up to four picture addresses (the first videos), and how many videos the list has when that is known. */
export interface CoverData {
  thumbs: string[];
  count: number | null;
  /** True when `count` is only what the first page held (the playlist has more). */
  more?: boolean;
  /** The read failed: the plain tile shows, and one later successful status read tries again. */
  failed?: boolean;
}

/**
 * A playlist's cover. Four pictures or more: a 2 x 2 mosaic of the first four with a 2 px gap. One to three: the first
 * picture alone. None known: the kind's glyph tile. The large view lays an "N videos" badge over the corner; the small
 * view has no room for it (its line says the count). Every picture fills its box absolutely, so a picture of any shape is cropped
 * by object-fit; the box does not clip, so the playing row's ring still shows.
 */
export function PlaylistCover({ data, glyph, badge }: { data: CoverData; glyph: ReactNode; badge: boolean }) {
  return (
    <>
      {data.thumbs.length >= 4 ? (
        <span className="w-thumbpic w-mosaic">
          {data.thumbs.slice(0, 4).map((src, i) => (
            <CoverImg key={`${i}|${src}`} className="w-cell" src={src} />
          ))}
        </span>
      ) : data.thumbs.length > 0 ? (
        <CoverImg key={data.thumbs[0]} className="w-thumbpic" src={data.thumbs[0]!} />
      ) : (
        <span className="w-thumbpic tile">{glyph}</span>
      )}
      {badge ? <CountBadge data={data} /> : null}
    </>
  );
}

/** The "N videos" badge of the large view ("N+" when only the first page is counted); nothing while the count is not known. */
function CountBadge({ data }: { data: CoverData | undefined }) {
  if (!data?.count) return null;
  return <span className="w-len w-cbadge">{data.more ? `${data.count}+ videos` : countText(data.count)}</span>;
}

/** A square cover in a 16:9 box: the whole picture, centred, never cropped, the sides filled by a dark, blurred copy of it. YouTube's grey stand-in counts as a failure. */
export function SquareCover({ src, onFail }: { src: string; onFail: () => void }) {
  const img = { src, alt: '', referrerPolicy: 'no-referrer', loading: 'lazy', draggable: false } as const;
  return (
    <span className="w-thumbpic w-sqcover">
      <img {...img} className="w-sqfill" aria-hidden="true" />
      <img {...img} className="w-sqart" onError={onFail} onLoad={(e) => (isStandIn(e.currentTarget) ? onFail() : undefined)} />
    </span>
  );
}

/**
 * A playlist's own look in place of its cover: the chosen icon, white, centred on the chosen gradient. It fills the same box as a cover
 * (`w-thumbpic`), so the row, the pin square and the picker's preview share one drawing.
 */
export function LookCover({ look, size = 28, className = 'w-thumbpic' }: { look: RowLook; size?: number; className?: string }) {
  const { Icon } = LOOK_ICONS[look.icon];
  return (
    <span className={`${className} w-look`} data-look={`${look.icon} ${look.bg}`} style={{ background: lookCss(look.bg) }}>
      <Icon size={size} stroke={2} aria-hidden="true" />
    </span>
  );
}

/** One picture. A failure hides it for that address only: the key is the address, so a new good address shows. */
function CoverImg({ src, className }: { src: string; className: string }) {
  const [bad, setBad] = useState(false);
  return <img className={className} style={bad ? { visibility: 'hidden' } : undefined} src={src} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false} onError={() => setBad(true)} />;
}

/** The cover of one of the owner's own playlists: its first four videos, from the wall's own store. */
export function OwnCoverLead({ id, glyph, badge }: { id: string; glyph: ReactNode; badge: boolean }) {
  const list = useOwnLists((s) => s.lists[id]);
  const items = list?.items ?? [];
  // Bad ids are skipped before the four are taken, so later videos fill in.
  const thumbs = items.flatMap((v) => ownThumb.url(v.id) ?? []).slice(0, 4);
  return <PlaylistCover data={{ thumbs, count: items.length }} glyph={glyph} badge={badge} />;
}

interface YtCovers {
  byId: Record<string, CoverData>;
}
export const useYtCovers = create<YtCovers>(() => ({ byId: {} }));

/** At most this many first-page reads at once, so a long list never bursts quota. */
export const MAX_COVER_READS = 2;
/** The status is re-read this often while a cover waits for a sign-in answer (a local bridge call only). */
export const STATUS_RETRY_MS = 60_000;
const STATUS_MIN_GAP_MS = 5000;
/** A page read that has not answered by now counts as failed and frees its place in the queue. */
export const COVER_READ_TIMEOUT_MS = 30_000;

const reading = new Set<string>();
const queued: string[] = [];
const retried = new Set<string>();
let inflight = 0;
/** Bumped whenever the covers are reset (the sign-in ended): an older read's answer is dropped. */
let generation = 0;
let statusRead: Promise<void> | null = null;
let statusAt = -Infinity;

function resetCovers(): void {
  generation++;
  inflight = 0;
  reading.clear();
  queued.length = 0;
  retried.clear();
  useYtCovers.setState({ byId: {} });
}

/** One status read shared by every row (a local answer, no call to Google); a new one waits a few seconds after the last started. */
export function ensureStatus(): Promise<void> {
  if (statusRead) return statusRead;
  if (Date.now() - statusAt < STATUS_MIN_GAP_MS) return Promise.resolve();
  statusAt = Date.now();
  statusRead = readYoutubeStatus().finally(() => {
    statusRead = null;
  });
  return statusRead;
}

async function readOne(id: string, gen: number): Promise<void> {
  let data: CoverData = { thumbs: [], count: null, failed: true };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), COVER_READ_TIMEOUT_MS);
    });
    const page = await Promise.race([youtube.items(id), timeout]);
    const rows = Array.isArray(page?.items) ? page.items : [];
    data = { thumbs: rows.slice(0, 4).flatMap((v) => rowThumb(v) ?? []), count: rows.length, more: !!page?.next };
  } catch {
    // A failed or timed out read leaves the plain tile.
  }
  clearTimeout(timer);
  // The sign-in ended while the read was out: its answer belongs to a session that is gone, and its place in `reading` is not ours to free.
  if (gen !== generation) return;
  reading.delete(id);
  if (youtubeReady(useYoutubeStatus.getState())) useYtCovers.setState((s) => ({ byId: { ...s.byId, [id]: data } }));
}

function pump(): void {
  while (inflight < MAX_COVER_READS && queued.length) {
    const id = queued.shift()!;
    const gen = generation;
    inflight++;
    void readOne(id, gen).finally(() => {
      if (gen !== generation) return;
      inflight--;
      pump();
    });
  }
}

/**
 * Asks for the first page of a YouTube playlist's videos: once per playlist, only while signed in, at most two reads
 * in flight (the rest wait their turn). Signed out, it makes no call at all.
 */
export function readYtCover(id: string): void {
  if (useYtCovers.getState().byId[id] || reading.has(id)) return;
  if (!youtubeReady(useYoutubeStatus.getState())) return;
  reading.add(id);
  queued.push(id);
  pump();
}

// A sign-in that ends (or changes) drops what was read and what waits; a later successful status read gives each failed read one more try.
useYoutubeStatus.subscribe((now, was) => {
  if (youtubeReady(was) && !youtubeReady(now)) {
    resetCovers();
    return;
  }
  if (!youtubeReady(now)) return;
  const byId = useYtCovers.getState().byId;
  const again = Object.keys(byId).filter((id) => byId[id]!.failed && !retried.has(id));
  if (!again.length) return;
  for (const id of again) retried.add(id);
  useYtCovers.setState((s) => ({ byId: Object.fromEntries(Object.entries(s.byId).filter(([id]) => !again.includes(id))) }));
});

/** Tests only. */
export function resetYtCovers(): void {
  resetCovers();
  statusRead = null;
  statusAt = -Infinity;
  waiting = 0;
  if (waitTimer) clearInterval(waitTimer);
  waitTimer = null;
}

// While any cover waits for a sign-in answer, the status is read again once a minute (the Watch card runs no poll of its own); it stops once ready.
let waiting = 0;
let waitTimer: ReturnType<typeof setInterval> | null = null;
function startWaiting(): () => void {
  waiting++;
  if (!waitTimer)
    waitTimer = setInterval(() => {
      if (youtubeReady(useYoutubeStatus.getState())) {
        if (waitTimer) clearInterval(waitTimer);
        waitTimer = null;
      } else void ensureStatus();
    }, STATUS_RETRY_MS);
  return () => {
    waiting--;
    if (waiting <= 0 && waitTimer) {
      clearInterval(waitTimer);
      waitTimer = null;
    }
  };
}

/** True once the element has been on screen (at once where there is no IntersectionObserver, as in jsdom). */
function useSeen(): [boolean, (el: HTMLElement | null) => void] {
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  const io = useRef<IntersectionObserver | null>(null);
  const ref = useCallback(
    (el: HTMLElement | null) => {
      io.current?.disconnect();
      io.current = null;
      if (!el || seen || typeof IntersectionObserver === 'undefined') return;
      io.current = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.current?.disconnect();
        }
      });
      io.current.observe(el);
    },
    [seen],
  );
  useEffect(() => () => io.current?.disconnect(), []);
  return [seen, ref];
}

/**
 * The first-page cover of a YouTube playlist, read once and only after `mark`'s element has been seen (signed in only). One read
 * is shared by every user of an id (`readYtCover`), so a list row and a pin of the same playlist spend the quota once.
 * With `enabled` false nothing is read.
 */
export function useYtCover(id: string, enabled = true): [CoverData | undefined, (el: HTMLElement | null) => void] {
  const ready = useYoutubeStatus(youtubeReady);
  const data = useYtCovers((s) => s.byId[id]);
  const [seen, mark] = useSeen();
  const on = enabled && seen;
  useEffect(() => {
    if (!on) return;
    const st = useYoutubeStatus.getState();
    // Nothing known yet, or the last read failed: ask the wall (one shared read).
    if (!st.status) void ensureStatus();
    else if (ready) readYtCover(id);
  }, [on, id, ready, data]);
  useEffect(() => {
    if (!on || ready) return;
    return startWaiting();
  }, [on, ready]);
  return [data, mark];
}

/**
 * The cover of a saved YouTube playlist. One kept with the list (`cover`, YouTube Music's own lists) is drawn as it is, and its first page
 * is then read only for the large view's count. With none, or once it failed to load (not tried again this session), the mosaic: the plain
 * tile until the row has been seen and its first page is read (signed in only).
 */
export function YtCoverLead({ id, cover, glyph, badge }: { id: string; cover?: string; glyph: ReactNode; badge: boolean }) {
  const [, rerender] = useState(0);
  const art = cover && !artFailed(cover) ? safeThumb(cover) : null;
  const [data, mark] = useYtCover(id, !art || badge);
  return (
    <>
      {art ? (
        <>
          <SquareCover
            key={art}
            src={art}
            onFail={() => {
              markArtFailed(cover!);
              rerender((n) => n + 1);
            }}
          />
          {badge ? <CountBadge data={data} /> : null}
        </>
      ) : (
        <PlaylistCover data={data ?? { thumbs: [], count: null }} glyph={glyph} badge={badge} />
      )}
      <span ref={mark} className="w-covermark" aria-hidden="true" />
    </>
  );
}
