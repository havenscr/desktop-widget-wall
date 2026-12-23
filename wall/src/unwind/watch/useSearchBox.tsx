import { useEffect, useRef, useState, type ReactNode } from 'react';
import { tip } from '../../ui/HoverTip';
import { refKey, parseLink, type WatchRef } from './links';
import { PASTE_ERROR_MS } from './ownShared';
import { ADD_ERRORS } from './saved';
import { closeWatchSearch, isLinkText, runWatchSearch, searchTurn, wordsProblem } from './searchStore';
import { useWatchStore } from './store';

/** How long the offer of a second choice (the playlist a pasted video link also names) stays under the field. */
export const OFFER_MS = 20_000;

/**
 * What Enter in a Watch search box does, for the small card and the Library alike: words search YouTube through
 * `runWatchSearch`, a link or an @name is saved to the list (never searched), and what goes wrong or is offered next shows
 * as `lines`. `setText` empties the box after a save; `toField` puts the focus back in the box without opening anything.
 * `stay`: a save leaves what is open as it is (a channel's own box); otherwise the card goes back to its list.
 * `onSaved` is for a host with name fields of its own (the Library): it is told what a link saved, and the card's field stays shut.
 */
export function useSearchBox({ setText, toField, onSaved, stay = false }: { setText: (text: string) => void; toField: () => void; onSaved?: (ref: WatchRef) => void; stay?: boolean }): {
  /** Run or save what the box holds; true when a search was started. */
  submit: (text: string) => boolean;
  setError: (line: string | null) => void;
  showError: (line: string) => void;
  /** The box moved on (an edit, another search): the offer goes, and a name still being looked up no longer touches the box. */
  dropOffer: () => void;
  errLine: ReactNode;
  offerLine: ReactNode;
} {
  const [error, setError] = useState<string | null>(null);
  // The playlist a pasted video link also names, offered once (`known`: the video was in the list already); kept here, never saved.
  const [offer, setOffer] = useState<{ ref: WatchRef; known: boolean } | null>(null);
  const errTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const offerTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Counts edits and submissions: an @name looked up under an older number answers to nobody.
  const turn = useRef(0);
  useEffect(
    () => () => {
      turn.current += 1;
      clearTimeout(errTimer.current);
      clearTimeout(offerTimer.current);
    },
    [],
  );
  const dropOffer = () => {
    turn.current += 1;
    clearTimeout(offerTimer.current);
    setOffer(null);
  };
  const showError = (line: string) => {
    setError(line);
    clearTimeout(errTimer.current);
    errTimer.current = setTimeout(() => setError(null), PASTE_ERROR_MS);
  };
  const alreadySaved = (ref: WatchRef) => useWatchStore.getState().saved.some((i) => refKey(i) === refKey(ref));
  const showOffer = (ref: WatchRef, known: boolean) => {
    setOffer({ ref, known });
    offerTimer.current = setTimeout(() => setOffer(null), OFFER_MS);
  };

  const submit = (text: string): boolean => {
    const st = useWatchStore.getState();
    // Words search YouTube; a link is saved to the list.
    if (!isLinkText(text)) {
      if (!text.trim()) return false;
      dropOffer();
      const problem = wordsProblem(text);
      if (problem) {
        showError(problem);
        return false;
      }
      setError(null);
      void runWatchSearch(text);
      return true;
    }
    const parsed = parseLink(text);
    clearTimeout(errTimer.current);
    dropOffer();
    // A pasted @name is looked up first (signed in only); the refusal line says so when signed out.
    if (!parsed.ok && parsed.handle) {
      // An older line goes now: its timer has just been stopped, and an answer that comes too late touches nothing.
      setError(null);
      const mine = turn.current;
      const search = searchTurn();
      void st.addHandle(parsed.handle).then((refused) => {
        // The box was edited, used again or closed meanwhile (or a search ran in the other box): the channel is saved, and that is all.
        if (mine !== turn.current || search !== searchTurn()) return;
        if (refused) return showError(refused);
        setError(null);
        setText('');
        if (!stay) closeWatchSearch();
      });
      return false;
    }
    const refused = st.addLink(text, !onSaved);
    if (refused) {
      showError(refused);
      // A video already in the list can still bring a playlist that is not: the refusal stays as it is, the offer follows it.
      if (refused === ADD_ERRORS.dup && parsed.ok && parsed.alsoList && !alreadySaved(parsed.alsoList)) showOffer(parsed.alsoList, true);
    } else {
      setError(null);
      setText('');
      if (!stay) closeWatchSearch();
      if (parsed.ok) onSaved?.(parsed.ref);
      if (parsed.ok && parsed.alsoList && !alreadySaved(parsed.alsoList)) showOffer(parsed.alsoList, false);
    }
    return false;
  };

  const savePlaylist = () => {
    if (!offer) return;
    // The video's name field, if still open, stays open: only the list changes.
    const refused = useWatchStore.getState().addRef(offer.ref, false);
    dropOffer();
    if (refused) showError(refused);
    // The button goes with the offer: the focus moves on to the paste field rather than falling to the page.
    toField();
  };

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
  return { submit, setError, showError, dropOffer, errLine, offerLine };
}
