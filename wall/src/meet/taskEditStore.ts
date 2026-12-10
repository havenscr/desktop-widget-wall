import { create } from 'zustand';
import type { AddStep } from './addFlow';
import type { TaskDraft } from './taskDraft';

/** Where an open editor came from: an Ask answer's task card, or an item owed in mail on the brief's task view. */
export type EditOrigin = { kind: 'ask'; answerId: string } | { kind: 'owed'; id: string; meetingKey: string | null };

export interface Editing {
  origin: EditOrigin;
  draft: TaskDraft;
  /** One plain-text line on where the task came from. */
  source: string | null;
}

/** What became of an Ask answer's task card: added (with any writes that missed), or put away with Not now. */
export type AskResult = { kind: 'added'; title: string; draft: TaskDraft; missed: AddStep[] } | { kind: 'dismissed' };

interface TaskEditStore {
  /** Editor A in the brief card, or null. Save writes nothing: it hands the draft back to its origin. */
  editing: Editing | null;
  /** An Ask card's draft after Change and Save, by answer id. */
  askDrafts: Record<string, TaskDraft>;
  /** An owed item's draft after Save, waiting for its own Add button, with the meeting it belongs to. */
  owedDraft: { id: string; meetingKey: string | null; title: string; draft: TaskDraft } | null;
  /** Ask cards that were added or put away, by answer id, so a remount (a tab switch) never offers Add again. */
  askResults: Record<string, AskResult>;
  setAskResult: (answerId: string, r: AskResult) => void;
  open: (e: Editing) => void;
  close: () => void;
  save: (draft: TaskDraft) => void;
  clearOwed: () => void;
}

export const useTaskEdit = create<TaskEditStore>((set, get) => ({
  editing: null,
  askDrafts: {},
  owedDraft: null,
  askResults: {},
  setAskResult: (answerId, r) => set({ askResults: { ...get().askResults, [answerId]: r } }),
  open: (e) => set({ editing: e }),
  close: () => set({ editing: null }),
  save: (draft) => {
    const e = get().editing;
    if (!e) return;
    if (e.origin.kind === 'ask') set({ editing: null, askDrafts: { ...get().askDrafts, [e.origin.answerId]: draft } });
    else set({ editing: null, owedDraft: { id: e.origin.id, meetingKey: e.origin.meetingKey, title: draft.title, draft } });
  },
  clearOwed: () => set({ owedDraft: null }),
}));
