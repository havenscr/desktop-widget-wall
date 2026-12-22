import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { IconCheck, IconExternalLink, IconList, IconPin, IconPlus } from '@tabler/icons-react';
import { quietFocus, tip } from '../../ui/HoverTip';
import { place, useAddMenuOpen } from './AddToPlaylist';
import { LIBRARY_MENU_OPENED } from './libraryMenuModel';
import { refKey, validId } from './links';
import { openInBrowser } from './openInBrowser';
import { PinArtSquare } from './PinArt';
import { displayPins, PIN_PLACES, usePins } from './pins';
import { cleanText, MAX_LABEL } from './saved';
import { PINNED_ONLY, pinRef, savePlaylist, savedRefKey } from './searchPin';
import { useWatchStore } from './store';

/**
 * The menu of a found playlist (a tile in the search results, a tile of a channel page's Playlists tab), opened by its plus:
 * Save to Watch list (a check when it is in; a tap then takes it out), Pin under the clock (the first empty pin; with all
 * three taken it asks which to replace; a check when pinned, a tap then unpins) and Open in Firefox. A `role="menu"` drawn
 * in the card, as wide as the card less 8 px each side, under the plus or above it when there is no room below `limit`.
 * No YouTube read: nothing here spends quota. Escape or a click outside closes it and the focus goes back to the plus.
 */

/** The playlist the menu is for: its id, title and picture as the results or the channel page hold them. */
export interface FoundList {
  id: string;
  title: string;
  thumb?: string | null;
}

/** The space the menu leaves on each side inside the card. */
const SIDE = 8;
/** The width of the Watch card: in the wider Library the menu keeps the size it has there. */
const CARD_W = 540;

