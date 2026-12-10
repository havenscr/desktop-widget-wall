import { create } from 'zustand';
import type { TaskDraft } from './taskDraft';

/** Where an open editor came from: an Ask answer's task card, or an item owed in mail on the brief's task view. */
export type EditOrigin = { kind: 'ask'; answerId: string } | { kind: 'owed'; id: string };

export interface Editing {
  origin: EditOrigin;
  draft: TaskDraft;
  /** One plain-text line on where the task came from. */
  source: string | null;
}

interface TaskEditStore {
  /** Editor A in the brief card, or null. Save writes nothing: it hands the draft back to its origin. */
  editing: Editing | null;
  /** An Ask card's draft after Change and Save, by answer id. */
  askDrafts: Record<string, TaskDraft>;
  /** An owed item's draft after Save, waiting for its own Add button, by item id. */
  owedDraft: { id: string; title: string; draft: TaskDraft } | null;
  open: (e: Editing) => void;
  close: () => void;
  save: (draft: TaskDraft) => void;
  clearOwed: () => void;
}

export const useTaskEdit = create<TaskEditStore>((set, get) => ({
  editing: null,
  askDrafts: {},
  owedDraft: null,
  open: (e) => set({ editing: e }),
  close: () => set({ editing: null }),
  save: (draft) => {
    const e = get().editing;
    if (!e) return;
    if (e.origin.kind === 'ask') set({ editing: null, askDrafts: { ...get().askDrafts, [e.origin.answerId]: draft } });
    else set({ editing: null, owedDraft: { id: e.origin.id, title: draft.title, draft } });
  },
  clearOwed: () => set({ owedDraft: null }),
}));
