import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { IconBrandYoutube, IconCheck, IconPlaylistAdd, IconPlus } from '@tabler/icons-react';
import { create } from 'zustand';
import { quietFocus, tip } from '../../ui/HoverTip';
import { LIBRARY_MENU_OPENED } from './libraryMenuModel';
import { refKey } from './links';
import { ADD_ERRORS, MAX_LABEL, MAX_SAVED } from './saved';
import { MAX_OWN_VIDEOS, ownEntries, useOwnLists, type OwnVideo } from './ownLists';
import { countText, OwnTile } from './OwnParts';
import { PinArtSquare } from './PinArt';
import { displayPins, PIN_PLACES, placeKey, usePins } from './pins';
import { pinSearched, savedKey, videoKey } from './searchPin';
import { useWatchStore } from './store';

/**
 * "Add to a playlist": the round button of the play row and the menu both it and a saved video's list row open.
 * The menu is a `role="menu"` of the playlists made on the wall (a check marks one that holds the video, and a click
 * on it takes the video out again) and a last row that makes a new playlist with this video in it. It takes any
 * `{ id, title?, channel?, seconds? }`, so the YouTube library uses it too (a row of the library, `limit` and `maxRows`).
 * Escape or a click outside closes it and the focus returns to the button. A playlist that is full reads "Full".
 */

export const MENU_WIDTH = 300;
/** The height of one row of the menu, in design pixels. */
export const MENU_ROW = 40;
const STAGE_H = 720;
/** True while a menu is open: the play row's controls do not fade away under it. */
export const useAddMenuOpen = create<{ open: boolean }>(() => ({ open: false }));

interface Place {
  left: number;
  top: number;
  /** With a `ceiling`: the menu fits neither above nor below inside the host, so it hangs past the host's foot (the Watch card grows for it). */
  cramped?: boolean;
}

/**
 * Where the menu goes inside `host` (in the host's own pixels): under the anchor, with its right edge on the host's
 * (`edge: 'host'`) or the anchor's. In a card (`edge: 'anchor'`) it opens upward from the anchor when there is no room below
 * inside the host's lower edge plus 8 px, and it never leaves the 2560 by 720 stage. With `limit` (a box inside the
 * host, such as a list that ends above a player) the lower edge is that box's foot plus 8 px instead. With `ceiling` (a box
 * above the rows, such as the Watch card's search box) an upward menu may not rise past that box's foot plus 8 px: if it
 * would, the menu opens downward after all rather than cover the box, the head above it or its own row, slid up toward
 * the row (never over it) so it ends inside the host where it can. `width` is the menu's own width (the found playlist menu spans the card).
 */
export function place(host: HTMLElement, anchor: HTMLElement, edge: 'host' | 'anchor', height: number, limit?: HTMLElement | null, width = MENU_WIDTH, ceiling?: HTMLElement | null): Place {
  const h = host.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  const scale = host.offsetWidth > 0 && h.width > 0 ? h.width / host.offsetWidth : 1;
  // A positioned child is placed from the host's padding edge, so a host with a border (the Watch card's 1 px) starts that far
  // in. Only a menu with a `limit` (the library's rows, the Watch card's row menu) allows for it and sits exactly 6 px off its
  // anchor; a menu without one sits the border's width lower and to the right of that.
  const [bx, by] = limit ? [host.clientLeft || 0, host.clientTop || 0] : [0, 0];
  const right = edge === 'host' ? host.offsetWidth : (a.right - h.left) / scale - bx;
  const left = Math.max(8, Math.min(right - width, host.offsetWidth - width - 8));
  let top = (a.bottom - h.top) / scale - by + 6;
  if (edge === 'anchor' && height > 0) {
    const foot = limit ? (limit.getBoundingClientRect().bottom - h.top) / scale - by + 8 : host.offsetHeight + 8;
    const up = (a.top - h.top) / scale - by - 6 - height;
    const roof = ceiling ? (ceiling.getBoundingClientRect().bottom - h.top) / scale - by + 8 : -Infinity;
    if (top + height > foot) {
      // Upward when it clears the ceiling; otherwise downward, slid up toward its row (never over it) to end inside the host.
      if (up >= roof) top = up;
      else top = Math.max((a.bottom - h.top) / scale - by, Math.min(top, (host.clientHeight || host.offsetHeight) - height));
    }
    const cramped = !!ceiling && top + height > (host.clientHeight || host.offsetHeight) + 0.5;
    // Whatever the choice, the menu stays inside the stage.
    const stage = host.closest('.stage')?.getBoundingClientRect();
    const hostY = (h.top - (stage?.top ?? 0)) / scale;
    top = Math.max(0, 8 - hostY, Math.min(top, STAGE_H - 8 - hostY - height));
    if (cramped) return { left, top, cramped };
  }
  return { left: edge === 'host' ? host.offsetWidth - width : left, top };
}