export function PlaylistMenu({ list, anchor, host, limit, onClose }: { list: FoundList; anchor: HTMLElement; host: HTMLElement; limit?: HTMLElement | null; onClose: () => void }) {
  const ref = { kind: 'playlist' as const, id: list.id };
  const key = refKey(ref);
  const title = cleanText(list.title, MAX_LABEL);
  const saved = useWatchStore((s) => s.saved);
  const places = usePins((s) => s.places);
  const shown = displayPins(places, saved);
  const isSaved = saved.some((i) => refKey(i) === key);
  // Pinned as the saved item or as a library pin (both have the same key), read from what the pins draw: a stored key whose
  // saved item is gone draws nothing, so it is not a pin.
  const pinnedIn = shown.findIndex((s) => s?.key === key);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A pin that went through as a library pin only (the Watch list is full): said as a status, not an error.
  const [notice, setNotice] = useState<string | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const width = Math.max(0, Math.min(CARD_W, host.offsetWidth) - 2 * SIDE);

  useLayoutEffect(() => {
    const height = menu.current?.offsetHeight ?? 0;
    const inScroll = place(host, anchor, 'anchor', height, limit, width);
    // The place chooser or an error line can make the menu taller than the room above or below the plus inside the scroll,
    // and the menu then lands over the plus: it may use the whole card's height (over the search row) instead.
    const h = host.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const scale = host.offsetWidth > 0 && h.width > 0 ? h.width / host.offsetWidth : 1;
    const over = inScroll.top < (a.bottom - h.top) / scale && inScroll.top + height > (a.top - h.top) / scale;
    setAt(limit && height > 0 && over ? place(host, anchor, 'anchor', height, null, width) : inScroll);
  }, [host, anchor, limit, width, choosing, error, notice]);
  useEffect(() => {
    useAddMenuOpen.setState({ open: true });
    return () => useAddMenuOpen.setState({ open: false });
  }, []);
  // The first row takes the focus when it opens; the first pin tile when the place chooser opens; the Pin row when the chooser
  // closes (a pick or Escape).
  const wasChoosing = useRef(false);
  useEffect(() => {
    if (!at) return;
    quietFocus();
    const back = wasChoosing.current && !choosing;
    wasChoosing.current = choosing;
    menu.current?.querySelector<HTMLElement>(choosing ? '.w-pin-tile' : back ? '.wpm-row:nth-of-type(2)' : '[role="menuitem"]')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at === null, choosing]);
  // A click outside closes it; the click itself goes on to what it hit.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target instanceof Node ? e.target : null;
      if (t && (menu.current?.contains(t) || anchor.contains(t))) return;
      onClose();
      quietFocus();
      anchor.focus();
    };
    document.addEventListener('pointerdown', down, true);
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
    const here = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (choosing) setChoosing(false);
      else close(true);
    } else if (e.key === 'Tab') close(false);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && here?.classList.contains('w-pin-tile'))) {
      const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
      if (!items.length || !here) return;
      e.preventDefault();
      const i = items.indexOf(here);
      const down = e.key === 'ArrowDown' || e.key === 'ArrowRight';
      items[down ? (i + 1) % items.length : (i <= 0 ? items.length : i) - 1]?.focus();
    }
  };

  // Every value is checked again before it is written: a playlist id in the Watch list's shape, the title as display text only.
  const good = validId('playlist', list.id);
  const save = () => {
    setError(null);
    setNotice(null);
    if (!good) return;
    const had = savedRefKey(ref);
    if (had) {
      // A pin of the saved item would draw nothing once it is gone: it goes too, so no stale key is left behind.
      const spot = usePins.getState().places.findIndex((p) => p === had);
      if (spot >= 0) usePins.getState().unpin(spot);
      useWatchStore.getState().unsave(had);
      return;
    }
    const refused = savePlaylist(list.id, title, list.thumb);
    if (refused) setError(refused);
  };
  const pinAt = (index: number) => {
    setError(null);
    if (!good) return;
    setNotice(null);
    const refused = pinRef(index, ref, title, list.thumb, () => savePlaylist(list.id, title, list.thumb));
    // A pin that went through, as a saved item or as a library pin only, keeps the menu open on its check ("In Pin N").
    setChoosing(false);
    if (refused === null) return;
    if (refused.endsWith(PINNED_ONLY)) setNotice(refused);
    else setError(refused);
  };
  const pin = () => {
    setError(null);
    setNotice(null);
    if (!good) return;
    if (pinnedIn >= 0) {
      usePins.getState().unpin(pinnedIn);
      return;
    }
    const free = shown.findIndex((s) => s === null);
    if (free >= 0) pinAt(free);
    else setChoosing(true);
  };
  const open = async () => {
    setError(null);
    setNotice(null);
    if (await openInBrowser(ref)) close(true);
    else setError('Could not open the browser');
  };

  const style = at ? { left: at.left, top: at.top, width } : { left: 0, top: 0, width, visibility: 'hidden' as const };
  return createPortal(
    <div ref={menu} className="w-pop wpm" role="menu" aria-label={`Save or pin the playlist ${title}`} style={style} onKeyDown={onKey}>
      <button type="button" role="menuitem" className={`wpm-row${isSaved ? ' has' : ''}`} {...tip(isSaved ? 'Take this playlist out of the Watch list' : 'Save this playlist in the Watch list')} onClick={save}>
        <IconList size={22} aria-hidden="true" className="wpm-ic" />
        <span className="wpm-text">
          <b>Save to Watch list</b>
          <span>{isSaved ? 'In the Watch list. Tap again to take it out.' : 'The whole playlist, one row. Keeps up when the channel adds videos.'}</span>
        </span>
        {isSaved ? <IconCheck size={20} aria-hidden="true" className="w-pop-check" /> : null}
      </button>
      <button type="button" role="menuitem" className={`wpm-row${pinnedIn >= 0 ? ' has' : ''}`} aria-expanded={choosing || undefined} {...tip(pinnedIn >= 0 ? `Take it out of Pin ${pinnedIn + 1}` : 'Pin this playlist under the clock')} onClick={pin}>
        <IconPin size={22} aria-hidden="true" className="wpm-ic" />
        <span className="wpm-text">
          <b>Pin under the clock</b>
          <span>{pinnedIn >= 0 ? `In Pin ${pinnedIn + 1}. Tap again to unpin.` : choosing ? 'All three pins are taken. Pick one to replace.' : 'One tap to play it from any screen.'}</span>
        </span>
        {pinnedIn >= 0 ? <IconCheck size={20} aria-hidden="true" className="w-pop-check" /> : null}
      </button>
      {choosing ? (
        <div className="w-pin-tiles wpm-tiles">
          {Array.from({ length: PIN_PLACES }, (_, i) => {
            const s = shown[i];
            const tipText = s ? `Pin ${i + 1}: replaces ${s.name}` : `Pin ${i + 1} is empty`;
            return (
              <button key={i} type="button" role="menuitem" className={`w-pin-tile${s ? '' : ' empty'}`} aria-label={tipText} {...tip(tipText)} onClick={() => pinAt(i)}>
                {s ? <PinArtSquare shown={s} badge={false} /> : <i className="w-pin-blank" aria-hidden="true"><IconPlus size={20} /></i>}
                <span>Pin {i + 1}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      <div className="w-pop-sep" role="separator" />
      <button type="button" role="menuitem" className="wpm-row" {...tip('Opens the playlist on YouTube in your web browser')} onClick={() => void open()}>
        <IconExternalLink size={22} aria-hidden="true" className="wpm-ic" />
        <span className="wpm-text">
          <b>Open in Firefox</b>
          <span>The playlist page on YouTube.</span>
        </span>
      </button>
      {error ? (
        <div className="w-err" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="wpm-note" role="status">
          {notice}
        </div>
      ) : null}
    </div>,
    host,
  );
}
