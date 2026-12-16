import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { IconCheck, IconHistory, IconPlus, IconRefresh, IconSearch, IconTrash } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { useSignalStore } from '../../signals/store';
import { rowThumb } from '../ytmusic/model';
import { YtThumb } from '../ytmusic/YtParts';
import { useRemeasure } from '../../ui/useRemeasure';
import { dropHistory, placeOf, pruneHistory, useHistory, HISTORY_DAYS, RESUME_MIN_S, type HistoryEntry } from './history';
import { libraryHandlers } from './libraryOpen';
import { defaultLabel, refKey } from './links';
import { clock } from './ownShared';
import { SearchedTab } from './SearchedTab';
import { useSearchHistory } from './searchHistory';
import { closeHistory, pickHistoryTab, useWatchSearch, type HistoryTab } from './searchStore';
import { useWatchStore } from './store';

const PLAYS_LATER = 'Video waits until the call ends';

/** "9:48 PM" today, "Mon 9:48 PM" within the week, else "Nov 12, 9:48 PM". */
export function playedLabel(ms: number, now: number = Date.now()): string {
  const d = new Date(ms);
  // One unit: the time and its day never break across lines (no orphaned "PM").
  const unit = (t: string) => t.replace(/[\s\u202f]+/g, '\u00a0');
  const time = unit(d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
  const day = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const ago = Math.round((day(new Date(now)) - day(d)) / 86_400_000);
  if (ago <= 0) return time;
  if (ago < 7) return `${d.toLocaleDateString('en-US', { weekday: 'short' })}\u00a0${time}`;
  return `${unit(d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))},\u00a0${time}`;
}

/** The lead of the second line ("channel", or "Playlist, video 4 of 24") and the time played, kept as one unit. */
export function historyMetaParts(e: HistoryEntry, now: number = Date.now()): { lead: string; when: string } {
  const lead = e.kind === 'playlist' ? (e.index && e.count ? `Playlist, video ${e.index} of ${e.count}` : 'Playlist') : e.channel ?? '';
  return { lead, when: playedLabel(e.playedAt, now) };
}

/** The second line of a row: "channel, time played"; a playlist says which video it was on. */
export function historyMeta(e: HistoryEntry, now: number = Date.now()): string {
  const { lead, when } = historyMetaParts(e, now);
  return lead ? `${lead}, ${when}` : when;
}

/** The right of a row: "Live", "Watched", or the time left of a video that was left part way. */
export function historyRight(e: HistoryEntry): { text: string; live: boolean } {
  if (e.kind === 'live') return { text: 'Live', live: true };
  if (e.done) return { text: 'Watched', live: false };
  if (e.kind === 'video' && e.at && e.duration && e.duration > e.at) return { text: `${clock(e.duration - e.at)} left`, live: false };
  return { text: '', live: false };
}

/** Where a row starts when pressed: the seconds it would resume at, or null for the top (watched, barely started, live). A playlist's is `placeOf`. */
export function resumeAt(e: HistoryEntry): number | null {
  return e.kind === 'video' && !e.done && e.at && e.at > RESUME_MIN_S ? e.at : null;
}

/** What the tip of a row says it will do. */
export function rowTip(e: HistoryEntry): string {
  if (resumeAt(e) !== null || placeOf(e) !== null) return 'Plays from where it stopped';
  if (e.kind === 'live') return 'Plays the live stream';
  if (e.kind === 'playlist') return 'Plays the playlist';
  return 'Plays from the start';
}

/**
 * Start an entry again through the existing play paths (each one runs the one-source rule first): from where it stopped, or from the top.
 * The item already in the frame is started over too (the restart count rebuilds the frame and records the start).
 */
export function playHistory(e: HistoryEntry, fromStart: boolean): void {
  const st = useWatchStore.getState();
  const ref = { kind: e.kind, id: e.id };
  const startAt = fromStart ? null : e.kind === 'playlist' ? placeOf(e) : resumeAt(e);
  if (st.saved.some((i) => refKey(i) === refKey(ref))) st.play(ref, startAt, true);
  else st.playPinned(ref, e.label, startAt, true);
}

/** Save a played item to the watch list under the title the history knows, not the kind's default name. */
function saveHistory(e: HistoryEntry): string | null {
  const st = useWatchStore.getState();
  const ref = { kind: e.kind, id: e.id };
  const refused = st.addRef(ref, false);
  if (refused) return refused;
  const key = refKey(ref);
  if (e.kind === 'playlist') {
    if (e.label !== defaultLabel(ref)) st.rename(key, e.label);
  } else st.fillLabel(key, e.label);
  return null;
}

/** Title sizes tried in turn; a title that needs more than two lines at 16 px takes a third rather than being cut. */
const TITLE_SIZES = [18, 17, 16];
const TITLE_LH = 1.25;

/** A title in full: at most two lines at the largest of 18, 17 and 16 px that fits; at 16 px a third line is allowed, never an ellipsis. */
function RowTitle({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.removeAttribute('data-lines');
    for (const size of TITLE_SIZES) {
      el.style.fontSize = `${size}px`;
      if (el.scrollHeight <= size * TITLE_LH * 2 + 1) return;
    }
    el.setAttribute('data-lines', 'more');
  }, []);
  useLayoutEffect(measure, [measure, text]);
  useRemeasure(ref, measure);
  return (
    <span ref={ref} className="wh-title">
      {text}
    </span>
  );
}

