import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { IconChevronRight, IconSearch, IconX } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { clearSearches, matchParts, matchSearches, pruneSearches, removeSearch, searchMeta, useSearchHistory, SEARCH_HISTORY_DAYS, type SearchEntry } from './searchHistory';

/** The words with the typed text lit (the first place it occurs). */
function Words({ words, typed }: { words: string; typed: string }) {
  const p = matchParts(words, typed);
  return (
    <span className="whs-words">
      {p ? (
        <>
          {p.before}
          <b>{p.hit}</b>
          {p.after}
        </>
      ) : (
        words
      )}
    </span>
  );
}

/**
 * The Searched tab of the Watch card's history panel: the word searches run from the box, newest first. A row (or its
 * chevron) runs the search again; its cross takes it out. While words are typed the rows narrow to the searches that hold
 * them, the match lit, and a hint says Enter searches YouTube for the typed words. The foot clears the history after one
 * inline question.
 */
export function SearchedTab({ field, typed, onSearch, id, labelledBy }: { field: RefObject<HTMLInputElement | null>; typed: string; onSearch: (words: string) => void; id: string; labelledBy: string }) {
  const items = useSearchHistory((s) => s.items);
  const shown = typed.trim() ? matchSearches(items, typed) : items;
  // The row that is the list's one tab stop (arrow keys move it).
  const [stop, setStop] = useState(0);
  const [asking, setAsking] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const backToClear = useRef(false);
  // After a row is taken out (or the history cleared), the focus goes to the row now in its place, else the one above, else the tab.
  const refocus = useRef<number | null>(null);
  useEffect(() => pruneSearches(), []);
  useEffect(() => {
    const at = refocus.current;
    if (at === null) return;
    refocus.current = null;
    const rows = rowButtons();
    if (rows.length) rows[Math.min(at, rows.length - 1)]!.focus();
    else document.getElementById(labelledBy)?.focus();
  });
  useEffect(() => {
    if (!backToClear.current || asking) return;
    backToClear.current = false;
    clearRef.current?.focus();
  });
  // A narrower list starts its tab stop at the top again.
  useEffect(() => setStop(0), [typed]);

  const rowButtons = () => [...(listRef.current?.querySelectorAll<HTMLElement>('button.whs-play') ?? [])];
  // Down and Up walk the rows; Up from the first goes back to the search box.
  const arrow = (ev: KeyboardEvent, i: number) => {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    const rows = rowButtons();
    const to = i + (ev.key === 'ArrowDown' ? 1 : -1);
    ev.preventDefault();
    if (to < 0) field.current?.focus();
    else if (to < rows.length) rows[to]!.focus();
  };
  const remove = (e: SearchEntry, i: number) => {
    refocus.current = i;
    removeSearch(e.words);
  };

  const row = (e: SearchEntry, i: number) => {
    const meta = searchMeta(e);
    return (
      <li key={e.words.toLowerCase()} className="whs-item">
        <button
          type="button"
          className="whs-play"
          aria-label={`${e.words}. ${meta}. Press Enter to search again.`}
          tabIndex={i === Math.min(stop, shown.length - 1) ? 0 : -1}
          onClick={() => onSearch(e.words)}
          onFocus={() => setStop(i)}
          onKeyDown={(ev) => arrow(ev, i)}
        >
          <span className="whs-ico">
            <IconSearch size={18} stroke={1.9} aria-hidden="true" />
          </span>
          <span className="whs-text">
            <Words words={e.words} typed={typed} />
            <span className="whs-meta">{meta}</span>
          </span>
        </button>
        <button type="button" className="whs-act whs-remove" aria-label={`Remove ${e.words} from search history`} {...tip('Remove from search history')} onClick={() => remove(e, i)}>
          <IconX size={16} stroke={2.2} aria-hidden="true" />
        </button>
        <button type="button" className="whs-act whs-go" aria-label={`Search YouTube for ${e.words} again`} {...tip('Search again')} onClick={() => onSearch(e.words)}>
          <IconChevronRight size={20} stroke={2.2} aria-hidden="true" />
        </button>
      </li>
    );
  };

  const typedWords = typed.trim();
  let foot = null;
  if (typedWords) {
    foot = (
      <div className="whs-hint">
        Press <kbd>Enter</kbd> to search YouTube for &ldquo;{typedWords}&rdquo;
      </div>
    );
  } else if (items.length && asking) {
    foot = (
      <div className="whs-foot asking">
        <span role="status">Clear all {items.length === 1 ? '1 search' : `${items.length} searches`}?</span>
        <span className="whs-ask">
          <button
            type="button"
            className="whs-clear go"
            onClick={() => {
              setAsking(false);
              refocus.current = 0;
              clearSearches();
            }}
          >
            Clear
          </button>
          <button
            type="button"
            className="whs-clear"
            autoFocus
            onClick={() => {
              // The focus goes back to the button that asked.
              backToClear.current = true;
              setAsking(false);
            }}
          >
            Keep
          </button>
        </span>
      </div>
    );
  } else if (items.length) {
    foot = (
      <div className="whs-foot">
        <span>Last {SEARCH_HISTORY_DAYS} days, newest first</span>
        <button type="button" className="whs-clear" ref={clearRef} onClick={() => setAsking(true)}>
          Clear search history
        </button>
      </div>
    );
  }

  return (
    <div className="wh-tabpanel" role="tabpanel" id={id} aria-labelledby={labelledBy}>
      {items.length === 0 ? (
        <div className="wh-empty">
          <b>No searches yet</b>
          <span>Searches you run show here for {SEARCH_HISTORY_DAYS} days.</span>
        </div>
      ) : shown.length === 0 ? (
        <div className="whs-none">No past searches with &ldquo;{typedWords}&rdquo;</div>
      ) : (
        <div className="ws-scroll wh-scroll whs-scroll" tabIndex={-1}>
          <ul className="whs-list" ref={listRef}>
            {shown.map(row)}
          </ul>
        </div>
      )}
      {foot}
    </div>
  );
}
