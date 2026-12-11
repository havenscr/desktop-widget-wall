import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('../../bridge/tauri', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { CHECKLIST_CHANGED, NO_ANSWER_CHECKLIST, VIEW_KEY, checkLine, firstOpen, foldsOf, readChecklist, readShowAll, saveTick, writeShowAll, type ChecklistItem, type ChecklistView } from './checklistTask';
import { CHECK_POP_W, placeChecklist } from './ChecklistPop';
import { marksWords, rowMarks } from '../model';

afterEach(() => invoke.mockReset());

const it_ = (index: number, group: string | null, done = false, fold = group === null ? 0 : 1): ChecklistItem => ({ index, text: `item ${index}`, done, depth: 0, group, fold, line_hash: index.toString(16).padStart(16, '0') });
const view = { items: [it_(0, null)], block_hash: 'b'.repeat(16), done: 0, total: 1 };

describe('readChecklist and checkLine', () => {
  it('read sends the id only and returns the view', async () => {
    invoke.mockResolvedValue(view);
    await expect(readChecklist('01ABC')).resolves.toEqual(view);
    expect(invoke).toHaveBeenCalledWith('wall2_task_checklist', { id: '01ABC' });
  });
  it('a tick sends the index, both hashes and the state', async () => {
    invoke.mockResolvedValue({ ...view, done: 1 });
    await checkLine('01ABC', view.items[0]!, view.block_hash, true);
    expect(invoke).toHaveBeenCalledWith('wall2_task_check_line', { id: '01ABC', index: 0, lineHash: view.items[0]!.line_hash, blockHash: view.block_hash, done: true });
  });
  it('says the native reasons plainly, and no answer as a re-read', async () => {
    invoke.mockRejectedValueOnce(CHECKLIST_CHANGED);
    await expect(checkLine('01ABC', view.items[0]!, view.block_hash, true)).rejects.toThrow(CHECKLIST_CHANGED);
    invoke.mockRejectedValueOnce('Could not reach the service');
    await expect(readChecklist('01ABC')).rejects.toThrow(NO_ANSWER_CHECKLIST);
    invoke.mockResolvedValueOnce({ nope: true });
    await expect(readChecklist('01ABC')).rejects.toThrow('Could not read the checklist');
  });
  it('a blank id never reaches the native side', async () => {
    await expect(readChecklist(' ')).rejects.toThrow('Unknown task');
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('folds', () => {
  it('keeps order, starts a fold at each group change, and counts done', () => {
    const f = foldsOf([it_(0, null), it_(1, 'A', true, 1), it_(2, 'A', false, 1), it_(3, 'B', true, 2), it_(4, 'A', false, 3)]);
    expect(f.map((x) => [x.name, x.items.length, x.done])).toEqual([
      [null, 1, 0],
      ['A', 2, 1],
      ['B', 1, 1],
      ['A', 1, 0],
    ]);
    expect(new Set(f.map((x) => x.key)).size).toBe(4);
  });
  it('keeps two adjacent groups of one name apart, keyed by name and occurrence', () => {
    const f = foldsOf([it_(0, 'A', false, 1), it_(1, 'A', false, 2), it_(2, 'B', false, 3), it_(3, 'A', true, 4)]);
    expect(f.map((x) => [x.name, x.items.length])).toEqual([
      ['A', 1],
      ['A', 1],
      ['B', 1],
      ['A', 1],
    ]);
    expect(f.map((x) => x.key)).toEqual(['g:A#0', 'g:A#1', 'g:B#0', 'g:A#2']);
    // Read again after a group was added above: the keys follow the names, so the open group stays the same group.
    const again = foldsOf([it_(0, 'New', false, 1), it_(1, 'A', false, 2), it_(2, 'A', false, 3)]);
    expect(again.map((x) => x.key)).toEqual(['g:New#0', 'g:A#0', 'g:A#1']);
  });
  it('opens only the first group with an open item', () => {
    const f = foldsOf([it_(0, 'Done', true), it_(1, 'Next'), it_(2, 'Later')]);
    expect([...firstOpen(f)]).toEqual([f[1]!.key]);
    expect([...firstOpen(foldsOf([it_(0, 'All', true)]))]).toEqual([]);
  });
});

describe('the Open | All choice', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };
  it('is Open by default and kept per task', () => {
    const s = store();
    expect(readShowAll('a', s)).toBe(false);
    writeShowAll('a', true, s);
    expect(readShowAll('a', s)).toBe(true);
    expect(readShowAll('b', s)).toBe(false);
    writeShowAll('a', false, s);
    expect(readShowAll('a', s)).toBe(false);
  });
  it('keeps the newest 300 and survives bad storage', () => {
    const s = store();
    for (let i = 0; i < 310; i++) writeShowAll(`t${i}`, true, s);
    expect(JSON.parse(s.m.get(VIEW_KEY)!)).toHaveLength(300);
    expect(readShowAll('t0', s)).toBe(false);
    s.m.set(VIEW_KEY, '{bad');
    expect(readShowAll('t309', s)).toBe(false);
  });
});

describe('placeChecklist', () => {
  it('sits right of the card, level with its top', () => {
    expect(placeChecklist({ left: 560, right: 1040, top: 120 }, CHECK_POP_W, 300, 588)).toEqual({ left: 1048, top: 120, flipped: false });
  });
  it('flips left near the right edge', () => {
    const p = placeChecklist({ left: 2080, right: 2540, top: 120 }, CHECK_POP_W, 300, 588);
    expect(p).toEqual({ left: 2080 - 8 - CHECK_POP_W, top: 120, flipped: true });
  });
  it('moves up to stay above the limit, never off the stage', () => {
    expect(placeChecklist({ left: 560, right: 1040, top: 500 }, CHECK_POP_W, 300, 588).top).toBe(288);
    expect(placeChecklist({ left: 560, right: 1040, top: 500 }, CHECK_POP_W, 900, 712).top).toBe(8);
  });
});

describe('row marks', () => {
  it('count the checklist and say it', () => {
    const task = { id: 't', title: 'T', due_at: null, due_is_all_day: false, quadrant: 'q1', checklist: { done: 9, total: 5 } };
    expect(rowMarks(task)).toMatchObject({ clDone: 5, clTotal: 5 });
    expect(marksWords({ ...task, checklist: { done: 2, total: 5 } })).toBe('2 of 5 checklist items');
  });
});

describe('saveTick', () => {
  const v = (done: number, warning?: string): ChecklistView => ({ items: [], block_hash: 'b'.repeat(16), done, total: 3, warning });
  const lock = () => {
    let held = false;
    return (run: () => Promise<unknown>) => {
      if (held) return false;
      held = true;
      void run().catch(() => undefined).finally(() => (held = false));
      return true;
    };
  };
  it('counts reach the card and a late failure reaches the board after the pop-out closed', async () => {
    const counts = vi.fn();
    const late = vi.fn();
    let open = true;
    const ok = saveTick(lock(), () => Promise.resolve(v(2)), { counts, late, alive: () => open });
    open = false;
    await ok;
    expect(counts).toHaveBeenCalledWith({ done: 2, total: 3 });
    expect(late).not.toHaveBeenCalled();
    const bad = saveTick(lock(), () => Promise.reject(new Error(CHECKLIST_CHANGED)), { counts, late, alive: () => open });
    await expect(bad).rejects.toThrow(CHECKLIST_CHANGED);
    expect(late).toHaveBeenCalledWith(`Checklist: ${CHECKLIST_CHANGED}`);
    const warned = saveTick(lock(), () => Promise.resolve(v(1, 'Saved, but the notes changed too')), { counts, late, alive: () => false });
    await warned;
    expect(late).toHaveBeenLastCalledWith('Checklist: Saved, but the notes changed too');
  });
  it('an open pop-out says its own failure, and a busy task sends nothing', async () => {
    const late = vi.fn();
    const run = vi.fn(() => Promise.reject(new Error('The service answered 500')));
    await expect(saveTick(lock(), run, { counts: vi.fn(), late, alive: () => true })).rejects.toThrow('500');
    expect(late).not.toHaveBeenCalled();
    const never = vi.fn(() => Promise.resolve(v(1)));
    expect(saveTick(() => false, never, { counts: vi.fn(), late, alive: () => true })).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });
});
