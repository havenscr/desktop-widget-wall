import { create } from 'zustand';
import type { BriefOverlap } from '../bridge/meetBrief';

/**
 * The brief's overlap list for the meeting on screen, handed from the card (which reads the brief) to the hero (which draws
 * the amber flag), so the brief is read once. Memory only.
 */
interface OverlapStore {
  key: string | null;
  overlap: BriefOverlap[];
  set: (key: string | null, overlap: BriefOverlap[]) => void;
}

export const useOverlapStore = create<OverlapStore>((set) => ({
  key: null,
  overlap: [],
  set: (key, overlap) => set({ key, overlap }),
}));

/** The overlap for this meeting (its `occurrenceKey`); empty for any other. */
export function useOverlap(key: string | null | undefined): BriefOverlap[] {
  return useOverlapStore((s) => (key && s.key === key ? s.overlap : EMPTY));
}

const EMPTY: BriefOverlap[] = [];
