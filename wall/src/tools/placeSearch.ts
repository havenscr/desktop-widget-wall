import { create } from 'zustand';
import { invoke } from '../bridge/tauri';

/** One town the search found (the native side trims and rounds it; `region` is the state or county, when known). */
export interface FoundPlace {
  name: string;
  region?: string | null;
  country: string;
  latitude: number;
  longitude: number;
}

/** The words fit what the native search accepts: 2 to 60 characters after trimming. */
export const queryOk = (q: string): boolean => {
  const n = [...q.trim()].length;
  return n >= 2 && n <= 60;
};

export type SearchStatus = 'idle' | 'busy' | 'done' | 'failed' | 'short';

interface PlaceSearchState {
  query: string;
  status: SearchStatus;
  results: FoundPlace[];
  setQuery: (q: string) => void;
  /** Searches the typed words (native `wall2_place_search`). A newer search makes an older answer unwelcome. */
  find: () => Promise<void>;
  /** Back to an empty box, after a place was picked. */
  clear: () => void;
}

let latest = 0;

export const usePlaceSearch = create<PlaceSearchState>((set, get) => ({
  query: '',
  status: 'idle',
  results: [],
  setQuery: (query) => set({ query }),
  async find() {
    const query = get().query.trim();
    if (!queryOk(query)) {
      latest += 1;
      set({ status: 'short', results: [] });
      return;
    }
    const mine = ++latest;
    set({ status: 'busy' });
    try {
      const results = await invoke<FoundPlace[]>('wall2_place_search', { query });
      if (mine === latest) set({ status: 'done', results: Array.isArray(results) ? results.slice(0, 5) : [] });
    } catch {
      if (mine === latest) set({ status: 'failed', results: [] });
    }
  },
  clear() {
    latest += 1;
    set({ query: '', status: 'idle', results: [] });
  },
}));

/** The name saved with a picked place: "Name, Region" (80 characters at most, the saved name's limit). */
export function placeLabelOf(p: Pick<FoundPlace, 'name' | 'region'>): string {
  return [...(p.region ? `${p.name}, ${p.region}` : p.name)].slice(0, 80).join('').trim();
}