const TABS: readonly HistoryTab[] = ['played', 'searched'];

/**
 * The history panel of the Watch list card: opens when the empty search box is clicked or focused, on two tabs. Played
 * ("Recently played"): each row resumes where the video stopped; Replay (from the top) and Save (to the watch list) show on
 * hover and focus; the right-click menu (or the menu key) removes a row. Titles wrap in full; nothing is cut. Searched: the
 * word searches run from the box (`SearchedTab`). The panel opens on Played; the last tab used is kept for the session.
 */
export function HistoryPanel({ onClose = closeHistory, typed = '', onSearch = () => {} }: { onClose?: () => void; typed?: string; onSearch?: (words: string) => void }) {
  const items = useHistory((s) => s.items);
  const searches = useSearchHistory((s) => s.items.length);
  const tab = useWatchSearch((s) => s.historyTab);
  const saved = useWatchStore((s) => s.saved);
  const inCall = useSignalStore((s) => s.call !== null);
  const [error, setError] = useState<string | null>(null);
  // The row that is the list's one tab stop (arrow keys move it).
  const [stop, setStop] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => pruneHistory(), []);

  const rowButtons = () => [...(listRef.current?.querySelectorAll<HTMLElement>('button.wh-play') ?? [])];
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.w-pop, .u-lib-menu')) {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };
  // Arrow keys on a row: Down and Up walk the rows; Up from the first goes back to the search box.
  const arrow = (ev: KeyboardEvent, i: number) => {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return false;
    const rows = rowButtons();
    const to = i + (ev.key === 'ArrowDown' ? 1 : -1);
    ev.preventDefault();
    if (to < 0) document.querySelector<HTMLElement>('.w-paste')?.focus();
    else if (to < rows.length) rows[to]!.focus();
    return true;
  };

  const cell = (e: HistoryEntry, i: number) => {
    const ref = { kind: e.kind, id: e.id };
    const isSaved = saved.some((i) => refKey(i) === refKey(ref));
    const right = historyRight(e);
    const meta = historyMetaParts(e);
    const menu = libraryHandlers({
      entry: { kind: e.kind, id: e.id, name: e.label },
      name: e.label,
      actions: () => [{ id: 'remove', label: 'Remove from history', icon: <IconTrash size={20} aria-hidden="true" />, run: () => dropHistory(ref) }],
    });
    const rowTipProps = tip(inCall ? PLAYS_LATER : rowTip(e));
    return (
      <li key={refKey(ref)} className="wh-item">
        <button
          type="button"
          className="wh-play"
          aria-disabled={inCall || undefined}
          aria-label={`${e.label}. ${historyMeta(e)}${right.text ? `. ${right.text}` : ''}. Press Enter to play.`}
          tabIndex={i === Math.min(stop, items.length - 1) ? 0 : -1}
          {...rowTipProps}
          onClick={() => (inCall ? undefined : playHistory(e, false))}
          onFocus={(ev) => {
            setStop(i);
            rowTipProps.onFocus(ev);
          }}
          onContextMenu={menu.onContextMenu}
          onKeyDown={(ev) => (arrow(ev, i) ? undefined : void menu.onMenuKey(ev))}
        >
          <span className="wh-pic">
            <YtThumb src={rowThumb({ id: e.id, thumb: e.thumb ?? null })} className="wh-thumb" />
            {e.kind === 'live' ? <span className="wh-badge live">LIVE</span> : null}
            {e.kind === 'playlist' && e.index && e.count ? <span className="wh-badge">{`${e.index} / ${e.count}`}</span> : null}
          </span>
          <span className="wh-text">
            <RowTitle text={e.label} />
            <span className="wh-meta">
              {meta.lead ? `${meta.lead}, ` : ''}
              <span className="wh-when">{meta.when}</span>
            </span>
          </span>
          <span className={`wh-right${right.live ? ' live' : ''}`}>{right.text}</span>
        </button>
        <span className="wh-acts">
          <button type="button" className="wh-act wh-replay" aria-label={`Replay ${e.label} from the start`} {...tip(inCall ? PLAYS_LATER : 'Replay from the start')} aria-disabled={inCall || undefined} onClick={() => (inCall ? undefined : playHistory(e, true))}>
            <IconRefresh size={20} aria-hidden="true" />
          </button>
          {isSaved ? (
            <button type="button" className="wh-act wh-save saved" aria-label={`${e.label} is saved to the watch list`} aria-disabled="true" {...tip('Saved to the watch list')}>
              <IconCheck size={20} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="wh-act wh-save"
              aria-label={`Save ${e.label} to the watch list`}
              {...tip('Save to the watch list')}
              onClick={() => setError(saveHistory(e))}
            >
              <IconPlus size={20} aria-hidden="true" />
            </button>
          )}
        </span>
      </li>
    );
  };

  // Left and Right (and Home, End) move between the tabs and switch to the one they land on.
  const tabKey = (ev: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const to = ev.key === 'ArrowRight' ? (i + 1) % TABS.length : ev.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : ev.key === 'Home' ? 0 : ev.key === 'End' ? TABS.length - 1 : -1;
    if (to < 0) return;
    ev.preventDefault();
    pickHistoryTab(TABS[to]!);
    document.getElementById(`wh-tab-${TABS[to]}`)?.focus();
  };
  const tabButton = (t: HistoryTab) => {
    const on = tab === t;
    return (
      <button
        key={t}
        type="button"
        role="tab"
        id={`wh-tab-${t}`}
        className={`wh-tab${on ? ' on' : ''}`}
        aria-selected={on}
        // Only the selected tab's panel is in the page, so only that tab names it.
        aria-controls={on ? `wh-panel-${t}` : undefined}
        tabIndex={on ? 0 : -1}
        onClick={(ev) => {
          pickHistoryTab(t);
          // A tap (not Enter or Space) hands the focus back to the search box, so typing narrows the list at once.
          if (ev.detail > 0) document.querySelector<HTMLElement>('.w-paste')?.focus();
        }}
        onKeyDown={tabKey}
      >
        {t === 'played' ? <IconHistory size={18} stroke={1.9} aria-hidden="true" /> : <IconSearch size={18} stroke={1.9} aria-hidden="true" />}
        {t === 'played' ? 'Played' : 'Searched'}{' '}
        <span className="wh-tn">{t === 'played' ? items.length : searches}</span>
      </button>
    );
  };

  return (
    <div className="ws wh" role="region" aria-label="Watch history" onKeyDown={onKeyDown}>
      <div className="wh-bar">
        <div className="wh-tabs" role="tablist" aria-label="Watch history">
          {TABS.map(tabButton)}
        </div>
        <button type="button" className="ws-back" {...tip('Back to the watch list. The video keeps playing.')} onClick={onClose}>
          ← Watch list
        </button>
      </div>
      {tab === 'searched' ? (
        <SearchedTab typed={typed} onSearch={onSearch} id="wh-panel-searched" labelledBy="wh-tab-searched" />
      ) : (
        <div className="wh-tabpanel" role="tabpanel" id="wh-panel-played" aria-labelledby="wh-tab-played">
          {items.length === 0 ? (
            <div className="wh-empty">
              <b>Nothing played yet</b>
              <span>Videos you play on the wall show here for {HISTORY_DAYS} days, with where you stopped.</span>
            </div>
          ) : (
            <div className="ws-scroll wh-scroll" tabIndex={-1}>
              <ul className="wh-list" ref={listRef}>{items.map(cell)}</ul>
            </div>
          )}
        </div>
      )}
      {error ? (
        <div className="w-err" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}
