import { create } from 'zustand';
import { useSignalStore } from '../signals/store';
import type { Meeting } from './model';

interface MeetStore {
  /** When the running call began (its first `since`), or null with no call. A change of the call's kind inside it does not change this. */
  callId: number | null;
  /** The meeting this call belongs to, kept until the call ends (the list no longer holds a meeting that has ended). */
  anchor: { callId: number; meeting: Meeting } | null;
  /** The meeting picked from the Today list (its `occurrenceId`), or null for the wall's own choice. Memory only. */
  pick: string | null;
  setPick: (id: string | null) => void;
  setAnchor: (callId: number, meeting: Meeting) => void;
}

export const useMeetStore = create<MeetStore>((set) => ({
  callId: useSignalStore.getState().call?.since ?? null,
  anchor: null,
  pick: null,
  setPick: (id) => set({ pick: id }),
  setAnchor: (callId, meeting) => set((s) => (s.callId === callId ? { anchor: { callId, meeting } } : s)),
}));

/** Tests: forget every choice. */
export function resetMeetStore(): void {
  useMeetStore.setState({ callId: useSignalStore.getState().call?.since ?? null, anchor: null, pick: null });
}

// A call's meeting lives as long as the call: it starts with the call and ends with it. A new kind inside the
// same call (Teams to Zoom) changes the signal's `since` but not the call, so nothing resets then.
useSignalStore.subscribe((s, prev) => {
  const was = prev.call !== null;
  const is = s.call !== null;
  if (!was && is) useMeetStore.setState({ callId: s.call!.since, anchor: null, pick: null });
  else if (was && !is) useMeetStore.setState({ callId: null, anchor: null });
});
