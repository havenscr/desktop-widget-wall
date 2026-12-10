import { create } from 'zustand';
import { invoke } from '../bridge/tauri';
import type { TaskItem } from '../tasks/model';
import { boardReadDone } from './addFlow';
import { emptyState, ingest, loadFollowups, markHandled, pending, recentTitles, saveFollowups, type FollowupMeeting, type FollowupsState, type HandledHow, type QueueItem } from './followupsModel';

/**
 * The follow-ups queue for the whole wall (Meet's Follow-ups tab, the wrap-up card, Catch up and the rail count), kept in
 * localStorage. `readBoard` reads the open tasks (the dedupe) and, once it answers, frees the Add locks taken before it.
 */
interface FollowupsStore {
  state: FollowupsState;
  /** Titles of the open tasks from the last good board read. */
  openTitles: string[];
  /** The open tasks from the last good board read (Ask's task context and the brief's task list use them). */
  openTasks: TaskItem[];
  boardReadAt: number | null;
  see: (meeting: FollowupMeeting, followups: Parameters<typeof ingest>[2]) => void;
  handle: (ids: readonly string[], how: HandledHow) => void;
  readBoard: () => Promise<void>;
  reload: () => void;
}

export const useFollowups = create<FollowupsStore>((set, get) => ({
  state: typeof window === 'undefined' ? emptyState() : loadFollowups(),
  openTitles: [],
  openTasks: [],
  boardReadAt: null,
  see: (meeting, followups) => {
    const next = ingest(get().state, meeting, followups, Date.now());
    if (next === get().state) return;
    saveFollowups(next);
    set({ state: next });
  },
  handle: (ids, how) => {
    const next = markHandled(get().state, ids, how, Date.now());
    if (next === get().state) return;
    saveFollowups(next);
    set({ state: next });
  },
  readBoard: async () => {
    const startedAt = Date.now();
    try {
      const list = await invoke<TaskItem[]>('wall2_tasks_board');
      if (!Array.isArray(list)) return;
      set({ openTasks: list, openTitles: list.map((t) => t.title), boardReadAt: Date.now() });
      boardReadDone(startedAt);
    } catch {
      /* the dedupe keeps the last good read; locks stay until a read answers */
    }
  },
  reload: () => set({ state: loadFollowups() }),
}));

/** The pending follow-ups, deduped against the open tasks and the tasks the wall added or ticked done lately. */
export function selectPending(s: Pick<FollowupsStore, 'state' | 'openTitles'>): QueueItem[] {
  return pending(s.state, s.openTitles, recentTitles());
}

/** The count Meet's rail shows. */
export function usePendingCount(): number {
  return useFollowups((s) => selectPending(s).length);
}
