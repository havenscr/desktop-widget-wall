import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { IconSearch, IconX } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { useListenSource } from '../spotify/model';

/**
 * The music card's one header row: the card owns the row (`.sp-top`), and the library on screen (Spotify's or YouTube Music's)
 * puts its tabs and its search icon into it through this slot. With no slot (a library drawn on its own) they sit inline.
 */
export interface HeaderSlots {
  /** Where the tabs (or the open search field) go: right after the service pair. */
  tabs: HTMLElement | null;
  /** Where the search icon goes: the last thing in the row, after the Play on chip (so Tab follows what the eye does). */
  end: HTMLElement | null;
}
const HeaderSlot = createContext<HeaderSlots | null>(null);
export const HeaderSlotProvider = HeaderSlot.Provider;

export function InHeader({ at, children }: { at: 'tabs' | 'end'; children: ReactNode }) {
  const slots = useContext(HeaderSlot);
  const slot = slots ? slots[at] : null;
  return slot ? createPortal(children, slot) : <>{children}</>;
}

/**
 * The words in the search field, shared by the two services while their card is up, so a switch carries the latest ones
 * over. null until a field has held something; '' once it was cleared.
 */
interface SharedDraft {
  text: string | null;
  set: (text: string) => void;
  takeTransfer: () => string | null;
}
const Draft = createContext<SharedDraft | null>(null);

export function SearchDraftProvider({ onText, children }: { onText?: (text: string) => void; children: ReactNode }) {
  const text = useListenSource((s) => s.searchDraft);
  const setText = useListenSource((s) => s.setSearchDraft);
  const takeTransfer = useListenSource((s) => s.takeSearchTransfer);
  const set = (next: string) => {
    setText(next);
    onText?.(next);
  };
  return <Draft.Provider value={{ text, set, takeTransfer }}>{children}</Draft.Provider>;
}

/**
 * The field's words: the card's shared draft, or the library's own state when it is drawn on its own. `own` is what the
 * library already holds, shown (and shared) while the card has no draft yet. `shared` is the card's draft as it is.
 */
export function useSearchDraft(own: string) {
  const card = useContext(Draft);
  const [local, setLocal] = useState(own);
  useEffect(() => {
    if (card && card.text === null && own) card.set(own);
    // Once, as the library arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { text: card ? (card.text ?? own) : local, setText: card ? card.set : setLocal, takeTransfer: card?.takeTransfer ?? (() => null) };
}

/**
 * Search as one icon at the right of the header row. A tap opens the field over the library tabs; clearing it, the close
 * button or Escape brings the tabs back and puts focus on the icon. `onClose` is called whenever the field closes, so the
 * service drops its words.
 */
export function useHeaderSearch(onClose: () => void, startOpen = false) {
  const [open, setOpen] = useState(startOpen);
  const icon = useRef<HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const back = useRef(false);
  // Focus goes to the field as it opens, and back to the icon as it closes (never on the first draw).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (open) {
      // A field that is disabled (a spent quota) cannot take focus: the close button does, so focus never falls to the page.
      const field = input.current;
      (field && !field.disabled ? field : field?.closest('label')?.querySelector<HTMLElement>('.sp-sclose'))?.focus();
    }
    else if (back.current) {
      back.current = false;
      icon.current?.focus();
    }
  }, [open]);
  /** `refocus` false closes without moving focus to the icon (when the icon is not shown, the caller places focus). */
  const close = (refocus?: unknown) => {
    back.current = refocus !== false;
    setOpen(false);
    onClose();
  };
  return { open, show: () => setOpen(true), close, icon, input };
}

export type HeaderSearchState = ReturnType<typeof useHeaderSearch>;

/** The search icon (a 40 px round button) that opens the field. */
export function SearchIcon({ what, search }: { what: string; search: { open: boolean; show: () => void; icon: RefObject<HTMLButtonElement | null> } }) {
  return (
    <button ref={search.icon} type="button" className="hd-item sp-sbtn" aria-label={`Search ${what}`} aria-expanded={search.open} {...tip(`Search ${what}`)} onClick={search.show}>
      <IconSearch size={20} stroke={1.8} aria-hidden="true" />
    </button>
  );
}

/** The close button inside an open field. */
export function CloseSearch({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className="sp-sclose" aria-label="Close search" {...tip('Close search')} onClick={onClose}>
      <IconX size={20} stroke={1.8} aria-hidden="true" />
    </button>
  );
}

/** Escape in the field closes the search. */
export const escapeCloses = (close: () => void) => (e: ReactKeyboardEvent<HTMLInputElement>) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  close();
};
