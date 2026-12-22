import { create } from 'zustand';
import { askAnything, type AskSource, type AskStructured } from '../bridge/ask';
import type { AskModel, AskTurn } from '../bridge/meetBrief';
import { cleanQuestion, errorWord, MAX_A } from '../meet/askModel';
import { dayOf, MAX_THREAD, MAX_TURNS, structuredOf } from './model';
import { askTasksField } from './askTasks';
import { useFollowups } from '../meet/followupsStore';

export type AskEntry =
  | { id: number; q: string; phase: 'asking'; at: number }
  | { id: number; q: string; phase: 'done'; a: string; model: AskModel; sources: AskSource[]; s?: AskStructured | null }
  | { id: number; q: string; phase: 'error'; word: string };

export type MeetView = 'today' | 'ask' | 'followups';

interface AskStore {
  /** The one thread, oldest first. Memory only: Clear, midnight and a restart empty it. */
  thread: AskEntry[];
  /** The local day the thread belongs to. */
  day: string;
  /** The Meet tab's right panel: the Today list, the chat, or the Follow-ups queue. */
  meetView: MeetView;
  /** How many times a tab was chosen, by a press or by Ask about this thread, so a page can tell a choice made on this visit. */
  viewChoices: number;
  /** A source row opened inside the panel (entry id and row), or null. */
  preview: { id: number; index: number } | null;
  /** Where focus goes when the switch next mounts (it was toggled, and toggling swaps the header it sits in). Taken once. */
  focusTo: 'switch' | null;
  /** Text to put in the Ask field once (Ask about this thread); taken by the chat when it mounts or the value changes. Never sent by itself. */
  draft: string | null;
  setDraft: (text: string | null) => void;
  /** The words in the Ask field, not sent yet. Held here so a panel that is swapped out for a moment gives them back; dropped on leaving Meet. */
  typed: string;
  /** The first words typed choose the Ask tab, as a press does, so a panel that opened on Ask by itself stays while they are written. */
  setTyped: (text: string) => void;
  /** Send a question; false when it is empty or one is already on its way. `key` is the meeting on screen, or null. */
  send: (raw: string, key: string | null) => boolean;
  /** Drop the question on its way; a late answer is ignored. */
  cancel: () => void;
  clear: () => void;
  /** Clears the thread when the day has turned since it began. */
  checkDay: (now?: number) => void;
  setMeetView: (v: MeetView, focus?: 'switch' | null) => void;
  /** Takes the focus request if it is `want`; true when it was. */
  takeFocus: (want: 'switch') => boolean;
  openPreview: (id: number, index: number) => void;
  closePreview: () => void;
}

let run = 0;
let nextId = 1;

/** The pairs that go with the next question: the last six answered ones. */
export const turnsOf = (thread: AskEntry[]): AskTurn[] =>
  thread
    .filter((e): e is Extract<AskEntry, { phase: 'done' }> => e.phase === 'done')
    .map((e) => ({ q: e.q, a: e.a }))
    .slice(-MAX_TURNS);

export const useAskStore = create<AskStore>((set, get) => ({
  thread: [],
  day: dayOf(Date.now()),
  meetView: 'today',
  viewChoices: 0,
  preview: null,
  focusTo: null,
  draft: null,
  setDraft: (text) => set({ draft: text }),
  typed: '',
  setTyped: (text) => set((s) => (text && !s.typed ? { typed: text, meetView: 'ask', viewChoices: s.viewChoices + 1 } : { typed: text })),
  send: (raw, key) => {
    get().checkDay();
    const q = cleanQuestion(raw);
    if (!q || get().thread.some((e) => e.phase === 'asking')) return false;
    const mine = ++run;
    const id = nextId++;
    const turns = turnsOf(get().thread);
    set((s) => ({ thread: [...s.thread, { id, q, phase: 'asking' as const, at: Date.now() }].slice(-MAX_THREAD), preview: null }));
    const settle = (entry: AskEntry) => {
      // A new day first: an answer that comes back after midnight belongs to yesterday's thread and is dropped.
      get().checkDay();
      if (run !== mine) return;
      set((s) => ({ thread: s.thread.map((e) => (e.id === id ? entry : e)) }));
    };
    // The open tasks from Meet's last board read go along as context (none until a read answers).
    askAnything(q, turns, key, askTasksField(useFollowups.getState().openTasks, new Date())).then(
      (out) => {
        const a = typeof out?.a === 'string' ? out.a.slice(0, MAX_A) : '';
        if (!a) return settle({ id, q, phase: 'error', word: errorWord('failed') });
        const model: AskModel = out.model === 'Sonnet' || out.model === 'Opus' ? out.model : 'Claude';
        const sources = Array.isArray(out.sources) ? out.sources.slice(0, 5) : [];
        settle({ id, q, phase: 'done', a, model, sources, s: structuredOf(out.s) });
      },
      (e) => settle({ id, q, phase: 'error', word: errorWord(e) }),
    );
    return true;
  },
  cancel: () => {
    run++;
    set((s) => ({ thread: s.thread.filter((e) => e.phase !== 'asking') }));
  },
  clear: () => {
    run++;
    set({ thread: [], preview: null, day: dayOf(Date.now()) });
  },
  checkDay: (now = Date.now()) => {
    if (get().day !== dayOf(now)) {
      run++;
      set({ thread: [], preview: null, day: dayOf(now) });
    }
  },
  setMeetView: (v, focus = null) => set((s) => ({ meetView: v, focusTo: focus, viewChoices: s.viewChoices + 1 })),
  takeFocus: (want) => {
    if (get().focusTo !== want) return false;
    set({ focusTo: null });
    return true;
  },
  openPreview: (id, index) => set({ preview: { id, index } }),
  closePreview: () => set({ preview: null }),
}));

/** Tests: back to a fresh app (no thread, Today on Meet). */
export function resetAsk(): void {
  run++;
  useAskStore.setState({ thread: [], day: dayOf(Date.now()), meetView: 'today', viewChoices: 0, preview: null, focusTo: null, draft: null, typed: '' });
}
