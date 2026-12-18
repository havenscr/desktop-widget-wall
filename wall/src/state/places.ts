import { create } from 'zustand';
import { isPlaceHidden, useConnectionsStore } from '../settings/connections';

export type PlaceId = 'work' | 'home' | 'unwind' | 'meet' | 'onair' | 'shelf' | 'tasks' | 'zen';
/** The places with a camera of their own (Zen borrows Unwind's). */
export type CameraPlace = Exclude<PlaceId, 'zen'>;

/** The places in the main group of the rail; Zen has its own button lower down. */
export const PLACES: readonly { id: PlaceId; label: string }[] = [
  { id: 'work', label: 'Work' },
  { id: 'home', label: 'Home' },
  { id: 'unwind', label: 'Unwind' },
];

interface PlaceState {
  active: PlaceId;
  /** The place Zen was opened from (Work until then); Leave goes back there. */
  from: CameraPlace;
  setActive: (id: PlaceId) => void;
  /** Set by `openDream`; Zen reads it once when it opens and starts in Dream. */
  zenDream: boolean;
  /**
   * Open Zen already dimmed. Unwind no longer has a Dream toggle; this stays for its other callers:
   * the Work deck's "dream" action (`work/wallActions.ts`), `?go=dream` in `boot.tsx` and the
   * gallery's dimmed screen.
   */
  openDream: () => void;
  /** Zen calls this once it has read `zenDream`. */
  takeZenDream: () => boolean;
}

export const usePlaceStore = create<PlaceState>((set, get) => ({
  active: 'work',
  from: 'work',
  zenDream: false,
  // A place whose rail key is hidden (nothing it shows is set up) is never opened: the request goes to Work.
  setActive: (rawId) =>
    set((s) => {
      const id = isPlaceHidden(rawId) ? 'work' : rawId;
      return { active: id, from: id === 'zen' && s.active !== 'zen' ? (s.active as CameraPlace) : s.from };
    }),
  openDream: () => {
    set({ zenDream: true });
    get().setActive('zen');
  },
  takeZenDream: () => {
    const was = get().zenDream;
    if (was) set({ zenDream: false });
    return was;
  },
}));

// An open place whose key hides at a later read falls back to Work; Zen's Leave target too.
useConnectionsStore.subscribe(() => {
  const { active, from } = usePlaceStore.getState();
  if (isPlaceHidden(active)) usePlaceStore.setState({ active: 'work' });
  if (isPlaceHidden(from)) usePlaceStore.setState({ from: 'work' });
});
