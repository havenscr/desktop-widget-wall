/**
 * The colour of a task list's dot. The task app's lists read (`/api/buckets`) gives a name and an id, no colour, so the
 * wall keys a fixed palette on the list name: the same name always gets the same colour, whatever order the lists come in.
 * Pure: no reads, no writes.
 */

/** Eight hues that read on the board's dark glass, apart from the quadrant colours of the lane tops. */
export const LIST_PALETTE: readonly string[] = ['#5aa9ff', '#c78bff', '#f4a259', '#ff7aa8', '#4fd1c5', '#9be15d', '#ffd166', '#8fa3ff'];

/** A small stable hash (FNV-1a, 32 bit) of the name, lower-cased and trimmed so "Home" and " home " match. */
function hash(name: string): number {
  let h = 0x811c9dc5;
  for (const ch of name.trim().toLowerCase()) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** The dot colour of a list name, or null for a task with no list (the dot is then a hollow ring). */
export function listColor(name: string | null | undefined): string | null {
  if (!name || name.trim() === '') return null;
  return LIST_PALETTE[hash(name) % LIST_PALETTE.length];
}
