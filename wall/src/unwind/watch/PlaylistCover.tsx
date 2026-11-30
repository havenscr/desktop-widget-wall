import { useEffect, type ReactNode } from 'react';
import { create } from 'zustand';
import { youtube } from '../../music/youtube';
import { rowThumb } from '../ytmusic/model';
import { readYoutubeStatus, useYoutubeStatus, youtubeReady } from '../ytmusic/status';
import { countText, ownThumb } from './OwnParts';
import { useOwnLists } from './ownLists';

/** What a playlist cover draws: up to four picture addresses (the first videos), and how many videos the list has when that is known. */
export interface CoverData {
  thumbs: string[];
  count: number | null;
  /** True when `count` is only what the first page held (the playlist has more). */
  more?: boolean;
}

/**
 * A playlist's cover. Four pictures or more: a 2 x 2 mosaic of the first four with a 2 px gap. One to three: the first
 * picture alone. None known: the kind's glyph tile. The large view lays an "N videos" badge over the corner; the small
 * view has no room for it (its line says the count). Every picture fills its box absolutely, so a picture of any shape is cropped
 * by object-fit; the box does not clip, so the playing row's ring still shows.
 */
export function PlaylistCover({ data, glyph, badge }: { data: CoverData; glyph: ReactNode; badge: boolean }) {
  const hide = (e: { currentTarget: HTMLImageElement }) => {
    e.currentTarget.style.visibility = 'hidden';
  };
  const text = data.count === null || data.count === 0 ? null : data.more ? `${data.count}+ videos` : countText(data.count);
  return (
    <>
      {data.thumbs.length >= 4 ? (
        <span className="w-thumbpic w-mosaic">
          {data.thumbs.slice(0, 4).map((src, i) => (
            <img key={i} className="w-cell" src={src} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false} onError={hide} />
          ))}
        </span>
      ) : data.thumbs.length > 0 ? (
        <img className="w-thumbpic" src={data.thumbs[0]} alt="" referrerPolicy="no-referrer" loading="lazy" draggable={false} onError={hide} />
      ) : (
        <span className="w-thumbpic tile">{glyph}</span>
      )}
      {badge && text ? <span className="w-len w-cbadge">{text}</span> : null}
    </>
  );
}

/** The cover of one of the owner's own playlists: its first four videos, from the wall's own store. */
export function OwnCoverLead({ id, glyph, badge }: { id: string; glyph: ReactNode; badge: boolean }) {
  const list = useOwnLists((s) => s.lists[id]);
  const items = list?.items ?? [];
  const thumbs = items.slice(0, 4).flatMap((v) => ownThumb.url(v.id) ?? []);
  return <PlaylistCover data={{ thumbs, count: items.length }} glyph={glyph} badge={badge} />;
}

interface YtCovers {
  byId: Record<string, CoverData>;
}
export const useYtCovers = create<YtCovers>(() => ({ byId: {} }));
const reading = new Set<string>();

/**
 * Reads the first page of a YouTube playlist's videos, once per playlist for the session, and only while signed in
 * (each page read costs quota; a failed read is remembered too, so it is never retried in a loop). Signed out, it
 * makes no call at all.
 */
export async function readYtCover(id: string): Promise<void> {
  if (useYtCovers.getState().byId[id] || reading.has(id)) return;
  if (!youtubeReady(useYoutubeStatus.getState())) return;
  reading.add(id);
  let data: CoverData = { thumbs: [], count: null };
  try {
    const page = await youtube.items(id);
    const rows = Array.isArray(page?.items) ? page.items : [];
    data = { thumbs: rows.slice(0, 4).flatMap((v) => rowThumb(v) ?? []), count: rows.length, more: !!page?.next };
  } catch {
    // A failed read leaves the plain tile.
  }
  reading.delete(id);
  useYtCovers.setState((s) => ({ byId: { ...s.byId, [id]: data } }));
}

/** Tests only. */
export function resetYtCovers(): void {
  reading.clear();
  useYtCovers.setState({ byId: {} });
}

/** The cover of a saved YouTube playlist: the plain tile until its first page is read (signed in only). */
export function YtCoverLead({ id, glyph, badge }: { id: string; glyph: ReactNode; badge: boolean }) {
  const ready = useYoutubeStatus(youtubeReady);
  const data = useYtCovers((s) => s.byId[id]);
  useEffect(() => {
    const st = useYoutubeStatus.getState();
    // Nothing is known yet about the sign-in: ask the wall once (a local answer, no call to Google).
    if (!st.status && !st.failed) void readYoutubeStatus();
    else if (ready) void readYtCover(id);
  }, [id, ready]);
  return <PlaylistCover data={data ?? { thumbs: [], count: null }} glyph={glyph} badge={badge} />;
}
