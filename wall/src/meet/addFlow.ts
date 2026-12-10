import { invoke } from '../bridge/tauri';
import { addReason } from '../tasks/board/addTask';
import { noteRecentTask } from './followupsModel';
import { draftProblem, type KnownSets, type TaskDraft } from './taskDraft';

/**
 * Adding a task from Meet (a wrap-up or Catch up suggestion, a task Ask proposed). One add is `wall2_task_add` (title,
 * quadrant, due and time), then the existing writes for the estimate, the tags and the list: Rust registers the new id as
 * shown, so those writes pass its id check. There is no Undo (the task app has no delete call); the editor before Add is
 * the check. Each suggestion id locks on its first press until the next board read that starts after the add, so a slow
 * answer or a double press makes one task.
 */

/** The parts written after the add that may fail on their own; the task exists either way. */
export type AddStep = 'estimate' | 'tags' | 'list';

export interface AddResult {
  id: string;
  /** Writes after the add that did not land. */
  missed: AddStep[];
  /** True when this press only re-ran the writes an earlier add missed, on the task that add made. */
  repaired?: boolean;
}

/** What a second press on a locked id says: the first press is still landing, or the board has not caught up. */
export const LOCKED_NOTE = 'Already added or still adding; give the board a moment';

/**
 * A task that was made but whose later writes missed, by suggestion id. A later press on that id never adds again: it
 * re-runs only the missed writes on the same task.
 */
const partials = new Map<string, { id: string; draft: TaskDraft; missed: AddStep[] }>();

/** The task an earlier press made for this suggestion id, with the writes still missing, or null. */
export function partialOf(suggestionId: string): { id: string; missed: AddStep[] } | null {
  const p = partials.get(suggestionId);
  return p ? { id: p.id, missed: [...p.missed] } : null;
}

/**
 * Locked suggestion ids: `null` while the add chain is still running, then the time it settled (epoch ms). Only a board
 * read that started after the chain settled frees the lock, so a read that overlaps the POST can never free it early.
 */
const locks = new Map<string, number | null>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version += 1;
  for (const l of listeners) l();
}

export function subscribeLocks(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function locksVersion(): number {
  return version;
}

export function isLocked(id: string): boolean {
  return locks.has(id);
}

/** Locks a suggestion id; false when it is locked already (a second press). */
export function tryLock(id: string, now = Date.now()): boolean {
  void now;
  if (locks.has(id)) return false;
  locks.set(id, null);
  changed();
  return true;
}

/** The chain for a locked id settled (added, partly added or failed): from now a board read may free it. */
export function settleLock(id: string, at = Date.now()): void {
  if (!locks.has(id)) return;
  locks.set(id, at);
  changed();
}

/** A board read that started at `startedAt` finished: every lock taken before it is released. */
export function boardReadDone(startedAt: number): void {
  let any = false;
  for (const [id, at] of locks) {
    if (at !== null && at < startedAt) {
      locks.delete(id);
      any = true;
    }
  }
  if (any) changed();
}

/** Tests only. */
export function resetLocksForTests(): void {
  locks.clear();
  partials.clear();
  changed();
}

/** The writes after the add, for the steps given, on task `id`; returns the ones that missed. */
async function writeSteps(id: string, draft: TaskDraft, steps: readonly AddStep[]): Promise<AddStep[]> {
  const missed: AddStep[] = [];
  if (steps.includes('estimate') && draft.estimate !== null) await invoke('wall2_task_estimate', { id, estimate: draft.estimate }).catch(() => missed.push('estimate'));
  if (steps.includes('tags') && draft.tags.length > 0) await invoke('wall2_task_tags', { id, tags: draft.tags }).catch(() => missed.push('tags'));
  if (steps.includes('list') && draft.list !== null) await invoke('wall2_task_list', { id, list: draft.list }).catch(() => missed.push('list'));
  return missed;
}

const ALL_STEPS: readonly AddStep[] = ['estimate', 'tags', 'list'];

/** The add chain. Not exported: every add goes through `addFromClick`. */
async function addDraft(draft: TaskDraft): Promise<AddResult> {
  let id: unknown;
  try {
    id = await invoke<string>('wall2_task_add', {
      title: draft.title.trim(),
      lane: draft.quadrant,
      due: draft.due === null ? null : `date:${draft.due}`,
      time: draft.due !== null && !draft.allDay ? draft.time : null,
    });
  } catch (e) {
    throw new Error(addReason(e));
  }
  if (typeof id !== 'string' || id === '') throw new Error(addReason(null));
  // The task exists now: note its title at once, so the follow-ups dedupe sees it even if a later write fails.
  noteRecentTask(draft.title);
  const missed = await writeSteps(id, draft, ALL_STEPS);
  return { id, missed };
}

/** The event a click handler hands over: only a real click may add. */
export interface ClickLike {
  type: string;
}

/**
 * Adds one draft for one suggestion id, from a click handler only: anything but a click event is refused, a bad draft is
 * refused, and a locked id resolves to null without a write.
 */
export async function addFromClick(event: ClickLike, suggestionId: string, draft: TaskDraft, known: KnownSets, now = new Date()): Promise<AddResult | null> {
  if (!event || event.type !== 'click') throw new Error('Add runs from a click only');
  const problem = draftProblem(draft, known, now);
  if (problem) throw new Error(problem);
  if (!tryLock(suggestionId)) return null;
  try {
    const earlier = partials.get(suggestionId);
    if (earlier) {
      // The task exists: only the writes that missed run again, on that task, with the draft that made it.
      const missed = await writeSteps(earlier.id, earlier.draft, earlier.missed);
      if (missed.length > 0) partials.set(suggestionId, { ...earlier, missed });
      else partials.delete(suggestionId);
      return { id: earlier.id, missed, repaired: true };
    }
    const r = await addDraft(draft);
    if (r.missed.length > 0) partials.set(suggestionId, { id: r.id, draft, missed: r.missed });
    return r;
  } finally {
    settleLock(suggestionId);
  }
}

/** "Added; the estimate and list were not set" for writes that missed. */
export function missedLine(missed: AddStep[]): string | null {
  if (missed.length === 0) return null;
  const words = missed.map((m) => (m === 'tags' ? 'the tags' : `the ${m}`));
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return `Added; ${list} ${missed.length === 1 && missed[0] !== 'tags' ? 'was' : 'were'} not set`;
}
