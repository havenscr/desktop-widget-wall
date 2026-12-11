import { invoke } from '../../bridge/tauri';

/** One checklist item as `wall2_task_checklist` sends it: never the notes, only the item's own text (meta stripped, capped). */
export interface ChecklistItem {
  /** The item's place in the whole checklist; a tick names it. */
  index: number;
  text: string;
  done: boolean;
  depth: number;
  group: string | null;
  /** 0 before the first group, then one more for each `## Group` heading: two groups of one name are two folds. */
  fold: number;
  line_hash: string;
}

export interface ChecklistView {
  items: ChecklistItem[];
  block_hash: string;
  done: number;
  total: number;
  /** A tick was saved, but the notes the task app kept are not the notes sent. */
  warning?: string;
}

/** What every tick that no longer matches the notes says (the native side's words). */
export const CHECKLIST_CHANGED = 'The checklist changed; open it again';
/** A tick the task app took whose answer, and a read after it, did not show the line ticked (the native side's words). */
export const CHECKLIST_UNCONFIRMED = 'Saved, but could not confirm; open it again';
/** The reason shown when the task app did not answer; the tick may still have landed. */
export const NO_ANSWER_CHECKLIST = 'No answer from the task app; open the checklist again before ticking';

function reasonOf(e: unknown, lead: string): string {
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  const plain = text.trim();
  if (plain === '') return lead;
  return plain === 'Could not reach the service' ? NO_ANSWER_CHECKLIST : plain;
}

function isView(v: unknown): v is ChecklistView {
  const o = v as ChecklistView | null;
  return !!o && Array.isArray(o.items) && typeof o.block_hash === 'string' && typeof o.done === 'number' && typeof o.total === 'number';
}

/** The checklist of a task the board showed, read fresh. Rejects with an Error whose message is the plain reason. */
export async function readChecklist(id: string): Promise<ChecklistView> {
  if (typeof id !== 'string' || id.trim() === '') throw new Error('Unknown task');
  try {
    const v = await invoke<ChecklistView>('wall2_task_checklist', { id });
    if (!isView(v)) throw new Error('Could not read the checklist');
    return v;
  } catch (e) {
    throw new Error(reasonOf(e, 'Could not read the checklist'));
  }
}

/** Ticks or clears one item and resolves with the checklist as saved (new hashes included). */
export async function checkLine(id: string, item: Pick<ChecklistItem, 'index' | 'line_hash'>, blockHash: string, done: boolean): Promise<ChecklistView> {
  if (typeof id !== 'string' || id.trim() === '') throw new Error('Unknown task');
  try {
    const v = await invoke<ChecklistView>('wall2_task_check_line', { id, index: item.index, lineHash: item.line_hash, blockHash, done });
    if (!isView(v)) throw new Error('Could not save the tick');
    return v;
  } catch (e) {
    throw new Error(reasonOf(e, 'Could not save the tick'));
  }
}

/** One fold of the pop-out: a `## Group` and its items, or the items before the first group (name null, never folds). */
export interface ChecklistFold {
  name: string | null;
  /** The fold's key: its name and which fold of that name it is (the first `A` is `A#0`, the next `A#1`), so two groups of one name
   * fold apart and an open group stays open after the checklist is read again. */
  key: string;
  items: ChecklistItem[];
  done: number;
}

/** The items in their folds, in order. Each `## Group` heading starts a new fold, even one with the name of the group before it. */
export function foldsOf(items: ChecklistItem[]): ChecklistFold[] {
  const out: ChecklistFold[] = [];
  const seen = new Map<string, number>();
  let fold: number | null = null;
  for (const it of items) {
    const last = out[out.length - 1];
    if (!last || it.fold !== fold || last.name !== it.group) {
      const name = it.group === null ? '' : `g:${it.group}`;
      const n = seen.get(name) ?? 0;
      seen.set(name, n + 1);
      out.push({ name: it.group, key: `${name}#${n}`, items: [], done: 0 });
    }
    fold = it.fold;
    const f = out[out.length - 1];
    f.items.push(it);
    if (it.done) f.done++;
  }
  return out;
}

/** The groups open at first: the first group that has an open item; every other group shut (an all done group always shut). */
export function firstOpen(folds: ChecklistFold[]): Set<string> {
  const first = folds.find((f) => f.name !== null && f.done < f.items.length);
  return new Set(first ? [first.key] : []);
}

/** Where the Open | All choice is kept, per task. Only tasks set to All are listed. */
export const VIEW_KEY = 'wall2-checklist-all';
const VIEW_CAP = 300;

/** True when this task's pop-out shows ticked items too (the owner's last choice for it); Open is the default. */
export function readShowAll(id: string, storage: Pick<Storage, 'getItem'> = localStorage): boolean {
  try {
    const list: unknown = JSON.parse(storage.getItem(VIEW_KEY) ?? '[]');
    return Array.isArray(list) && list.includes(id);
  } catch {
    return false;
  }
}

/** Keeps the Open | All choice for one task; the oldest go past 300 tasks. */
export function writeShowAll(id: string, all: boolean, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): void {
  try {
    const raw: unknown = JSON.parse(storage.getItem(VIEW_KEY) ?? '[]');
    const list = (Array.isArray(raw) ? raw : []).filter((x): x is string => typeof x === 'string' && x !== id);
    if (all) list.push(id);
    storage.setItem(VIEW_KEY, JSON.stringify(list.slice(-VIEW_CAP)));
  } catch {
    // Storage full or blocked: the choice lasts while the pop-out is open.
  }
}

/** How a tick's outcome reaches the board: the counts for the card's pill, and a note for the board when the pop-out is gone. */
export interface TickOutcome {
  counts: (c: { done: number; total: number }) => void;
  /** A failure or warning that came back after the pop-out closed: the board's note shows it. */
  late: (text: string) => void;
  /** True while the pop-out that started the tick is still open (it then says the outcome itself). */
  alive: () => boolean;
}

/**
 * Runs one tick under the task's lock (`hold`) and settles its outcome whether or not the pop-out is still open: the counts always
 * reach the card, and a failure or warning after the pop-out closed goes to the board's note. Null, and nothing sent, while the task
 * is busy; else the tick's own promise, for the pop-out to show.
 */
export function saveTick(hold: (run: () => Promise<unknown>) => boolean, run: () => Promise<ChecklistView>, out: TickOutcome): Promise<ChecklistView> | null {
  let job: Promise<ChecklistView> | null = null;
  const ran = hold(() => {
    job = run().then(
      (v) => {
        out.counts({ done: v.done, total: v.total });
        if (v.warning && !out.alive()) out.late(`Checklist: ${v.warning}`);
        return v;
      },
      (e: unknown) => {
        if (!out.alive()) out.late(`Checklist: ${e instanceof Error && e.message !== '' ? e.message : 'Could not save the tick'}`);
        throw e;
      },
    );
    return job;
  });
  return ran ? job : null;
}

/** What a screen reader hears when an item is ticked or cleared. */
export function checkAnnouncement(done: boolean): string {
  return done ? 'Checklist item done' : 'Checklist item not done';
}
