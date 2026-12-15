import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { IconBrandTwitch, IconBrandYoutube, IconBroadcast, IconCheck, IconArrowsMaximize, IconPencil, IconPlaylist, IconPlaylistAdd, IconPlus, IconSearch, IconX } from '@tabler/icons-react';
import { useSkyKeepClear } from '../../horizon/sky';
import { CLICKABLE } from '../../ribbon/DayLip';
import { overlayOwnsPointer } from '../../ribbon/DrawerScrim';
import { tip } from '../../ui/HoverTip';
import { useSignalStore } from '../../signals/store';
import { defaultLabel, kindName, parseLink, refKey, type WatchKind, type WatchRef } from './links';
import { ADD_ERRORS, MAX_LABEL, MAX_SAVED, type SavedItem } from './saved';
import { useWatchStore } from './store';
import { AddMenu } from './AddToPlaylist';
import { OwnEditor } from './OwnEditor';
import { OwnFollow } from './OwnFollow';
import { RowMenu } from './RowMenu';
import { TagField } from './TagField';
import { linkText } from './rowMenuModel';
import { openInBrowser } from './openInBrowser';
import { PASTE_ERROR_MS } from './ownShared';
import { countText, DeleteAsk, OwnTile, savedVideo } from './OwnParts';
import { askDetails } from './ownDetails';
import { noteLive, useLiveNow } from './liveNow';
import { readYoutubeStatus, useYoutubeStatus, youtubeReady } from '../ytmusic/status';
import { useToolsStore } from '../../tools/store';
import { useOwnLists } from './ownLists';
import { CARD_COLLAPSE_MS, useListGrow } from './useListGrow';
import { restBridge, restZone, useWatchRest } from './rest';
import { playOwn, setFollow, useOwnView, type OwnView } from './ownPlay';
import { closeHistory, closeWatchSearch, isLinkText, openHistory, resetWatchSearch, runWatchSearch, useWatchSearch, wordsProblem } from './searchStore';
import { HistoryPanel } from './HistoryPanel';
import { WatchResults } from './WatchSearch';
import { ChannelPage } from './ChannelPage';
import { GroupHeader } from './GroupHeader';
import { ListChips } from './ListChips';
import { ALL_CHIP, chipCounts, chipExists, countLine, filterItems, groupItems, rowDate, rowName, sortItems, wordsOf, type GroupBy } from './listView';
import { useListView, type ListMode } from './listViewStore';
import { ModeSwitch } from './ModeSwitch';
import { useNow } from './useNow';
import { RowLead, RowText, RowWhen, viewFor } from './ListRows';
import { LookPicker } from './LookPicker';
import { WatchLibrary } from './WatchLibrary';
import { ChannelRow } from './ChannelRow';
import { newestAtFor, useChannelRefresh, useChannelStore } from './channelStore';

export { PASTE_ERROR_MS };
/** How long the offer of a second choice (the playlist a pasted video link also names) stays under the field. */
export const OFFER_MS = 20_000;

/** What a bare-page click never means: fields, menus, dialogs, hover detail cards, controls with a role, and the overlay scrim. */
const NOT_BARE =
  'input, textarea, select, label, [contenteditable="true"], [role="menu"], [role="menuitem"], [role="dialog"], [role="tooltip"], [role="slider"], [role="switch"], [role="tab"], [role="option"], [role="listbox"], .w-pop, .watt-menu, .yt-dcard, .hover-tip, .drawer-scrim';
/** A press and release further apart than this is a drag, not a click. */
const DRAG_PX = 8;

export function KindIcon({ kind, size = 22 }: { kind: WatchKind; size?: number }) {
  switch (kind) {
    case 'twitch':
      return <IconBrandTwitch size={size} aria-hidden="true" />;
    case 'live':
      return <IconBroadcast size={size} aria-hidden="true" />;
    case 'playlist':
      return <IconPlaylist size={size} aria-hidden="true" />;
    case 'own':
      return <OwnTile size={26} />;
    default:
      return <IconBrandYoutube size={size} aria-hidden="true" />;
  }
}

export function NameField({ item, onDone }: { item: SavedItem; onDone?: () => void }) {
  const [text, setText] = useState(item.label);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const key = refKey(item);
  // `onDone` is for a host that keeps its own rename state (the library); the card's own field is driven by the store's `editing`.
  const done = () => {
    useWatchStore.getState().rename(key, text);
    onDone?.();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      done();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (onDone) onDone();
      else useWatchStore.getState().setEditing(null);
    }
  };
  return (
    <div className="w-row editing">
      <span className="w-kind" title={kindName(item.kind)}>
        <KindIcon kind={item.kind} />
      </span>
      <input
        ref={ref}
        className="w-name-in"
        value={text}
        maxLength={MAX_LABEL}
        aria-label={`Name for this ${kindName(item.kind).toLowerCase()}`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
      />
      <button type="button" className="w-mini" title="Save the name" aria-label="Save the name" onClick={done}>
        <IconCheck size={20} aria-hidden="true" />
      </button>
    </div>
  );
}

