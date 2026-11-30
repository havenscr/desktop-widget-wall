import { create } from 'zustand';
import { ALL_CHIP, DEFAULT_SORT, isChip, isGroupBy, isSort, type ChipId, type GroupBy, type ListSort } from './listView';

/** The chip and sort of the Watch list, kept for this viewer only. */
export const LISTVIEW_KEY = 'wall2-watch-listview';

/** How the grown card shows its rows: the plain list, small thumbnails, or large tiles. */
export type ListMode = 'list' | 'small' | 'large';
export const LIST_MODES: readonly ListMode[] = ['list', 'small', 'large'];
export function isMode(v: unknown): v is ListMode {
  return typeof v === 'string' && (LIST_MODES as readonly string[]).includes(v);
}

interface Saved {
  chip: ChipId;
  sort: ListSort;
  mode: ListMode;
  group: GroupBy;
}

export function parseListView(raw: string | null): Saved {
  const out: Saved = { chip: ALL_CHIP, sort: DEFAULT_SORT, mode: 'list', group: 'none' };
  if (!raw) return out;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (v && typeof v === 'object') {
      if (isChip(v.chip)) out.chip = v.chip;
      if (isSort(v.sort)) out.sort = v.sort;
      if (isMode(v.mode)) out.mode = v.mode;
      if (isGroupBy(v.group)) out.group = v.group;
    }
  } catch {
    /* the plain list */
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
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ chip: s.chip, sort: s.sort, mode: s.mode, group: s.group }));
  } catch {
    /* kept for this session */
  }
}

interface ListViewState extends Saved {
  setChip: (chip: ChipId) => void;
  setSort: (sort: ListSort) => void;
  setMode: (mode: ListMode) => void;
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
  setMode: (mode) => {
    set({ mode });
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
