import { useEffect, useRef, useState, type ReactNode } from 'react';
import { tip } from '../../ui/HoverTip';
import { refKey, parseLink, type WatchRef } from './links';
import { PASTE_ERROR_MS } from './ownShared';
import { ADD_ERRORS } from './saved';
import { closeWatchSearch, isLinkText, runWatchSearch, wordsProblem } from './searchStore';
import { useWatchStore } from './store';

/** How long the offer of a second choice (the playlist a pasted video link also names) stays under the field. */
export const OFFER_MS = 20_000;

/**
 * What Enter in a Watch search box does, for the small card and the Library alike: words search YouTube through
 * `runWatchSearch`, a link or an @name is saved to the list (never searched), and what goes wrong or is offered next shows
 * as `lines`. `setText` empties the box after a save; `toField` puts the focus back in the box without opening anything.
 */
export function useSearchBox({ setText, toField }: { setText: (text: string) => void; toField: () => void }): {
  /** Run or save what the box holds; true when a search was started. */
  submit: (text: string) => boolean;
  setError: (line: string | null) => void;
  showError: (line: string) => void;
  dropOffer: () => void;
  errLine: ReactNode;
  offerLine: ReactNode;
} {
  const [error, setError] = useState<string | null>(null);
  // The playlist a pasted video link also names, offered once (`known`: the video was in the list already); kept here, never saved.
  const [offer, setOffer] = useState<{ ref: WatchRef; known: boolean } | null>(null);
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
      void st.addHandle(parsed.handle).then((refused) => {
        if (refused) return showError(refused);
        setError(null);
        setText('');
        closeWatchSearch();
      });
      return false;
    }
    const refused = st.addLink(text);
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
