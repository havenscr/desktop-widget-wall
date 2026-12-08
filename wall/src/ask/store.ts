import { create } from 'zustand';
import { askAnything, type AskSource } from '../bridge/ask';
import type { AskModel, AskTurn } from '../bridge/meetBrief';
import { cleanQuestion, errorWord, MAX_A } from '../meet/askModel';
import { dayOf, MAX_THREAD, MAX_TURNS } from './model';

export type AskEntry =
  | { id: number; q: string; phase: 'asking'; at: number }
  | { id: number; q: string; phase: 'done'; a: string; model: AskModel; sources: AskSource[] }
  | { id: number; q: string; phase: 'error'; word: string };

interface AskStore {
  /** The one thread, oldest first. Memory only: Clear, midnight and a restart empty it. */
  thread: AskEntry[];
  /** The local day the thread belongs to. */
  day: string;
  /** The Meet tab's right panel: the Today list or the chat. */
  meetView: 'today' | 'ask';
  /** The chat as a panel at the right edge of any other tab. */
  overlay: boolean;
  /** A source row opened inside the panel (entry id and row), or null. */
  preview: { id: number; index: number } | null;
  /** Where focus goes when the chat or the switch next mounts: the field (opened from the rail key) or the switch (it
   * was toggled, and toggling swaps the header it sits in). Taken once. */
  focusTo: 'input' | 'switch' | null;
  /** Send a question; false when it is empty or one is already on its way. `key` is the meeting on screen, or null. */
  send: (raw: string, key: string | null) => boolean;
  /** Drop the question on its way; a late answer is ignored. */
  cancel: () => void;
  clear: () => void;
  /** Clears the thread when the day has turned since it began. */
  checkDay: (now?: number) => void;
  setMeetView: (v: 'today' | 'ask', focus?: 'input' | 'switch' | null) => void;
  setOverlay: (open: boolean, focus?: 'input' | null) => void;
  /** Takes the focus request if it is `want`; true when it was. */
  takeFocus: (want: 'input' | 'switch') => boolean;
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
  overlay: false,
  preview: null,
  focusTo: null,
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
    askAnything(q, turns, key).then(
      (out) => {
        const a = typeof out?.a === 'string' ? out.a.slice(0, MAX_A) : '';
        if (!a) return settle({ id, q, phase: 'error', word: errorWord('failed') });
        const model: AskModel = out.model === 'Sonnet' || out.model === 'Opus' ? out.model : 'Claude';
        const sources = Array.isArray(out.sources) ? out.sources.slice(0, 5) : [];
        settle({ id, q, phase: 'done', a, model, sources });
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
  setMeetView: (v, focus = null) => set({ meetView: v, focusTo: focus }),
  setOverlay: (open, focus = null) => set({ overlay: open, preview: null, focusTo: open ? focus : null }),
  takeFocus: (want) => {
    if (get().focusTo !== want) return false;
    set({ focusTo: null });
    return true;
  },
  openPreview: (id, index) => set({ preview: { id, index } }),
  closePreview: () => set({ preview: null }),
}));

/** Tests: back to a fresh app (no thread, Today on Meet, no panel). */
export function resetAsk(): void {
  run++;
  useAskStore.setState({ thread: [], day: dayOf(Date.now()), meetView: 'today', overlay: false, preview: null, focusTo: null });
}