/** The row of "Edit link": the item's address in a field; Enter saves it, Escape keeps the old one, a refused link shows its reason under the row. */
export function LinkField({ item, onDone }: { item: SavedItem; onDone: (key: string) => void }) {
  const [text, setText] = useState(linkText(item));
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const done = () => {
    const at = useWatchStore.getState().saved.findIndex((i) => refKey(i) === refKey(item));
    const refused = useWatchStore.getState().relink(refKey(item), text);
    if (refused) setError(refused);
    else {
      const now = useWatchStore.getState().saved[at];
      onDone(now ? refKey(now) : refKey(item));
    }
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      done();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onDone(refKey(item));
    }
  };
  return (
    <div className="w-link-row">
      <div className="w-row editing">
        <span className="w-kind" title={kindName(item.kind)}>
          <KindIcon kind={item.kind} />
        </span>
        <input
          ref={ref}
          className="w-name-in"
          value={text}
          maxLength={4096}
          spellCheck={false}
          autoComplete="off"
          aria-label={`Link for ${item.label}`}
          aria-invalid={error ? true : undefined}
          onChange={(e) => (setText(e.target.value), setError(null))}
          onKeyDown={onKey}
        />
        <button type="button" className="w-mini" title="Save the link" aria-label="Save the link" onClick={done}>
          <IconCheck size={20} aria-hidden="true" />
        </button>
      </div>
      {error ? (
        <div className="w-err" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}

/**
 * True while the list has rows below what shows (so it can fade at the bottom); read on
 * scroll, on resize and whenever the rows change.
 */
function useMoreBelow(count: number) {
  const ref = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  const check = useCallback(() => {
    const el = ref.current;
    setMore(!!el && el.scrollHeight - el.scrollTop - el.clientHeight > 2);
  }, []);
  useEffect(() => {
    check();
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [check, count]);
  return { ref, more, check };
}

/** The draft row of a new playlist: its tile and a name field holding "My playlist", selected. Enter makes it; Escape drops it. */
function DraftRow({ onDone, onError }: { onDone: () => void; onError: (line: string) => void }) {
  const [text, setText] = useState('My playlist');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const make = () => {
    const made = useOwnLists.getState().create(text);
    if (!made.ok) {
      onError(made.error);
      onDone();
      return;
    }
    onDone();
    useOwnLists.getState().setOpen(made.id);
  };
  return (
    <div className="w-row editing own-draft">
      <span className="w-kind">
        <OwnTile size={26} />
      </span>
      <input
        ref={ref}
        className="w-name-in"
        value={text}
        maxLength={MAX_LABEL}
        aria-label="Name for the new playlist"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            make();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onDone();
          }
        }}
      />
      <button type="button" className="w-mini cy" title="Make the playlist" aria-label="Make the playlist" onClick={make}>
        <IconCheck size={20} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * The list view of the Watch card: the saved list and one field, "Paste a YouTube or Twitch link". A row plays on
 * click; its pencil renames it and its cross removes it (32 px targets, each with a tooltip). A playlist the owner
 * made shows its tile and its count, and plays from its first video; a connected YouTube playlist shows the word
 * "YouTube". Empty, it explains itself and the field fills the card; past the rows that fit, the list scrolls.
 */
function WatchList({ empty, draft, setDraft, host, own, expanded, grownNow, onGrow, onMenuHold }: { empty: boolean; draft: boolean; setDraft: (on: boolean) => void; host: HTMLElement | null; own: OwnView | null; expanded: boolean; grownNow: boolean; onGrow: () => void; onMenuHold: (on: boolean) => void }) {
  const saved = useWatchStore((s) => s.saved);
  const lists = useOwnLists((s) => s.lists);
  const playing = useWatchStore((s) => s.playing);
  const editing = useWatchStore((s) => s.editing);
  const inCall = useSignalStore((s) => s.call !== null);
  const page = useWatchSearch((s) => s.page);
  const searching = useWatchSearch((s) => s.open);
  const recent = useWatchSearch((s) => s.history) && !searching && !page;
  const historyTab = useWatchSearch((s) => s.historyTab);
  const resetNonce = useWatchSearch((s) => s.resetNonce);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  // The look popover of a playlist or own playlist row, opened by its pencil.
  const [looking, setLooking] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  // The open popover's own close: a second press on its pencil closes it like Done (the typed name kept).
  const lookCloser = useRef<(() => void) | null>(null);
  // The row menu (right-click or Shift+F10), and the row whose link is being edited.
  const [rowMenu, setRowMenu] = useState<{ key: string; anchor: HTMLElement; byKeyboard: boolean } | null>(null);
  // A row menu open keeps a grown card grown (one grown for the menu too), so the menu never hangs past a shrinking foot.
  // Only while its item is still saved: an item removed elsewhere (another card, a sync) closes its menu and lets the hold go.
  const menuLive = rowMenu !== null && saved.some((i) => refKey(i) === rowMenu.key);
  // Where the open menu's row sits in the list, so that when its item vanishes the focus can go to the row that takes its place.
  const menuAt = useRef(0);
  const menuLost = useRef(false);
  const menuFocused = useRef(false);
  useEffect(() => {
    if (!rowMenu) return;
    // The focus is the menu's, or back on the menu's own row (a click on it, a Shift+Tab): either goes down with the item. Kept from the last `focusin`, since a removed row sends none and leaves the body.
    const mine = (t: EventTarget | null) => t instanceof Element && (t.closest('.w-rowmenu') !== null || rowMenu.anchor.contains(t));
    menuFocused.current = mine(document.activeElement);
    const seen = (e: FocusEvent) => {
      menuFocused.current = mine(e.target);
    };
    document.addEventListener('focusin', seen);
    return () => document.removeEventListener('focusin', seen);
  }, [rowMenu]);
  useEffect(() => {
    if (rowMenu && menuLive) {
      menuAt.current = Math.max(0, [...(list.ref.current?.querySelectorAll('.w-row') ?? [])].indexOf(rowMenu.anchor));
    }
    if (rowMenu && !menuLive) {
      // Only when the focus was in the menu or on its row (`menuFocused`): it went down with it; a menu opened by the pointer with the focus elsewhere is left alone.
      menuLost.current = menuFocused.current;
      setRowMenu(null);
    }
  }, [rowMenu, menuLive, saved]);
  // The item under the menu vanished: the menu left with it and so did the focus. It goes to the row now in its place (the last
  // row when it was the last), else the search box, so the card keeps the keyboard.
  useEffect(() => {
    if (rowMenu || !menuLost.current) return;
    menuLost.current = false;
    const rows = [...(list.ref.current?.querySelectorAll<HTMLElement>('.w-row') ?? [])];
    const row = rows[Math.min(menuAt.current, rows.length - 1)];
    quietFocus(row?.querySelector<HTMLElement>('.w-play') ?? fieldRef.current);
  }, [rowMenu]);
  useEffect(() => onMenuHold(menuLive), [menuLive, onMenuHold]);
  const [linking, setLinking] = useState<string | null>(null);
  const [tagging, setTagging] = useState<string | null>(null);
  // The playlist a pasted video link also names, offered once (`known`: the video was in the list already); kept here, never saved.
  const [offer, setOffer] = useState<{ ref: WatchRef; known: boolean } | null>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  // Focus the wall moves to the box itself (after a save) does not open the play history; a person's focus or click does.
  const quiet = useRef(false);
  const quietFocus = (el: HTMLElement | null | undefined) => {
    quiet.current = true;
    el?.focus();
    quiet.current = false;
  };
  // The Library (the wide view) and the button that opened it: Escape and its close button give the focus back there.
  const [libOpen, setLibOpen] = useState(false);
  const openLib = useRef<HTMLButtonElement>(null);
  const backToOpen = useRef(false);
  const closeLibrary = () => {
    // The focus goes back in the effect below, once the library (and the inert it put on the card) is gone.
    backToOpen.current = true;
    setLibOpen(false);
  };
  useEffect(() => {
    if (!backToOpen.current || libOpen) return;
    // The card may have shrunk meanwhile: focus in the field grows it again, and the button takes the focus when it is back.
    if (openLib.current) {
      backToOpen.current = false;
      openLib.current.focus();
    } else quietFocus(fieldRef.current);
  });
  // Keyboard focus that moves on to something outside the card ends the play history panel (a click outside ends it already, below).
  useEffect(() => {
    if (!recent || !host) return;
    const out = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && !host.contains(e.relatedTarget) && !(e.relatedTarget instanceof Element && e.relatedTarget.closest('.u-lib-menu'))) closeHistory();
    };
    host.addEventListener('focusout', out);
    return () => host.removeEventListener('focusout', out);
  }, [recent, host]);
  // The card is in use while its field has text, a name is being typed, the new playlist form or a question or a menu is open: it never rests then.
  const lookingItem = looking ? (saved.find((i) => refKey(i) === looking.key) ?? null) : null;
  const held = text.trim() !== '' || editing !== null || draft || asking !== null || menu !== null || looking !== null || rowMenu !== null || linking !== null || tagging !== null || searching || recent || page !== null || libOpen;
  useEffect(() => {
    useWatchRest.setState({ cardHeld: held });
    // A field that went away with the focus in it sends no blur: the card's focus hold is let go when it was the last thing holding it.
    if (!held && !(host && document.activeElement && host.contains(document.activeElement))) restBridge.current?.focus('card', false);
    return () => useWatchRest.setState({ cardHeld: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);
  const errTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const offerTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(errTimer.current);
      clearTimeout(offerTimer.current);
    },
    [],
  );
  const dropOffer = () => {
    clearTimeout(offerTimer.current);
    setOffer(null);
  };
  const showError = (line: string) => {
    setError(line);
    clearTimeout(errTimer.current);
    errTimer.current = setTimeout(() => setError(null), PASTE_ERROR_MS);
  };
  const playingKey = playing ? refKey(playing) : null;
  // The chip and sort in force, and the words typed in the field (a link is never a filter). A chip whose items are all gone means All.
  const view = useListView();
  const live = useLiveNow((s) => s.ids);
  const now = useNow();
  // The chosen view shows while the card is grown and while it shrinks back (`expanded`); at rest the card is always the plain list.
  const mode = viewFor(expanded, view.mode);
  // Focus that was on the view switch when it went away (the card shrank, or search took its place) lands on the first row or the field, never on the page.
  const switchHeld = useRef(false);
  useLayoutEffect(() => {
    if (!switchHeld.current || document.querySelector('.w-modes')) return;
    switchHeld.current = false;
    const a = document.activeElement;
    if (a && a !== document.body) return;
    quietFocus(document.querySelector<HTMLElement>('.w-list .w-play') ?? fieldRef.current);
  });
  const counts = useMemo(() => chipCounts(saved), [saved]);
  const chip = chipExists(counts, view.chip) ? view.chip : ALL_CHIP;
  useEffect(() => {
    // A chip that fell back to All is forgotten, so a tag made again later does not quietly filter the list.
    if (view.chip !== chip) view.setChip(chip);
  }, [view, chip]);
  const filterText = isLinkText(text) ? '' : text;
  const channelFeeds = useChannelStore((s) => s.feeds);
  const channelShorts = useChannelStore((s) => s.shorts);
  const newestAt = useMemo(() => newestAtFor({ feeds: channelFeeds, shorts: channelShorts }), [channelFeeds, channelShorts]);
  const shown = useMemo(() => sortItems(filterItems(saved, chip, filterText, editing ?? tagging), view.sort, live, newestAt), [saved, chip, filterText, editing, tagging, view.sort, live, newestAt]);
  const narrowed = chip !== ALL_CHIP || wordsOf(filterText).length > 0;
  // Groups fold the grown card's rows (in memory only: a folded group opens again with the page).
  const grouping = expanded ? view.group : 'none';
  // A view or grouping chosen at rest only shows while the card is grown, so choosing one grows the card now.
  const chooseMode = (m: ListMode) => (view.setMode(m), onGrow());
  const chooseGroup = (g: GroupBy) => (view.setGroup(g), onGrow());
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const toggleFold = (id: string) => setFolded((was) => (was.has(id) ? new Set([...was].filter((x) => x !== id)) : new Set([...was, id])));
  const entries = useMemo(() => {
    const seen = new Set<string>();
    const out: ({ head: true; ukey: string; id: string; name: string; count: number } | { head: false; ukey: string; item: SavedItem; dup: boolean })[] = [];
    for (const g of groupItems(shown, grouping, lists)) {
      const fold = `${grouping}|${g.id}`;
      if (grouping !== 'none') out.push({ head: true, ukey: `head|${fold}`, id: fold, name: g.name, count: g.items.length });
      if (grouping !== 'none' && folded.has(fold)) continue;
      for (const item of g.items) {
        const key = refKey(item);
        out.push({ head: false, ukey: `${g.id}|${key}`, item, dup: seen.has(key) });
        seen.add(key);
      }
    }
    return out;
  }, [shown, grouping, lists, folded]);
  const list = useMoreBelow(entries.length + (draft ? 1 : 0));
  useEffect(() => {
    // A new view of the list starts at its top.
    if (list.ref.current) list.ref.current.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chip, view.sort, view.group, filterText]);
  // Back on the watch list (a reset, Escape, the way back): the search box is empty. A reset also scrolls the list to its top.
  const wasSearching = useRef(searching);
  useEffect(() => {
    if (wasSearching.current && !searching) setText('');
    wasSearching.current = searching;
  }, [searching]);
  useEffect(() => {
    setText('');
    setError(null);
    if (list.ref.current) list.ref.current.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetNonce]);
  // While results show, a click (press and release, the same pointer, both on bare page outside the card) ends the search.
  // Hover alone never does; anything that acts on a click, hover detail cards, other overlays and their scrims keep their own clicks.
  useEffect(() => {
    if (!(searching || recent) || !host) return;
    let armed: { id: number; x: number; y: number } | null = null;
    const bare = (t: EventTarget | null) =>
      t instanceof Element &&
      !overlayOwnsPointer() &&
      !host.contains(t) &&
      !t.closest(`${CLICKABLE}, ${NOT_BARE}`);
    const down = (e: PointerEvent) => {
      if (armed) return; // a second touch while one is held never arms or moves the first
      if (e.button === 0 && e.isPrimary !== false && bare(e.target)) armed = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const up = (e: PointerEvent) => {
      if (!armed || e.pointerId !== armed.id) return;
      const a = armed;
      armed = null;
      if (e.button !== 0 || !bare(e.target)) return;
      if (Math.hypot(e.clientX - a.x, e.clientY - a.y) > DRAG_PX) return;
      resetWatchSearch();
    };
    const cancel = (e: PointerEvent) => {
      if (armed && e.pointerId === armed.id) armed = null;
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', cancel, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', cancel, true);
    };
  }, [searching, recent, host]);
  const st = useWatchStore.getState();
  // Another row's click drops a draft that was never made.
  const other = () => {
    if (draft) setDraft(false);
    if (asking) setAsking(null);
  };

  const alreadySaved = (ref: WatchRef) => useWatchStore.getState().saved.some((i) => refKey(i) === refKey(ref));
  const showOffer = (ref: WatchRef, known: boolean) => {
    setOffer({ ref, known });
    offerTimer.current = setTimeout(() => setOffer(null), OFFER_MS);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // Words search YouTube; a link is saved to the list.
    if (!isLinkText(text)) {
      if (text.trim()) {
        dropOffer();
        const problem = wordsProblem(text);
        if (problem) {
          showError(problem);
          return;
        }
        setError(null);
        void runWatchSearch(text);
      }
      return;
    }
    const parsed = parseLink(text);
    // A pasted @name is looked up first (signed in only); the refusal line says so when signed out.
    if (!parsed.ok && parsed.handle) {
      clearTimeout(errTimer.current);
      dropOffer();
      const handle = parsed.handle;
      void st.addHandle(handle).then((refused) => {
        if (refused) return showError(refused);
        setError(null);
        setText('');
        closeWatchSearch();
      });
      return;
    }
    const refused = st.addLink(text);
    clearTimeout(errTimer.current);
    dropOffer();
    if (refused) {
      showError(refused);
      // A video already in the list can still bring a playlist that is not: the refusal stays as it is, the offer follows it.
      if (refused === ADD_ERRORS.dup && parsed.ok && parsed.alsoList && !alreadySaved(parsed.alsoList)) showOffer(parsed.alsoList, true);
    } else {
      setError(null);
      setText('');
      closeWatchSearch();
      if (parsed.ok && parsed.alsoList && !alreadySaved(parsed.alsoList)) showOffer(parsed.alsoList, false);
    }
  };

  const savePlaylist = () => {
    if (!offer) return;
    // The video's name field, if still open, stays open: only the list changes.
    const refused = st.addRef(offer.ref, false);
    dropOffer();
    if (refused) showError(refused);
    // The button goes with the offer: the focus moves on to the paste field rather than falling to the page.
    quietFocus(fieldRef.current);
  };

  const words = text.trim() !== '' && !isLinkText(text);
  // Closing the history panel from inside it (Escape on a row, the Watch list button) puts the focus back in the box, which opens nothing.
  const closeHistoryToField = () => {
    quietFocus(fieldRef.current);
    closeHistory();
  };
  // A past search run again from the Searched tab: its words fill the box and the search runs (the entry moves to the top).
  const searchAgain = (again: string) => {
    dropOffer();
    setError(null);
    setText(again);
    // The row goes with the panel: the focus moves to the box (which opens nothing), as when Enter searched from there.
    quietFocus(fieldRef.current);
    void runWatchSearch(again);
  };
  const field = (
    // Keyed so the box keeps its identity (and its focus) when the card swaps between the list, the history panel and the results.
    // It sits right under the card head in every view, so opening the history or the results never moves it; the card grows only downward.
    <form key="field" className="w-field" onSubmit={submit}>
      <span className="w-fieldbox">
      <IconSearch size={20} stroke={1.8} aria-hidden="true" className="w-fieldicon" />
      <input
        ref={fieldRef}
        className="w-paste"
        value={text}
        placeholder="Search YouTube, or paste any link"
        aria-label="Search or paste a link"
        spellCheck={false}
        autoComplete="off"
        maxLength={4096}
        // The empty box offers the play history; typing hands over to the normal search.
        onFocus={() => !quiet.current && text === '' && openHistory()}
        onClick={() => text === '' && openHistory()}
        onChange={(e) => {
          setText(e.target.value);
          dropOffer();
          if (e.target.value.trim() === '') closeWatchSearch();
          // On the Searched tab the panel stays and narrows to the past searches with these words; a link (or Played) closes it, as before.
          if (!(recent && historyTab === 'searched' && !isLinkText(e.target.value))) closeHistory();
        }}
        onKeyDown={(e) => {
          // Down opens the history from the empty box, and from an open panel goes into its first row (on Searched, also while words are typed).
          if (e.key === 'ArrowDown' && !searching && (text === '' || (recent && historyTab === 'searched'))) {
            e.preventDefault();
            if (recent) document.querySelector<HTMLElement>('.wh button.wh-play, .wh button.whs-play')?.focus();
            else openHistory();
            return;
          }
          if (e.key === 'Escape' && (searching || recent)) {
            e.preventDefault();
            e.stopPropagation();
            closeWatchSearch();
            closeHistory();
          }
        }}
      />
      </span>
      <button type="submit" className="w-add" disabled={!text.trim()} title={words ? 'Search YouTube for these words (uses one of the day\'s searches)' : 'Save this link to the list'}>
        {words ? 'Search' : 'Save'}
      </button>
    </form>
  );
  const errLine = error ? (
    <div className="w-err" role="alert">
      {error}
    </div>
  ) : null;

  const offerLine = offer ? (
    <div className="w-offer" role="status">
      <span>{offer.known ? 'The link also names a playlist.' : 'Saved the video. The link also names a playlist.'}</span>
      <button type="button" {...tip('Adds that YouTube playlist to the list as its own entry')} onClick={savePlaylist}>
        Save the playlist too
      </button>
    </div>
  ) : null;

  const full = saved.length >= MAX_SAVED;
  const newButton = (labelled: boolean) => (
    // The head is the same at rest and grown: the button is the plus alone, named for screen readers and the tip (the empty card, which never grows, spells it out).
    <button
      type="button"
      className={`w-new${labelled ? '' : ' icon'}`}
      aria-label="New playlist"
      disabled={full}
      {...tip(full ? ADD_ERRORS.full : 'Make a playlist of your own on this wall')}
      onClick={() => {
        setAsking(null);
        setDraft(true);
      }}
    >
      <IconPlus size={16} aria-hidden="true" />
      {labelled ? 'New playlist' : null}
    </button>
  );

  if (page) {
    return (
      <>
        <div className="u-card-head">
          <span className="u-k">Watch list</span>
        </div>
        {field}
        {errLine}
        <ChannelPage key={page.id} page={page} />
      </>
    );
  }

  if (searching) {
    return (
      <>
        <div className="u-card-head">
          <span className="u-k">Watch list</span>
        </div>
        {field}
        {errLine}
        <WatchResults host={host} />
      </>
    );
  }

  if (recent) {
    return (
      <>
        <div className="u-card-head">
          <span className="u-k">Watch list</span>
        </div>
        {field}
        {errLine}
        <HistoryPanel onClose={closeHistoryToField} typed={words ? text : ''} onSearch={searchAgain} />
      </>
    );
  }

  if (empty) {
    return (
      <>
        <div className="u-card-head">
          <span className="u-k">Watch list</span>
          {newButton(true)}
        </div>
        {field}
        {errLine}
        {offerLine}
        <p className="w-explain">Save the videos, playlists, live streams and Twitch channels you watch here. They stay on this wall; one click plays them in the sky.</p>
      </>
    );
  }

  const openRowMenu = (e: { currentTarget: HTMLElement; preventDefault: () => void }, key: string, byKeyboard: boolean) => {
    e.preventDefault();
    other();
    setMenu(null);
    setRowMenu({ key, anchor: e.currentTarget, byKeyboard });
  };
  // Tags saved or left: focus goes back to the row; a row the new tags filtered out is gone, so it goes to the active chip, else the paste field.
  const tagDone = (next: string) => {
    setTagging(null);
    setTimeout(() => {
      const row = document.querySelector<HTMLElement>(`.w-list li[data-key="${next}"] .w-play`);
      quietFocus(row ?? document.querySelector<HTMLElement>('.w-chips .w-chip.on') ?? fieldRef.current);
    }, 0);
  };
  const rowMenuItem = rowMenu ? saved.find((i) => refKey(i) === rowMenu.key) : undefined;
  const menuItem = menu ? saved.find((i) => refKey(i) === menu.key) : undefined;
  return (
    <>
      <div className="u-card-head">
        <span className="u-k">Watch list</span>
        <span className="u-xs" title={`At most ${MAX_SAVED}`}>
          {countLine(shown.length, saved.length, narrowed)}
        </span>
        {newButton(false)}
        <ModeSwitch mode={view.mode} onMode={chooseMode} onHold={(held) => (switchHeld.current = held)} />
        <button ref={openLib} type="button" className="w-openlib" aria-label="Open the library" aria-haspopup="dialog" aria-expanded={libOpen} {...tip('Open the library: the whole list on a wide panel')} onClick={() => setLibOpen(true)}>
          <IconArrowsMaximize size={18} aria-hidden="true" />
        </button>
      </div>
      {field}
      {errLine}
      {offerLine}
      {saved.length > 0 ? <ListChips counts={counts} chip={chip} sort={view.sort} onChip={view.setChip} onSort={view.setSort} group={view.group} onGroup={chooseGroup} expanded={grownNow} onMore={onGrow} /> : null}
      <ul className={`w-list${list.more ? ' more' : ''}${mode === 'list' ? '' : ` m-${mode}`}`} ref={list.ref} onScroll={list.check}>
        {draft ? (
          <li key="draft">
            <DraftRow onDone={() => setDraft(false)} onError={showError} />
          </li>
        ) : null}
        {shown.length === 0 && !draft ? (
          <li className="w-none" role="status">
            {wordsOf(filterText).length > 0 ? 'Nothing in the list matches those words.' : 'Nothing saved under this chip.'}
          </li>
        ) : null}
        {entries.map((entry) => {
          if (entry.head)
            return (
              <li key={entry.ukey} className="w-gli">
                <GroupHeader name={entry.name} count={entry.count} open={!folded.has(entry.id)} onToggle={() => toggleFold(entry.id)} />
              </li>
            );
          const item = entry.item;
          const key = refKey(item);
          const rowKey = entry.ukey;
          // An item in two groups opens its name, tag or link field once, in its first place.
          if (entry.dup && (editing === key || tagging === key || linking === key || asking === key)) return null;
          if (editing === key)
            return (
              <li key={rowKey}>
                <NameField item={item} />
              </li>
            );
          if (tagging === key)
            return (
              <li key={rowKey} data-key={key}>
                <TagField item={item} icon={<KindIcon kind={item.kind} />} onDone={tagDone} />
              </li>
            );
          if (item.kind === 'own') {
            const count = lists[item.id]?.items.length ?? 0;
            const here = own !== null && own.listId === item.id;
            if (asking === key)
              return (
                <li key={rowKey}>
                  <div className="w-row">
                    <DeleteAsk name={item.label} count={count} onDelete={() => (setAsking(null), useOwnLists.getState().deleteList(item.id))} onKeep={() => setAsking(null)} />
                  </div>
                </li>
              );
            return (
              <li key={rowKey} data-key={key} className="w-item">
                <div
                  className={`w-row own-row${here ? ' on' : ''}`}
                  onContextMenu={(e) => openRowMenu(e, key, false)}
                  onKeyDown={(e) => {
                    if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') openRowMenu(e, key, true);
                  }}
                >
                  <button
                    type="button"
                    className="w-play"
                    disabled={inCall && !here}
                    title={inCall && !here ? 'Video waits until the call ends' : here ? `${item.label} is playing. Show it.` : count === 0 ? 'Empty: click to add videos' : `Play ${item.label} (your playlist)`}
                    aria-pressed={here}
                    aria-label={rowName(item, view.sort, now, live)}
                    onClick={() => {
                      other();
                      if (here) setFollow(true);
                      else if (count === 0) useOwnLists.getState().setOpen(item.id);
                      else playOwn(item.id);
                    }}
                  >
                    <RowLead item={item} mode={mode} glyph={<KindIcon kind="own" />} tipProps={tip(kindName('own'))} />
                    <RowText item={item} mode={mode} sub={countText(count)} when={rowDate(item, view.sort, now, mode === 'list', live)}>
                      {item.label}
                    </RowText>
                    <TagPills tags={item.tags} label={item.label} mode={mode} />
                    <RowWhen when={rowDate(item, view.sort, now, true, live)} mode={mode} />
                    {here ? (
                      <span className="own-pill" title={`Video ${own!.place} of ${own!.count}`}>
                        {own!.place} of {own!.count}
                      </span>
                    ) : mode === 'list' ? (
                      <span className="w-count">{countText(count)}</span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    className="w-mini"
                    title={`Name, icon and colour of ${item.label}`}
                    aria-label={`Edit ${item.label}`}
                    aria-haspopup="dialog"
                    aria-expanded={looking?.key === key}
                    onClick={(e) => {
                      other();
                      const anchor = e.currentTarget;
                      if (looking?.key === key) return lookCloser.current ? lookCloser.current() : setLooking(null);
                      setLooking({ key, anchor });
                    }}
                  >
                    <IconPencil size={18} aria-hidden="true" />
                  </button>
                  <button type="button" className="w-mini" title={`Delete ${item.label}`} aria-label={`Delete ${item.label}`} onClick={() => (other(), setAsking(key))}>
                    <IconX size={18} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          }
          if (linking === key)
            return (
              <li key={rowKey} data-key={key}>
                <LinkField item={item} onDone={(next) => (setLinking(null), setTimeout(() => document.querySelector<HTMLElement>(`.w-list li[data-key="${next}"] .w-play`)?.focus(), 0))} />
              </li>
            );
          if (item.kind === 'channel')
            return (
              <ChannelRow
                key={rowKey}
                rowKey={key}
                item={item}
                mode={mode}
                now={now}
                inCall={inCall}
                playingId={playing?.kind === 'video' ? playing.id : null}
                tags={<TagPills tags={item.tags} label={item.label} mode={mode} />}
                onBefore={other}
                onMenu={(e, byKeyboard) => openRowMenu(e, key, byKeyboard)}
                onRename={() => st.setEditing(key)}
                onRemove={() => st.remove(key)}
              />
            );
          const on = playingKey === key;
          return (
            <li key={rowKey} data-key={key} className="w-item">
              <div
                className={`w-row${on ? ' on' : ''}`}
                onContextMenu={(e) => openRowMenu(e, key, false)}
                onKeyDown={(e) => {
                  if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') openRowMenu(e, key, true);
                }}
              >
                <button
                  type="button"
                  className="w-play"
                  disabled={inCall && !on}
                  title={inCall && !on ? 'Video waits until the call ends' : on ? `${item.label} is on` : `Play ${item.label} (${kindName(item.kind).toLowerCase()})`}
                  aria-pressed={on}
                  aria-label={rowName(item, view.sort, now, live)}
                  onClick={() => (other(), on ? undefined : st.play(item))}
                >
                  <RowLead item={item} mode={mode} glyph={<KindIcon kind={item.kind} />} tipProps={tip(kindName(item.kind))} />
                  <RowText item={item} mode={mode} when={rowDate(item, view.sort, now, mode === 'list', live)}>
                    {item.label}
                  </RowText>
                  <TagPills tags={item.tags} label={item.label} mode={mode} />
                  <RowWhen when={rowDate(item, view.sort, now, true, live)} mode={mode} />
                  {item.kind === 'playlist' && mode === 'list' && !rowDate(item, view.sort, now, true, live) ? <span className="w-count">YouTube</span> : null}
                  {on ? <span className="w-on">On</span> : null}
                </button>
                {item.kind === 'video' ? (
                  <button
                    type="button"
                    className="w-mini w-addrow"
                    aria-label={`Add ${item.label} to a playlist`}
                    aria-haspopup="menu"
                    aria-expanded={menu?.key === key}
                    title="Add to a playlist"
                    onClick={(e) => {
                      other();
                      const anchor = e.currentTarget;
                      setMenu(menu?.key === key ? null : { key, anchor });
                    }}
                  >
                    <IconPlaylistAdd size={18} aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="w-mini"
                  title={item.kind === 'playlist' ? `Name, icon and colour of ${item.label}` : `Rename ${item.label}`}
                  aria-label={item.kind === 'playlist' ? `Edit ${item.label}` : `Rename ${item.label}`}
                  aria-haspopup={item.kind === 'playlist' ? 'dialog' : undefined}
                  aria-expanded={item.kind === 'playlist' ? looking?.key === key : undefined}
                  onClick={(e) => {
                    other();
                    if (item.kind !== 'playlist') return st.setEditing(key);
                    const anchor = e.currentTarget;
                    if (looking?.key === key) return lookCloser.current ? lookCloser.current() : setLooking(null);
                    setLooking({ key, anchor });
                  }}
                >
                  <IconPencil size={18} aria-hidden="true" />
                </button>
                <button type="button" className="w-mini" title={`Remove ${item.label} from the list`} aria-label={`Remove ${item.label}`} onClick={() => (other(), st.remove(key))}>
                  <IconX size={18} aria-hidden="true" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {libOpen ? <WatchLibrary onClose={closeLibrary} /> : null}
      {looking && lookingItem ? (
        <LookPicker
          key={looking.key}
          item={lookingItem}
          anchor={looking.anchor}
          host={looking.anchor.closest<HTMLElement>('.stage') ?? document.body}
          onClose={() => setLooking(null)}
          closer={lookCloser}
          onEditVideos={lookingItem.kind === 'own' ? () => useOwnLists.getState().setOpen(lookingItem.id) : undefined}
        />
      ) : null}
      {rowMenu && rowMenuItem && host ? (
        <RowMenu
          item={rowMenuItem}
          anchor={rowMenu.anchor}
          host={host}
          // The list's foot, not the card's: with the search box above the list, a menu under a lower row would otherwise
          // hang past the foot of the resting card; it opens upward instead, but never over the search box or the head
          // (the ceiling). A middle row of the resting card has room for neither: the card grows for its menu (as it does
          // under the pointer), and the menu follows its row as it does.
          limit={list.ref.current}
          ceiling={fieldRef.current?.form ?? null}
          onCramped={grownNow ? undefined : onGrow}
          byKeyboard={rowMenu.byKeyboard}
          onEdit={() => setLinking(rowMenu.key)}
          onTag={() => setTagging(rowMenu.key)}
          onOpen={() => void openInBrowser(rowMenuItem).then((ok) => (ok ? undefined : showError('Could not open the browser.')))}
          onClose={(restore) => {
            const anchor = rowMenu.anchor;
            setRowMenu(null);
            if (restore) anchor.querySelector<HTMLElement>('.w-play')?.focus();
          }}
        />
      ) : null}
      {menu && menuItem && host ? <AddMenu video={savedVideo(menuItem)} anchor={menu.anchor} host={host} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

/** The ways a row's tags can show, from most to least; the first one that fits the room the label leaves is used. */
const TAG_MODES = ['two', 'one', 'count'] as const;
const TAG_GAP = 8;

/**
 * The tags of a row, laid over the empty end of the label (absolute, so the label keeps exactly the width and the
 * lines it has with no tags). Two pills, else one, else a count pill ("#2"), else nothing: the first that fits
 * between the end of the label's text and the row's buttons, measured, never guessed. The whole list is in the tip
 * and, for the count pill, in its aria-label.
 */
export function TagPills({ tags, label, mode }: { tags: readonly string[] | undefined; label: string; mode: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const list = tags ?? [];
  const key = list.join('\u0000');
  const measure = useCallback(() => {
    const box = ref.current;
    const play = box?.parentElement;
    const text = play?.querySelector<HTMLElement>('.w-label');
    if (!box || !play || !text || play.getClientRects().length === 0) return;
    let used = text.getBoundingClientRect().left;
    const range = document.createRange();
    range.selectNodeContents(text);
    for (const r of Array.from(range.getClientRects())) used = Math.max(used, r.right);
    const t = text.getBoundingClientRect();
    // The stage is scaled to the screen: rectangles are screen pixels, offsets and widths are layout pixels.
    const k = play.offsetWidth ? play.getBoundingClientRect().width / play.offsetWidth : 1;
    // The large view lays the pills over the picture's bottom left corner, beside the length: its room is the picture's, not the title's.
    const thumb = play.closest('.m-large') ? play.querySelector<HTMLElement>('.w-thumb') : null;
    const len = thumb?.querySelector<HTMLElement>('.w-len');
    const room = thumb ? thumb.offsetWidth - 12 - (len ? len.offsetWidth + TAG_GAP : 0) : (t.right - used) / k - TAG_GAP;
    let pick = 'none';
    if (text.getAttribute('data-cut') === null && room > 0) {
      for (const mode of TAG_MODES) {
        if (mode === 'two' && list.length < 2) continue;
        box.setAttribute('data-mode', mode);
        if (box.offsetWidth <= room) {
          pick = mode;
          break;
        }
      }
    }
    box.setAttribute('data-mode', pick);
    box.style.right = thumb ? 'auto' : `${Math.round(((play.getBoundingClientRect().right - t.right) / k) * 10) / 10}px`;
  }, [list.length]);
  useLayoutEffect(measure, [measure, key, label, mode]);
  useEffect(() => {
    const play = ref.current?.parentElement;
    const text = play?.querySelector<HTMLElement>('.w-label');
    if (!play || !text) return;
    let width = Number.NaN;
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width;
      if (w === width) return;
      width = w;
      measure();
    });
    ro?.observe(text);
    const fonts = document.fonts;
    fonts?.addEventListener?.('loadingdone', measure);
    void fonts?.ready?.then(measure, () => undefined);
    return () => {
      ro?.disconnect();
      fonts?.removeEventListener?.('loadingdone', measure);
    };
  }, [measure, key, mode]);
  if (!list.length) return null;
  const all = list.map((t) => `#${t}`).join('  ');
  return (
    <>
      {/* Screen readers get every tag whatever the pills show; the pills themselves are visual only. */}
      <span className="w-vh">{`Tags: ${list.join(', ')}`}</span>
      <span ref={ref} className="w-tags" data-mode="none" aria-hidden="true" {...tip(all)}>
        {list.slice(0, 2).map((t, i) => (
          <span key={t} className={`tag t${i + 1}`}>
            {t}
          </span>
        ))}
        <span className="tag cnt">#{list.length}</span>
      </span>
    </>
  );
}

/**
 * The Watch card (right wing, above Room): the list view, or, while a playlist of the owner's own is open, the editor
 * (the card grows down to just above the ground), or, while one plays and the card follows it, the playing playlist.
 */
export function WatchCard() {
  const saved = useWatchStore((s) => s.saved);
  const open = useOwnLists((s) => s.open);
  const own = useOwnView();
  const [draft, setDraft] = useState(false);
  // The channel rows' feeds: read now and every 30 minutes, only while a channel is saved.
  useChannelRefresh();
  // sky layers: the moon keeps clear of this card (its real box, which grows while the editor is open).
  const [card, setCard] = useState<HTMLElement | null>(null);
  useSkyKeepClear('watch-card', card);
  // A saved video or live stream nobody named shows its real title as soon as YouTube's details say it (signed in only);
  // the player fills it the same way when it plays (`fillLabel` never touches a name that was typed).
  // A named video is not asked just for its length and views: that would spend YouTube quota on up to 200 videos at every load,
  // for numbers nothing shows yet. Its length and views fill when it is saved from a search, or when a name is asked for anyway.
  const unnamed = saved
    .filter((i) => (i.kind === 'video' || i.kind === 'live') && (i.label === defaultLabel(i)))
    .map((i) => i.id)
    .join(',');
  // Signing in (in the Tools drawer, or anywhere) while a back-fill is wanted must run it then, not at the next change of the list:
  // the effects below rerun when YouTube turns ready. Nothing here polls; the status is read when a back-fill is wanted and
  // not ready, and again when the Tools drawer closes (where sign-in happens).
  const ytReady = useYoutubeStatus(youtubeReady);
  const drawerOpen = useToolsStore((s) => s.open);
  const learnDetails = (id: string, info: { title?: string; channel?: string; seconds?: number; views?: number; published?: string; live?: boolean }) => {
    // Whether it is streaming right now is held in memory only (a broadcast ends); a missing answer is unknown, not live.
    if (info.live !== undefined) noteLive(id, info.live);
    const st = useWatchStore.getState();
    // A saved item is kind plus id: the same id may be saved as a video and as a live stream, each filled by its own key.
    for (const hit of st.saved) {
      if (hit.kind !== 'video' && hit.kind !== 'live') continue;
      if (hit.id !== id) continue;
      // Only ids this card asked for (unnamed ones, or lacking an upload day under Newest uploaded) reach this; a titled v1 video gets length and views from a search save instead, to spare YouTube quota.
      if (hit.kind === 'video') st.noteMeta(refKey(hit), { seconds: info.seconds, views: info.views, uploaded: info.published });
      else st.noteMeta(refKey(hit), { uploaded: info.published });
      if (info.title) st.fillLabel(refKey(hit), info.title);
    }
  };
  useEffect(() => {
    if (!unnamed) return;
    askDetails(unnamed.split(','), learnDetails);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unnamed, ytReady]);
  // Newest uploaded needs each video's upload day: when that sort is chosen, ask once (per session, 50 to a call) for the saved
  // videos and live streams that lack it. No other sort asks, so nothing is spent at every start.
  const sortKey = useListView((s) => s.sort);
  const undated = sortKey === 'uploaded'
    ? saved.filter((i) => (i.kind === 'video' || i.kind === 'live') && i.uploaded === undefined).map((i) => i.id).join(',')
    : '';
  useEffect(() => {
    if (!undated || drawerOpen || ytReady) return;
    void readYoutubeStatus();
  }, [undated, drawerOpen, ytReady]);
  useEffect(() => {
    if (!undated) return;
    askDetails(undated.split(','), learnDetails);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undated, ytReady]);
  // Opening the Watch tab starts from the default list: no results kept from a visit before.
  // (before paint, so no stale results show for a frame)
  useLayoutEffect(() => resetWatchSearch(), []);
  const mode = open ? 'edit' : own?.follow ? 'follow' : 'list';
  const searching = useWatchSearch((s) => s.open) && mode === 'list';
  // A channel page counts as its own view: also when it opened from the now-playing line over the list (no results).
  const page = useWatchSearch((s) => s.page);
  const paged = page !== null && mode === 'list';
  const recent = useWatchSearch((s) => s.history) && mode === 'list' && !searching && !paged;
  const empty = mode === 'list' && saved.length === 0 && !draft && !searching && !recent && !paged;
  // The playlist editor or follow view starting closes a channel page and its way back (so leaving that view later
  // never sends the focus to where the page was opened from). A now-playing tap leaves those views first (`Watch.tsx`).
  useEffect(() => {
    if (mode !== 'list' && page) useWatchSearch.setState({ page: null, back: null });
  }, [mode, page]);
  // While a video plays and the controls rest, the card rests with them (same timing); it never rests in use (see `cardHeld`)
  // or while its playlist editor or follow view is open. At rest it keeps the pointer only to notice it entering its box.
  const resting = useWatchRest((s) => s.rest && !s.cardHeld) && mode === 'list';
  const zone = restZone('card');
  const [menuHold, setMenuHold] = useState(false);
  const grow = useListGrow(card, mode === 'list' && !empty && !searching && !recent && !paged, menuHold);
  // `closing` marks the card's shrink after it stops growing, so what fades back in beneath it (the keys row) waits for it.
  // Derived while rendering (not in an effect), so there is no frame between the card letting go and the mark.
  const [closing, setClosing] = useState(false);
  const [wasGrown, setWasGrown] = useState(grow.grown);
  if (wasGrown !== grow.grown) {
    setWasGrown(grow.grown);
    setClosing(!grow.grown);
  }
  useEffect(() => {
    if (!closing) return;
    const id = setTimeout(() => setClosing(false), CARD_COLLAPSE_MS);
    return () => clearTimeout(id);
  }, [closing]);
  return (
    <section
      ref={setCard}
      className={`u-card w-card${empty ? ' empty' : ''}${mode === 'edit' || searching || recent || paged ? ' own-tall' : ''}${grow.grown ? ' grown' : ''}${closing ? ' closing' : ''}`}
      style={{ ['--w-collapse' as string]: `${CARD_COLLAPSE_MS}ms` }}
      aria-label="Watch list"
      data-rest={resting ? 'true' : 'false'}
      {...zone}
      onPointerEnter={(e) => (zone.onPointerEnter(), grow.handlers.onPointerEnter(e))}
      onPointerLeave={(e) => (zone.onPointerLeave(e), grow.handlers.onPointerLeave())}
      onPointerOver={grow.handlers.onPointerOver}
      onPointerDownCapture={grow.handlers.onPointerDownCapture}
      onFocusCapture={grow.handlers.onFocusCapture}
      onBlurCapture={grow.handlers.onBlurCapture}
    >
      {mode === 'edit' ? <OwnEditor id={open!} /> : mode === 'follow' ? <OwnFollow view={own!} /> : <WatchList empty={empty} draft={draft} setDraft={setDraft} host={card} own={own} expanded={grow.grown || closing} grownNow={grow.grown} onGrow={grow.open} onMenuHold={setMenuHold} />}
    </section>
  );
}
