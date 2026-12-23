import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { IconPencil, IconPlaylistAdd, IconX } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { useBehindDrawer } from '../../ribbon/DrawerScrim';
import { useSignalStore } from '../../signals/store';
import { AddMenu } from './AddToPlaylist';
import { SongsButton, openRowSongs, rowOpener } from './SongsButton';
import { LibraryField } from './LibraryField';
import { LibraryRail } from './LibraryRail';
import { ALL_PICK, libraryItems, pickedList, pickExists, playlistLine, playlistVideos, railCounts, type RailPick } from './libraryModel';
import { countLine, rowDate, rowName } from './listView';
import { useNow } from './useNow';
import { RowLead, RowText, RowWhen } from './ListRows';
import { LookPicker } from './LookPicker';
import { useListView, type ListMode } from './listViewStore';
import { useLiveNow } from './liveNow';
import { kindName, refKey } from './links';
import { openInBrowser } from './openInBrowser';
import { countText, DeleteAsk, savedVideo } from './OwnParts';
import { playOwn, setFollow, useOwnView } from './ownPlay';
import { useOwnLists } from './ownLists';
import type { SavedItem } from './saved';
import { RowMenu } from './RowMenu';
import { SortChip } from './SortChip';
import { ChannelPanel } from './ChannelPanel';
import { HistoryPanel } from './HistoryPanel';
import { AskRow, LibraryResults } from './LibraryResults';
import { useSearchBox } from './useSearchBox';
import { useFocusInside } from './useFocusInside';
import { useSettle } from './useSettle';
import { searchWords } from '../ytmusic/model';
import { useToolsStore } from '../../tools/store';
import { closeSongs, endLibraryPages } from './songsOpen';
import { SongsPage } from './SongsPage';
import { closeChannelPage, closeWatchSearch, isLinkText, useWatchSearch, type HistoryTab } from './searchStore';
import { TagDots } from './TagDots';
import { tabStops } from './tabStops';
import { TagEditor } from './TagEditor';
import { ModeSwitch } from './ModeSwitch';
import { KindIcon, LinkField, NameField } from './WatchCard';
import { useWatchStore } from './store';
import { ChannelRow } from './ChannelRow';
import { newestAtFor, useChannelStore } from './channelStore';

/** The panel's size and place on the 2560 x 720 wall: 1220 x 630 at (1319, 20); its body holds two 456 px or three 296 px columns, or four 222 px tiles. */
const WHEEL_STEP_PX = 80;
const WHEEL_QUIET_MS = 200;

export const LIB_BOX = { left: 1319, top: 20, width: 1220, height: 630 } as const;
/** Rows in a column of the list and the small views (13 of 40 px, 8 of 64 px); one fewer 40 px row while a playlist's title stands above the body. */
export const LIB_ROWS: Record<ListMode, number> = { list: 13, small: 8, large: 0 };

/** One step of the column flow: a column and its 24 px gap, by how many columns show (three of 296 px, or two of 456 px). */
export const COLUMN_STEP = { 2: 480, 3: 320 } as const;

/** The column flow of `total` items with room for `rows` in a column: two wide columns when they hold everything, else three; fewer items than fill them are spread evenly. */
export function columnFlow(total: number, rows: number): { cols: 2 | 3; rows: number } {
  const cols = total <= rows * 2 ? 2 : 3;
  return { cols, rows: Math.max(1, Math.min(rows, Math.ceil(total / cols))) };
}

/** The first and last item the body shows in the column flow (1 based), for the foot line. */
export function visibleRange(scrollLeft: number, rows: number, total: number, cols: 2 | 3 = 3): { first: number; last: number } {
  const col = Math.round(scrollLeft / COLUMN_STEP[cols]);
  return { first: col * rows + 1, last: Math.min(total, (col + cols) * rows) };
}

/**
 * The Library, the wide view of the Watch list: a panel over the right of the wall with a rail (what to look at), a search box
 * (words narrow the saved items, Enter adds what YouTube finds: `LibraryResults`; the empty box offers the history), the sort the card shares, a view switch of its own, and the saved items in two or three columns (list, small) or four tiles across
 * (large). A playlist picked in the rail shows its title, its count and total length, and its videos. Every row keeps the card's
 * actions: play, rename, tags and link (the right-click menu), add to a playlist and remove.
 */
