import { useCallback, useRef, useState } from 'react';

/** Where the Now slots are kept: the task ids only, on this wall (nothing is sent to the task app). */
export const NOW_KEY = 'wall2.tasks.now';

/** Three slots, no fourth. */
export const NOW_MAX = 3;

/** The ids stored, defensively: an array of non-empty strings, no repeats, at most three. A bad value reads as empty. */
export function parseNow(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const id of v) if (typeof id === 'string' && id !== '' && !out.includes(id)) out.push(id);
    return out.slice(0, NOW_MAX);
  } catch {
    return [];
  }
}

export function readNow(): string[] {
  try {
    return parseNow(localStorage.getItem(NOW_KEY));
  } catch {
    return [];
  }
}

function writeNow(ids: string[]): void {
  try {
    localStorage.setItem(NOW_KEY, JSON.stringify(ids));
  } catch {
    /* storage can be blocked; the slots then last until the page closes */
  }
}

/** Put a task in the next free slot. Already in, or all three full: nothing changes (no fourth, no queue). */
export function addNow(ids: readonly string[], id: string): string[] {
  if (ids.includes(id) || ids.length >= NOW_MAX) return [...ids];
  return [...ids, id];
}

export function removeNow(ids: readonly string[], id: string): string[] {
  return ids.filter((x) => x !== id);
}

/** Keep only the ids that are still open tasks (a task done elsewhere or deleted frees its slot). */
export function pruneNow(ids: readonly string[], open: Iterable<string>): string[] {
  const set = new Set(open);
  return ids.filter((id) => set.has(id));
}

export interface NowSlots {
  /** Ids in the slots, in the order they went in. */
  ids: readonly string[];
  add: (id: string) => void;
  remove: (id: string) => void;
  /** Drop ids not in `open`; call on every board read. */
  prune: (open: Iterable<string>) => void;
}

/** The Now slots, kept in localStorage. */
export function useNowSlots(): NowSlots {
  const [ids, setIds] = useState<string[]>(readNow);
  const ref = useRef(ids);
  const set = useCallback((next: string[]) => {
    if (next.length === ref.current.length && next.every((x, i) => x === ref.current[i])) return;
    ref.current = next;
    writeNow(next);
    setIds(next);
  }, []);
  const add = useCallback((id: string) => set(addNow(ref.current, id)), [set]);
  const remove = useCallback((id: string) => set(removeNow(ref.current, id)), [set]);
  const prune = useCallback((open: Iterable<string>) => set(pruneNow(ref.current, open)), [set]);
  return { ids, add, remove, prune };
}