/**
 * The tick list of a Watch card row: beside the card, on its left, level with the row, so the row and its dots stay in view while tags are
 * ticked. It ends inside the card where it fits, and never leaves the stage. `cramped` when the card is shorter than the list.
 */
export function placeBeside(host: HTMLElement, anchor: HTMLElement, height: number, width: number): Place {
  const h = host.getBoundingClientRect();
  const scale = host.offsetWidth > 0 && h.width > 0 ? h.width / host.offsetWidth : 1;
  const tall = host.clientHeight || host.offsetHeight;
  const hostY = (h.top - (host.closest('.stage')?.getBoundingClientRect().top ?? 0)) / scale;
  const level = (anchor.getBoundingClientRect().top - h.top) / scale;
  const top = Math.max(8 - hostY, Math.min(Math.max(0, Math.min(level, tall - height)), STAGE_H - 8 - hostY - height));
  return { left: -(width + 12), top, cramped: height > tall + 0.5 };
}

export function AddMenu({
  video,
  anchor,
  host,
  edge = 'anchor',
  limit,
  maxRows,
  pinTiles,
  onClose,
}: {
  video: OwnVideo;
  anchor: HTMLElement;
  host: HTMLElement;
  edge?: 'host' | 'anchor';
  /** A box inside the host whose foot the menu must stay above (it opens upward instead). */
  limit?: HTMLElement | null;
  /** At most this many playlist rows show; more scroll inside the list (the menu then always fits above or below a row). */
  maxRows?: number;
  /** A section at the top: Pin 1, 2 and 3 as tiles, each pinning this video (and saving it in the Watch list). Only the search rows set it. */
  pinTiles?: boolean;
  onClose: () => void;
}) {
  const saved = useWatchStore((s) => s.saved);
  const lists = useOwnLists((s) => s.lists);
  const places = usePins((s) => s.places);
  const shownPins = displayPins(places, saved);
  const videoPinKey = videoKey(video.id);
  const entries = ownEntries(saved);
  const full = saved.length >= MAX_SAVED;
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('My playlist');
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState<Place | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  // An error line adds about 30 px: a menu with a `limit` is placed again when it shows or goes.
  useLayoutEffect(() => setAt(place(host, anchor, edge, menu.current?.offsetHeight ?? 0, limit)), [host, anchor, edge, limit, entries.length, adding, limit ? error : null]);
  useEffect(() => {
    useAddMenuOpen.setState({ open: true });
    return () => useAddMenuOpen.setState({ open: false });
  }, []);
  // The first row takes the focus when it opens.
  useEffect(() => {
    if (!at) return;
    quietFocus();
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at === null]);
  useEffect(() => {
    if (adding) {
      field.current?.focus();
      field.current?.select();
    }
  }, [adding]);
  // A click outside closes it; the click itself goes on to what it hit.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target instanceof Node ? e.target : null;
      if (t && (menu.current?.contains(t) || anchor.contains(t))) return;
      onClose();
      // As with Escape, the focus goes back to the button (a click on another control then takes it from there).
      quietFocus();
      anchor.focus();
    };
    document.addEventListener('pointerdown', down, true);
    // A library menu opening (by the keyboard, which has no press) closes this one; focus goes to that menu, not back here.
    document.addEventListener(LIBRARY_MENU_OPENED, onClose);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener(LIBRARY_MENU_OPENED, onClose);
    };
  }, [anchor, onClose]);

  const close = (back: boolean) => {
    onClose();
    if (back) {
      quietFocus();
      anchor.focus();
    }
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Enter' && document.activeElement instanceof HTMLElement && document.activeElement.getAttribute('role') === 'menuitem') {
      // Enter picks the focused row (the key's own press, not left to a click).
      e.preventDefault();
      document.activeElement.click();
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('w-pin-tile')) {
      const tiles = [...(menu.current?.querySelectorAll<HTMLElement>('.w-pin-tile') ?? [])];
      e.preventDefault();
      const i = tiles.indexOf(document.activeElement);
      tiles[(i + (e.key === 'ArrowRight' ? 1 : tiles.length - 1)) % tiles.length]?.focus();
    } else if (e.key === 'Tab') close(false);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
      if (!all.length) return;
      e.preventDefault();
      // The pin tiles are one stop going down and up: Down leaves them for the first row, Up from the first row comes back to the tile it left.
      const here = document.activeElement as HTMLElement;
      const onTile = here.classList.contains('w-pin-tile');
      const tiles = all.filter((t) => t.classList.contains('w-pin-tile'));
      const items = all.filter((t) => !t.classList.contains('w-pin-tile') || (onTile ? t === here : t === (tiles.find((x) => x.dataset.last === '1') ?? tiles[0])));
      if (onTile) tiles.forEach((t) => (t.dataset.last = t === here ? '1' : ''));
      const i = items.indexOf(here);
      const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length : i) - 1;
      items[next]?.focus();
    }
  };

  const pick = (id: string, label: string) => {
    const list = lists[id];
    const own = useOwnLists.getState();
    if (list?.items.some((i) => i.id === video.id)) own.removeVideo(id, video.id);
    else {
      const refused = own.addVideo(id, video);
      if (refused) setError(`${label}: ${refused}`);
    }
  };
  // The plain choice: the video by itself in the Watch list, with its real title when this menu knows it.
  const aloneKey = savedKey(video.id) ?? refKey({ kind: 'video', id: video.id });
  const alone = saved.some((i) => refKey(i) === aloneKey);
  const pickAlone = () => {
    const st = useWatchStore.getState();
    if (alone) {
      // Only out of the Watch list: a video playing right now keeps playing.
      st.unsave(aloneKey);
      return;
    }
    const refused = st.addRef({ kind: 'video', id: video.id }, false, { seconds: video.seconds, views: video.views ?? undefined, uploaded: video.published });
    if (refused) setError(`Watch list: ${refused}`);
    else if (video.title) st.fillLabel(aloneKey, video.title);
  };
  const pickTile = (index: number) => {
    const refused = pinSearched(index, video);
    if (refused) setError(refused);
    else close(true);
  };
  const make = () => {
    const made = useOwnLists.getState().create(name, video);
    if (!made.ok) {
      setError(made.error);
      return;
    }
    close(true);
  };

  const style = at ? { left: at.left, top: at.top, width: MENU_WIDTH } : { left: 0, top: 0, width: MENU_WIDTH, visibility: 'hidden' as const };
  return createPortal(
    <div ref={menu} className="w-pop" role="menu" aria-label="Add this video to a playlist" style={style} onKeyDown={onKey}>
      {pinTiles ? (
        <>
          <div className="w-pop-k">Pin to the left</div>
          <div className="w-pin-tiles">
            {Array.from({ length: PIN_PLACES }, (_, i) => {
              const shown = shownPins[i];
              const here = [videoPinKey, `live:${video.id}`].includes(placeKey(places[i]) ?? '');
              const tipText = here ? `Already in Pin ${i + 1}` : shown ? `Pin ${i + 1}: replaces ${shown.name}` : `Pin ${i + 1} is empty`;
              return (
                <button
                  key={i}
                  type="button"
                  role="menuitem"
                  className={`w-pin-tile${here ? ' here' : ''}${!here && !shown ? ' empty' : ''}`}
                  aria-disabled={here || undefined}
                  aria-label={tipText}
                  {...tip(tipText)}
                  onClick={() => (here ? undefined : pickTile(i))}
                >
                  {shown ? <PinArtSquare shown={shown} badge={false} /> : <i className="w-pin-blank" aria-hidden="true"><IconPlus size={20} /></i>}
                  {here ? <IconCheck size={18} aria-hidden="true" className="w-pin-check" /> : null}
                  <span>Pin {i + 1}</span>
                </button>
              );
            })}
          </div>
          <div className="w-pop-sep" role="separator" />
          <div className="w-pop-k">Add this video to</div>
        </>
      ) : (
        <div className="w-pop-k">Add this video to</div>
      )}
      <div className={`w-pop-rows${limit ? ' limited' : ''}`} style={maxRows ? { maxHeight: maxRows * MENU_ROW } : undefined}>
        {entries.map((e) => {
          const list = lists[e.id];
          const count = list?.items.length ?? 0;
          const has = !!list?.items.some((i) => i.id === video.id);
          const isFull = !has && count >= MAX_OWN_VIDEOS;
          return (
            <button
              key={e.id}
              type="button"
              role="menuitem"
              className={`w-pop-row${has ? ' has' : ''}${isFull ? ' full' : ''}`}
              aria-disabled={isFull || undefined}
              {...tip(isFull ? `This playlist is full (${MAX_OWN_VIDEOS})` : has ? `Take this video out of ${e.label}` : `Add this video to ${e.label}`)}
              onClick={() => (isFull ? undefined : pick(e.id, e.label))}
            >
              <OwnTile size={26} />
              <span className="u-ell">{e.label}</span>
              {has ? <IconCheck size={18} aria-hidden="true" className="w-pop-check" /> : null}
              <em aria-hidden="true">{isFull ? 'Full' : count}</em>
              <span className="w-vh">, {countText(count).toLowerCase()}</span>
            </button>
          );
        })}
        <button
          type="button"
          role="menuitem"
          className={`w-pop-row${alone ? ' has' : ''}${!alone && full ? ' full' : ''}`}
          aria-disabled={(!alone && full) || undefined}
          {...tip(alone ? 'Take this video out of the Watch list' : full ? ADD_ERRORS.full : 'Save this video in the Watch list, not in a playlist')}
          onClick={() => (!alone && full ? undefined : pickAlone())}
        >
          <IconBrandYoutube size={26} aria-hidden="true" />
          <span className="u-ell">Save to Watch list</span>
          {alone ? <IconCheck size={18} aria-hidden="true" className="w-pop-check" /> : null}
        </button>
      </div>
      {adding ? (
        <form
          className="w-pop-new"
          onSubmit={(e) => {
            e.preventDefault();
            make();
          }}
        >
          <input
            ref={field}
            className="w-name-in"
            value={name}
            maxLength={MAX_LABEL}
            aria-label="Name for the new playlist"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setAdding(false);
                setError(null);
              }
            }}
          />
          <button type="submit" className="w-mini" aria-label="Make the playlist" {...tip('Make the playlist with this video in it')}>
            <IconCheck size={20} aria-hidden="true" />
          </button>
        </form>
      ) : (
        <button
          type="button"
          role="menuitem"
          className="w-pop-row dim"
          aria-disabled={full || undefined}
          {...tip(full ? ADD_ERRORS.full : 'Make a playlist with this video in it')}
          onClick={() => (full ? undefined : setAdding(true))}
        >
          <i className="w-pop-plus">
            <IconPlus size={16} aria-hidden="true" />
          </i>
          <span className="u-ell">New playlist</span>
        </button>
      )}
      {error ? (
        <div className="w-err" role="alert">
          {error}
        </div>
      ) : null}
    </div>,
    host,
  );
}

/** The round button of the play row that opens the menu for the video in the frame. */
export function AddToPlaylistButton({ video }: { video: OwnVideo }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  // The menu is a child of the left block (not of the control row): its right edge is the block's.
  useLayoutEffect(() => setHost(btn.current?.closest<HTMLElement>('.w-now') ?? null), []);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`rd w-addpl${open ? ' lit' : ''}`}
        aria-label="Add to a playlist"
        aria-haspopup="menu"
        aria-expanded={open}
        {...tip('Add to a playlist')}
        onClick={() => setOpen((o) => !o)}
      >
        <IconPlaylistAdd size={20} aria-hidden="true" />
      </button>
      {open && host && btn.current ? <AddMenu video={video} anchor={btn.current} host={host} edge="host" onClose={() => setOpen(false)} /> : null}
    </>
  );
}