export function WatchLibrary({ onClose }: { onClose: () => void }) {
  const saved = useWatchStore((s) => s.saved);
  const playing = useWatchStore((s) => s.playing);
  const lists = useOwnLists((s) => s.lists);
  const inCall = useSignalStore((s) => s.call !== null);
  const own = useOwnView();
  const view = useListView();
  const live = useLiveNow((s) => s.ids);
  const now = useNow();
  const mode = view.library;
  // The songs page opened from a row here: it takes the whole panel, and the Library waits under it, hidden, with its rail pick, words and scroll.
  const songs = useWatchSearch((s) => (s.songs?.from === 'library' ? s.songs : null));
  // The channel shown in the panel, from a result here or the card's channel page: its bar, left side and videos stand over the Library's.
  const page = useWatchSearch((s) => s.libPage);
  // The pages end with the panel. The channel it opened on stands again after a development build's first, trial run of the effects.
  const openedOn = useRef(page);
  useEffect(() => {
    if (openedOn.current && !useWatchSearch.getState().libPage) useWatchSearch.setState({ libPage: openedOn.current });
    return endLibraryPages;
  }, []);
  const searching = useWatchSearch((s) => s.open);
  const query = useWatchSearch((s) => s.query);
  // One box: words narrow the saved items as they are typed, and Enter asks YouTube for them. It opens with the words of the search the card shows.
  const [text, setText] = useState(query);
  const [chosen, setPick] = useState<RailPick>(ALL_PICK);
  // The library renames in its own place: the card's `editing` (behind the panel) is never set from here.
  const [renaming, setRenaming] = useState<string | null>(null);
  // The Edit tags sheet, and the row its tick list was on (null: it came from the sort menu).
  const [tagSheet, setTagSheet] = useState<{ from: string | null } | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  // The look popover of a playlist or own playlist row, opened by its pencil.
  const [looking, setLooking] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  // The open popover's own close: a second press on its pencil closes it like Done (the typed name kept).
  const lookCloser = useRef<(() => void) | null>(null);
  const [rowMenu, setRowMenu] = useState<{ key: string; anchor: HTMLElement; byKeyboard: boolean } | null>(null);
  // The history under the box (its open state and its tab are this panel's own: the card behind never changes).
  const [history, setHistory] = useState(false);
  const [historyTab, setHistoryTab] = useState<HistoryTab>('searched');
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const setPanelEl = useCallback((e: HTMLDivElement | null) => {
    panelRef.current = e;
    setPanel(e);
  }, []);
  const [from, setFrom] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLUListElement>(null);
  const clearChannel = useRef<(() => boolean) | null>(null);
  const wheelAcc = useRef({ sum: 0, at: -1e9, locked: false, dir: 0 });
  // The page behind is dimmed and inert, a press on the scrim closes the panel, and window Escape listeners step aside (see DrawerScrim).
  useBehindDrawer(panelRef, onClose, 'opener');
  useSettle(panel);
  useFocusInside(panel);
  // A link saved here opens this panel's own name field, once its row is drawn.
  const [naming, setNaming] = useState<string | null>(null);
  const box = useSearchBox({ setText, toField: () => field.current?.focus(), onSaved: (ref) => setNaming(ref.kind === 'channel' ? null : refKey(ref)) });
  const words = isLinkText(text) ? '' : text.trim();
  // The results of a search show for as long as the box holds its words.
  const results = searching && words !== '' && searchWords(text) === query;
  const tagSet = useWatchStore((s) => s.tagSet);
  // A renamed tag stays picked in the rail (`tagMove` is followed once, before the panel is drawn).
  const tagMove = useWatchStore((s) => s.tagMove);
  const [followed, setFollowed] = useState(tagMove);
  if (tagMove !== followed) {
    setFollowed(tagMove);
    if (tagMove && chosen === tagMove.from) setPick(tagMove.to as RailPick);
  }
  const counts = useMemo(() => railCounts(saved, lists, tagSet), [saved, lists, tagSet]);
  const pick = pickExists(counts, chosen) ? chosen : ALL_PICK;
  const listId = pickedList(pick);
  const listTotal = listId ? (lists[listId]?.items.length ?? 0) : saved.length;
  const pickedName = listId ? saved.find((i) => i.kind === 'own' && i.id === listId)?.label ?? '' : '';
  const channelFeeds = useChannelStore((s) => s.feeds);
  const channelShorts = useChannelStore((s) => s.shorts);
  const newestAt = useMemo(() => newestAtFor({ feeds: channelFeeds, shorts: channelShorts }), [channelFeeds, channelShorts]);
  const shown = useMemo(
    () => (listId ? playlistVideos(saved, lists, listId, words) : libraryItems(saved, pick, words, view.sort, live, newestAt, rowMenu?.key ?? null)),
    [saved, lists, pick, listId, words, view.sort, live, newestAt, rowMenu?.key],
  );
  if (naming !== null) {
    setNaming(null);
    if (!listId && shown.some((i) => refKey(i) === naming)) setRenaming(naming);
  }
  const narrowed = pick !== ALL_PICK || words !== '';
  const playingKey = playing ? refKey(playing) : null;

  useEffect(() => {
    field.current?.focus();
  }, []);
  useEffect(() => {
    // A new view of the library starts at its first column and its top.
    if (body.current) {
      body.current.scrollLeft = 0;
      body.current.scrollTop = 0;
    }
    setFrom(0);
  }, [pick, words, view.sort, mode]);
  // A search that ended elsewhere (a link saved, the way back to the list) empties the box, as in the card.
  const wasSearching = useRef(searching);
  const typing = useRef(false);
  useEffect(() => {
    if (wasSearching.current && !searching && !typing.current) setText('');
    wasSearching.current = searching;
    typing.current = false;
  }, [searching]);
  // Tools opens from a results line (sign in, turn on): it comes from under this panel, so the panel goes.
  const toolsOpen = useToolsStore((s) => s.open);
  useEffect(() => {
    if (toolsOpen) onClose();
  }, [toolsOpen, onClose]);
  // The history closes as soon as a press or the focus lands outside it and the box.
  useEffect(() => {
    if (!history) return;
    const away = (e: Event) => {
      const t = e.target;
      if (t instanceof Element && !t.closest('.lib-hist, .lib-field, .u-lib-menu, .w-pop, .hover-tip')) setHistory(false);
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('focusin', away, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('focusin', away, true);
    };
  }, [history]);
  /** The history opens on Searched each time; a tab picked while it stands is kept until it shuts. */
  const openHistory = () => {
    if (!history) setHistoryTab('searched');
    setHistory(true);
  };
  const toField = () => {
    setHistory(false);
    field.current?.focus();
  };
  const submit = (value: string) => {
    toField();
    box.submit(value);
  };

  const { cols, rows } = columnFlow(shown.length, listId && mode === 'list' ? LIB_ROWS.list - 1 : LIB_ROWS[mode]);
  // Words typed or searched: one list that scrolls down, two columns wide in the list and small views.
  const stacked = words !== '';
  const paged = !stacked && mode !== 'large' && shown.length > rows * cols;
  const range = visibleRange(from, rows, shown.length, cols);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // A field or menu that used Escape already marked it; what is left closes the panel. Either way nothing behind hears it.
      e.stopPropagation();
      if (e.defaultPrevented) return;
      e.preventDefault();
      if (history) toField();
      else if (songs) closeSongs();
      else if (page) {
        // The words in the channel's box go first.
        if (!clearChannel.current?.()) closeChannelPage();
      }
      else onClose();
      return;
    }
    if (e.key === 'Tab' && panelRef.current) {
      // The focus stays inside the panel: Tab from the last control goes to the first, Shift+Tab from the first to the last.
      const stops = tabStops(panelRef.current);
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = document.activeElement;
      if (!first || !last) return;
      if (!at || !panelRef.current.contains(at) || (e.shiftKey && (at === first || at === panelRef.current)) || (!e.shiftKey && at === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  };
  /** The songs page covers the panel: nothing stays open over it. */
  const putAway = () => {
    setMenu(null);
    setLooking(null);
    setRowMenu(null);
    setTagSheet(null);
  };
  const showError = (line: string) => {
    setError(line);
    setTimeout(() => setError(null), 6000);
  };
  // A removed row takes the focused button with it; the focus goes to the next row (the previous at the end, the filter when none is left).
  const removeFocus = (key: string) => {
    const at = shown.findIndex((i) => refKey(i) === key);
    const near = shown[at + 1] ?? shown[at - 1];
    const nextKey = near ? refKey(near) : null;
    setTimeout(() => {
      const play = nextKey ? document.querySelector<HTMLElement>(`.lib-grid li[data-key="${nextKey}"] .w-play`) : null;
      (play ?? field.current)?.focus();
    }, 0);
  };
  const removeRow = (key: string) => {
    removeFocus(key);
    st.remove(key);
  };
  /** A row by its key, or the filter field when its new tags took it out of this part of the library. */
  const rowOr = (key: string) => document.querySelector<HTMLElement>(`.lib-grid li[data-key="${key}"] .w-play`) ?? field.current;
  const openRowMenu = (e: { currentTarget: HTMLElement; preventDefault: () => void }, key: string, byKeyboard: boolean) => {
    e.preventDefault();
    setMenu(null);
    setRowMenu({ key, anchor: e.currentTarget, byKeyboard });
  };
  const rowMenuItem = rowMenu ? saved.find((i) => refKey(i) === rowMenu.key) : undefined;
  const lookingItem = looking ? saved.find((i) => refKey(i) === looking.key) : undefined;
  const menuItem = menu ? saved.find((i) => refKey(i) === menu.key) : undefined;
  const st = useWatchStore.getState();

  const renderRow = (item: SavedItem, inside: string | null) => {
    const key = refKey(item);
    if (!inside && renaming === key)
      return (
        <li key={key}>
          <NameField item={item} onDone={() => (setRenaming(null), setTimeout(() => document.querySelector<HTMLElement>(`.lib-grid li[data-key="${key}"] .w-play`)?.focus(), 0))} />
        </li>
      );
    if (!inside && linking === key)
      return (
        <li key={key} data-key={key}>
          <LinkField item={item} onDone={(next) => (setLinking(null), setTimeout(() => document.querySelector<HTMLElement>(`.lib-grid li[data-key="${next}"] .w-play`)?.focus(), 0))} />
        </li>
      );
    if (item.kind === 'own') {
      const count = lists[item.id]?.items.length ?? 0;
      const here = own !== null && own.listId === item.id;
      if (asking === key)
        return (
          <li key={key}>
            <div className="w-row">
              <DeleteAsk name={item.label} count={count} onDelete={() => (removeFocus(key), setAsking(null), useOwnLists.getState().deleteList(item.id))} onKeep={() => setAsking(null)} />
            </div>
          </li>
        );
      return (
        <li key={key} data-key={key} className="w-item">
          <div className={`w-row own-row${here ? ' on' : ''}`} onContextMenu={(e) => openRowMenu(e, key, false)} onKeyDown={(e) => ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') && openRowMenu(e, key, true)}>
            <button
              type="button"
              className="w-play"
              disabled={inCall && !here}
              title={inCall && !here ? 'Video waits until the call ends' : here ? `${item.label} is playing. Show it.` : count === 0 ? 'Empty: click to add videos' : `Play ${item.label} (your playlist)`}
              aria-pressed={here}
              aria-label={rowName(item, view.sort, now, live)}
              onClick={() => {
                if (here) setFollow(true);
                else if (count === 0) useOwnLists.getState().setOpen(item.id);
                else playOwn(item.id);
              }}
            >
              <RowLead item={item} mode={mode} glyph={<KindIcon kind="own" />} tipProps={tip(kindName('own'))} />
              <RowText item={item} mode={mode} tags={item.tags} sub={countText(count)} when={rowDate(item, view.sort, now, mode === 'list', live)}>
                {item.label}
              </RowText>
              <TagDots tags={item.tags} label={item.label} mode={mode} />
              <RowWhen when={rowDate(item, view.sort, now, true, live)} mode={mode} />
            </button>
            <SongsButton list={{ kind: 'own', id: item.id, opener: rowOpener(item.id), from: 'library' }} name={item.label} first={putAway} />
            <button
              type="button"
              className="w-mini"
              title={`Name, icon and colour of ${item.label}`}
              aria-label={`Edit ${item.label}`}
              aria-haspopup="dialog"
              aria-expanded={looking?.key === key}
              onClick={(e) => {
                const anchor = e.currentTarget;
                if (looking?.key === key) return lookCloser.current ? lookCloser.current() : setLooking(null);
                setLooking({ key, anchor });
              }}
            >
              <IconPencil size={18} aria-hidden="true" />
            </button>
            <button type="button" className="w-mini" title={`Delete ${item.label}`} aria-label={`Delete ${item.label}`} onClick={() => setAsking(key)}>
              <IconX size={18} aria-hidden="true" />
            </button>
          </div>
        </li>
      );
    }
    if (item.kind === 'channel' && !inside)
      return (
        <ChannelRow
          key={key}
          item={item}
          mode={mode}
          now={now}
          inCall={inCall}
          playingId={playing?.kind === 'video' ? playing.id : null}
          onMenu={(e, byKeyboard) => openRowMenu(e, key, byKeyboard)}
          onRename={() => setRenaming(key)}
          onRemove={() => removeRow(key)}
        />
      );
    const on = inside ? own !== null && own.listId === inside && own.videoId === item.id : playingKey === key;
    return (
      <li key={key} data-key={key} className="w-item">
        <div className={`w-row${on ? ' on' : ''}`} onContextMenu={inside ? undefined : (e) => openRowMenu(e, key, false)} onKeyDown={inside ? undefined : (e) => ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') && openRowMenu(e, key, true)}>
          <button
            type="button"
            className="w-play"
            disabled={inCall && !on}
            title={inCall && !on ? 'Video waits until the call ends' : on ? `${item.label} is on` : `Play ${item.label} (${kindName(item.kind).toLowerCase()})`}
            aria-pressed={on}
            aria-label={rowName(item, view.sort, now, live)}
            onClick={() => (on ? undefined : inside ? playOwn(inside, item.id) : st.play(item))}
          >
            <RowLead item={item} mode={mode} glyph={<KindIcon kind={item.kind} />} tipProps={tip(kindName(item.kind))} />
            <RowText item={item} mode={mode} tags={inside ? undefined : item.tags} when={rowDate(item, view.sort, now, mode === 'list', live)}>
              {item.label}
            </RowText>
            {inside ? null : <TagDots tags={item.tags} label={item.label} mode={mode} />}
            <RowWhen when={rowDate(item, view.sort, now, true, live)} mode={mode} />
            {on ? <span className="w-on">On</span> : null}
          </button>
          {inside ? null : (
            <>
              {item.kind === 'video' ? (
                <button
                  type="button"
                  className="w-mini w-addrow"
                  aria-label={`Add ${item.label} to a playlist`}
                  aria-haspopup="menu"
                  aria-expanded={menu?.key === key}
                  title="Add to a playlist"
                  onClick={(e) => {
                    const anchor = e.currentTarget;
                    setMenu(menu?.key === key ? null : { key, anchor });
                  }}
                >
                  <IconPlaylistAdd size={18} aria-hidden="true" />
                </button>
              ) : item.kind === 'playlist' ? (
                <SongsButton list={{ kind: 'playlist', id: item.id, opener: rowOpener(item.id), from: 'library' }} name={item.label} first={putAway} />
              ) : null}
              <button
                type="button"
                className="w-mini"
                title={item.kind === 'playlist' ? `Name, icon and colour of ${item.label}` : `Rename ${item.label}`}
                aria-label={item.kind === 'playlist' ? `Edit ${item.label}` : `Rename ${item.label}`}
                aria-haspopup={item.kind === 'playlist' ? 'dialog' : undefined}
                aria-expanded={item.kind === 'playlist' ? looking?.key === key : undefined}
                onClick={(e) => {
                  if (item.kind !== 'playlist') return setRenaming(key);
                  const anchor = e.currentTarget;
                  if (looking?.key === key) return lookCloser.current ? lookCloser.current() : setLooking(null);
                  setLooking({ key, anchor });
                }}
              >
                <IconPencil size={18} aria-hidden="true" />
              </button>
              <button type="button" className="w-mini" title={`Remove ${item.label} from the list`} aria-label={`Remove ${item.label}`} onClick={() => removeRow(key)}>
                <IconX size={18} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </li>
    );
  };

  const rowsOf = () => shown.map((item, i) => <Fragment key={`${i}:${refKey(item)}`}>{renderRow(item, listId)}</Fragment>);

  const cls = `w-list lib-grid m-${mode}${mode !== 'large' && (stacked || cols === 2) ? ' two' : ''}${stacked ? ' stack' : ''}${listId ? ' with-title' : ''}`;
  const style = stacked || mode === 'large' ? undefined : { gridTemplateRows: `repeat(${rows}, ${mode === 'list' ? 40 : 64}px)` };
  const root = (typeof document !== 'undefined' && document.querySelector('.stage')) || document.body;
  return createPortal(
    <div ref={setPanelEl} className={`lib${songs || page ? ' songs' : ''}${history ? ' hist' : ''}`} role="dialog" aria-modal="true" aria-label="Library" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="lib-title">LIBRARY</div>
      <LibraryField
        field={field}
        label="Search your list and YouTube"
        onSubmit={() => submit(text)}
        value={text}
        aria-expanded={history}
        {...tip('Words narrow your list as you type; Enter searches YouTube. A link is saved.')}
        // The empty box offers the history on a click or Down, never on a focus the wall sets itself.
        onClick={() => text === '' && openHistory()}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' || !(text === '' || history)) return;
          e.preventDefault();
          if (history) panelRef.current?.querySelector<HTMLElement>('.wh button.wh-play, .wh button.whs-play')?.focus();
          else openHistory();
        }}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          box.dropOffer();
          // Other words than those searched: the old YouTube results go, here and in the card.
          if (searching && searchWords(next) !== query) {
            typing.current = true;
            closeWatchSearch();
          }
          if (!(historyTab === 'searched' && !isLinkText(next))) setHistory(false);
        }}
      />
      <div className="lib-sort">
        <SortChip value={view.sort} onPick={view.setSort} onEditTags={() => setTagSheet({ from: null })} />
      </div>
      <div className="lib-mode">
        <ModeSwitch mode={mode} onMode={view.setLibrary} />
      </div>
      <span className="lib-count">{countLine(shown.length, listTotal, narrowed)}</span>
      <button type="button" className="lib-close" aria-label="Close the library" {...tip('Close the library (Escape)')} onClick={onClose}>
        <IconX size={22} aria-hidden="true" />
      </button>
      {history || box.errLine || box.offerLine ? (
        <div className="lib-drop">
          {box.errLine || box.offerLine ? (
            <div className="lib-slip">
              {box.errLine}
              {box.offerLine}
            </div>
          ) : null}
          {history ? (
            <div className="lib-hist">
              <HistoryPanel
                field={field}
                local={{ tab: historyTab, onTab: setHistoryTab }}
                typed={words ? text : ''}
                onClose={toField}
                onSearch={(again) => {
                  setText(again);
                  submit(again);
                }}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      <LibraryRail counts={counts} pick={pick} onPick={setPick} />
      {listId ? (
        <div className="lib-phead">
          <div className="lib-ptitle">{pickedName.toUpperCase()}</div>
          <div className="lib-psub">{playlistLine(lists[listId]?.items ?? [])}</div>
        </div>
      ) : null}
      {shown.length === 0 && !stacked ? (
        <p className="lib-none" role="status">
          {listId ? 'No videos in this playlist yet.' : 'Nothing saved under this part.'}
        </p>
      ) : (
        <ul
          ref={body}
          className={cls}
          style={style}
          onScroll={(e) => !stacked && mode !== 'large' && setFrom(e.currentTarget.scrollLeft)}
          onWheel={(e) => {
            // A wheel only turns up and down; the column flow steps one whole column per event (a notch smaller than a column would snap back).
            // A field inside a row that took the wheel itself already moved, so it is left alone.
            const el = body.current;
            if (e.defaultPrevented || !el || stacked || mode === 'large' || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
            // A trackpad or inertial swipe sends dozens of small events: they add up, and one step needs about 80 px; a line or page event is a full step.
            // After a step the rest of that gesture is ignored: the next step needs 200 ms of quiet or a turn the other way, so a long fling moves one column.
            const w = wheelAcc.current;
            const now = Date.now();
            const quiet = now - w.at > WHEEL_QUIET_MS;
            const flip = w.sum !== 0 && Math.sign(w.sum) !== Math.sign(e.deltaY);
            if (quiet || flip || (w.locked && Math.sign(e.deltaY) !== w.dir)) {
              w.sum = 0;
              w.locked = false;
            }
            w.at = now;
            if (w.locked) return;
            w.sum += e.deltaMode === 0 ? e.deltaY : Math.sign(e.deltaY) * WHEEL_STEP_PX;
            if (Math.abs(w.sum) < WHEEL_STEP_PX) return;
            const dir = Math.sign(w.sum);
            w.sum = 0;
            w.locked = true;
            w.dir = dir;
            const step = COLUMN_STEP[cols];
            const last = Math.max(0, Math.ceil(shown.length / rows) - cols);
            const col = Math.min(last, Math.max(0, Math.round(el.scrollLeft / step) + dir));
            if (typeof el.scrollTo === 'function') el.scrollTo({ left: col * step });
            else el.scrollLeft = col * step;
          }}
        >
          {results ? (
            <LibraryResults key={`${pick}|${query}`} mode={mode} saved={rowsOf()} grid={body} host={panel} onError={showError} putAway={putAway} toField={toField} order={`${view.sort}|${words}`} />
          ) : (
            <>
              {rowsOf()}
              {stacked && shown.length === 0 ? (
                <li className="lib-wide lib-nomatch" role="status">
                  Nothing in the library matches those words.
                </li>
              ) : null}
              {stacked ? <AskRow words={words} onSearch={() => submit(text)} /> : null}
            </>
          )}
        </ul>
      )}
      {paged ? (
        <span className="lib-foot" aria-live="polite">
          {range.first === 1 ? `Showing ${range.last} of ${shown.length}` : `Showing ${range.first} to ${range.last} of ${shown.length}`}
        </span>
      ) : null}
      {error ? (
        <div className="w-err lib-err" role="alert">
          {error}
        </div>
      ) : null}
      {looking && lookingItem && panel ? (
        <LookPicker
          key={looking.key}
          item={lookingItem}
          anchor={looking.anchor}
          host={panel}
          onClose={() => setLooking(null)}
          closer={lookCloser}
          onEditVideos={lookingItem.kind === 'own' ? () => useOwnLists.getState().setOpen(lookingItem.id) : undefined}
        />
      ) : null}
      {rowMenu && rowMenuItem && panel ? (
        <RowMenu
          item={rowMenuItem}
          anchor={rowMenu.anchor}
          host={panel}
          byKeyboard={rowMenu.byKeyboard}
          onSongs={() => openRowSongs(rowMenuItem, 'library')}
          onEdit={() => setLinking(rowMenu.key)}
          onEditTags={() => setTagSheet({ from: rowMenu.key })}
          onAdd={() => setMenu({ key: rowMenu.key, anchor: rowMenu.anchor })}
          onRemove={() => (rowMenuItem.kind === 'own' ? setAsking(rowMenu.key) : removeRow(rowMenu.key))}
          onOpen={() => void openInBrowser(rowMenuItem).then((ok) => (ok ? undefined : showError('Could not open the browser.')))}
          onClose={(restore) => {
            const { anchor, key } = rowMenu;
            setRowMenu(null);
            if (!restore) return;
            if (anchor.isConnected && pick === ALL_PICK) anchor.querySelector<HTMLElement>('.w-play')?.focus();
            else setTimeout(() => rowOr(key)?.focus(), 0);
          }}
        />
      ) : null}
      {tagSheet && panel ? (
        <TagEditor host={panel} near={panel} back={() => (tagSheet.from ? rowOr(tagSheet.from) : panel.querySelector<HTMLElement>('.w-sortchip'))} onClose={() => setTagSheet(null)} />
      ) : null}
      {page ? <ChannelPanel key={page.id} page={page} covered={songs !== null} under={results ? 'Results' : 'Library'} host={panel} clear={clearChannel} /> : null}
      {songs ? <SongsPage key={`${songs.kind}:${songs.id}`} page={songs} /> : null}
      {menu && menuItem && panel ? <AddMenu video={savedVideo(menuItem)} anchor={menu.anchor} host={panel} onClose={() => setMenu(null)} /> : null}
    </div>,
    root,
  );
}
