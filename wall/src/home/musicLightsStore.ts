import { useEffect } from 'react';
import { create } from 'zustand';
import { invoke } from '../bridge/tauri';
import { useVisible } from '../ui/useVisible';
import { hidesPill, type MusicLightsChange, type MusicLightsView } from './musicLightsModel';

/** How often the state is read while Home shows. */
export const MUSIC_LIGHTS_POLL_MS = 5000;

/** What `readFresh` found: a view read now, or the fixed word of the failure. */
export type FreshRead = { view: MusicLightsView } | { fail: string };

const word = (e: unknown): string => (typeof e === 'string' ? e : e instanceof Error ? e.message : 'failed');

export interface MusicLightsState {
  /** The last good read; null before one, and when the home app has no music lights (the pill hides). */
  view: MusicLightsView | null;
  /** The fixed word of the last failed read; cleared by a good one. A failed read keeps the last view. */
  readFail: string | null;
  /** A change is out: what it asks for, drawn at once over the last view. */
  pending: MusicLightsChange | null;
  /** The fixed word of the last failed change; cleared by the next change. */
  writeFail: string | null;
  /** The popup is open. */
  open: boolean;
  read: () => Promise<MusicLightsView | null>;
  /** One read that answers only for itself: the view it got now, or the word it failed with (never the last good view). */
  readFresh: () => Promise<FreshRead>;
  change: (c: MusicLightsChange) => Promise<boolean>;
  openSettings: () => Promise<void>;
  setOpen: (open: boolean) => void;
}

// Reads and writes are numbered: a read that started before a change ended never overwrites the change's answer.
let seq = 0;
let lastWriteAt = 0;

export const useMusicLights = create<MusicLightsState>((set, get) => ({
  view: null,
  readFail: null,
  pending: null,
  writeFail: null,
  open: false,
  async read() {
    const id = ++seq;
    try {
      const v = await invoke<MusicLightsView>('wall2_music_lights');
      if (id < lastWriteAt) return get().view;
      set({ view: v, readFail: null });
      return v;
    } catch (e) {
      if (id < lastWriteAt) return get().view;
      const w = word(e);
      set(hidesPill(w) ? { view: null, readFail: w, open: false } : { readFail: w });
      return hidesPill(w) ? null : get().view;
    }
  },
  async readFresh() {
    const id = ++seq;
    try {
      const v = await invoke<MusicLightsView>('wall2_music_lights');
      // A change that ended meanwhile answered with a newer view than this read.
      if (id < lastWriteAt) {
        const now = get().view;
        return now ? { view: now } : { fail: 'failed' };
      }
      set({ view: v, readFail: null });
      return { view: v };
    } catch (e) {
      const w = word(e);
      if (id >= lastWriteAt) set(hidesPill(w) ? { view: null, readFail: w, open: false } : { readFail: w });
      return { fail: w };
    }
  },
  async change(c) {
    if (get().pending) {
      set({ writeFail: 'busy' });
      return false;
    }
    set({ pending: c, writeFail: null });
    try {
      const v = await invoke<MusicLightsView>('wall2_music_lights_set', { ...c });
      lastWriteAt = ++seq;
      set({ view: v, pending: null, readFail: null });
      return true;
    } catch (e) {
      lastWriteAt = ++seq;
      set({ pending: null, writeFail: word(e) });
      return false;
    }
  },
  async openSettings() {
    set({ open: false });
    try {
      await invoke('wall2_music_lights_open_settings');
    } catch (e) {
      set({ writeFail: word(e) });
    }
  },
  setOpen(open) {
    set(open ? { open, writeFail: null } : { open });
  },
}));

/** The view with a change that is out drawn over it, so a click shows at once. */
export function shownView(s: Pick<MusicLightsState, 'view' | 'pending'>): MusicLightsView | null {
  if (!s.view) return null;
  if (!s.pending) return s.view;
  const p = s.pending;
  return { ...s.view, ...(p.on !== undefined ? { on: p.on } : {}), ...(p.auto !== undefined ? { auto: p.auto } : {}), ...(p.presetId !== undefined ? { presetId: p.presetId } : {}) };
}

/** Reads now and every `MUSIC_LIGHTS_POLL_MS` while the caller is mounted and the window shows. */
export function useMusicLightsPoll(enabled: boolean): void {
  const visible = useVisible();
  useEffect(() => {
    if (!enabled || !visible) return;
    void useMusicLights.getState().read();
    const id = setInterval(() => void useMusicLights.getState().read(), MUSIC_LIGHTS_POLL_MS);
    return () => clearInterval(id);
  }, [enabled, visible]);
}

export function resetMusicLights(): void {
  seq = 0;
  lastWriteAt = 0;
  useMusicLights.setState({ view: null, readFail: null, pending: null, writeFail: null, open: false });
}
