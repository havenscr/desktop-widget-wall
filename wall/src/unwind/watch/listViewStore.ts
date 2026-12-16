import { create } from 'zustand';
import { ALL_CHIP, DEFAULT_SORT, isChip, isGroupBy, isSort, type ChipId, type GroupBy, type ListSort } from './listView';

/** The chip and sort of the Watch list, kept for this viewer only. */
export const LISTVIEW_KEY = 'wall2-watch-listview';

/** How rows show: the plain list, small thumbnails, or large tiles. */
export type ListMode = 'list' | 'small' | 'large';
export const LIST_MODES: readonly ListMode[] = ['list', 'small', 'large'];
export function isMode(v: unknown): v is ListMode {
  return typeof v === 'string' && (LIST_MODES as readonly string[]).includes(v);
}

/** The card at rest has no room for large tiles. */
export type RestMode = Exclude<ListMode, 'large'>;
export const isRestMode = (v: unknown): v is RestMode => isMode(v) && v !== 'large';

/** Each size keeps its own view: the card at rest, the card while hovered, and the Library. Chip, sort and group are shared. */
interface Saved {
  chip: ChipId;
  sort: ListSort;
  rest: RestMode;
  hover: ListMode;
  library: ListMode;
  group: GroupBy;
}

export function parseListView(raw: string | null): Saved {
  const out: Saved = { chip: ALL_CHIP, sort: DEFAULT_SORT, rest: 'list', hover: 'small', library: 'large', group: 'none' };
  if (!raw) return out;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (v && typeof v === 'object') {
      if (isChip(v.chip)) out.chip = v.chip;
      if (isSort(v.sort)) out.sort = v.sort;
      // The one `mode` every size shared before is left out on purpose: each size starts at its own default.
      if (isRestMode(v.rest)) out.rest = v.rest;
      if (isMode(v.hover)) out.hover = v.hover;
      if (isMode(v.library)) out.library = v.library;
      if (isGroupBy(v.group)) out.group = v.group;
    }
  } catch {
    /* the defaults */
  }
  return out;
}

function load(): Saved {
  try {
    return parseListView(localStorage.getItem(LISTVIEW_KEY));
  } catch {
    return parseListView(null);
  }
}

function save(s: Saved): void {
  try {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ chip: s.chip, sort: s.sort, rest: s.rest, hover: s.hover, library: s.library, group: s.group }));
  } catch {
    /* kept for this session */
  }
}

interface ListViewState extends Saved {
  setChip: (chip: ChipId) => void;
  setSort: (sort: ListSort) => void;
  setRest: (rest: RestMode) => void;
  setHover: (hover: ListMode) => void;
  setLibrary: (library: ListMode) => void;
  setGroup: (group: GroupBy) => void;
}

export const useListView = create<ListViewState>((set, get) => ({
  ...load(),
  setChip: (chip) => {
    set({ chip });
    save(get());
  },
  setSort: (sort) => {
    set({ sort });
    save(get());
  },
  setRest: (rest) => {
    set({ rest });
    save(get());
  },
  setHover: (hover) => {
    set({ hover });
    save(get());
  },
  setLibrary: (library) => {
    set({ library });
    save(get());
  },
  setGroup: (group) => {
    set({ group });
    save(get());
  },
}));

/** Tests only. */
export function resetListView(): void {
  useListView.setState({ ...load() });
}
