import { afterEach, expect, it } from 'vitest';
import { mocks } from '../bridge/tauri';
import { addFromClick, boardReadDone, isLocked, missedLine, partialOf, resetLocksForTests, settleLock, tryLock } from './addFlow';
import { RECENT_KEY } from './followupsModel';
import type { TaskDraft } from './taskDraft';

const NOW = new Date(2026, 11, 9, 10, 57);
const KNOWN = {
  lists: ['AE Work'],
  tags: [{ label: 'Northwind', key: 'northwind' }],
};
const DRAFT: TaskDraft = {
  title: ' Send the revised quote ',
  due: '2026-12-11',
  time: '13:00',
  allDay: false,
  quadrant: 'q1',
  estimate: '30',
  list: 'AE Work',
  tags: ['northwind'],
};
const CLICK = { type: 'click' };

afterEach(() => {
  mocks.clear();
  resetLocksForTests();
  localStorage.removeItem(RECENT_KEY);
});

function record() {
  const calls: [string, unknown][] = [];
  for (const c of ['wall2_task_add', 'wall2_task_estimate', 'wall2_task_tags', 'wall2_task_list']) {
    mocks.set(c, (a) => {
      calls.push([c, a]);
      return c === 'wall2_task_add' ? 'new-1' : c === 'wall2_task_tags' ? [] : undefined;
    });
  }
  return calls;
}

it('one add is the add command, then estimate, tags and list on the new id, in that order', async () => {
  const calls = record();
  await expect(addFromClick(CLICK, 'k:m1:0', DRAFT, KNOWN, NOW)).resolves.toEqual({ id: 'new-1', missed: [] });
  expect(calls).toEqual([
    [
      'wall2_task_add',
      {
        title: 'Send the revised quote',
        lane: 'q1',
        due: 'date:2026-12-11',
        time: '13:00',
      },
    ],
    ['wall2_task_estimate', { id: 'new-1', estimate: '30' }],
    ['wall2_task_tags', { id: 'new-1', tags: ['northwind'] }],
    ['wall2_task_list', { id: 'new-1', list: 'AE Work' }],
  ]);
  // The new title counts as recently done for the follow-ups dedupe.
  expect(localStorage.getItem(RECENT_KEY)).toContain('send the revised quote');
});

it('an all-day or dateless draft sends no time, and empty parts are not written', async () => {
  const calls = record();
  await addFromClick(CLICK, 'a', { ...DRAFT, allDay: true, estimate: null, tags: [], list: null }, KNOWN, NOW);
  await addFromClick(
    CLICK,
    'b',
    {
      ...DRAFT,
      due: null,
      time: null,
      allDay: false,
      estimate: null,
      tags: [],
      list: null,
    },
    KNOWN,
    NOW,
  );
  expect(calls).toEqual([
    [
      'wall2_task_add',
      {
        title: 'Send the revised quote',
        lane: 'q1',
        due: 'date:2026-12-11',
        time: null,
      },
    ],
    ['wall2_task_add', { title: 'Send the revised quote', lane: 'q1', due: null, time: null }],
  ]);
});

it('a write after the add that fails is reported, and the task still counts as added', async () => {
  record();
  mocks.set('wall2_task_list', () => {
    throw new Error('Unknown list');
  });
  mocks.set('wall2_task_estimate', () => {
    throw new Error('The service answered 500');
  });
  await expect(addFromClick(CLICK, 'x', DRAFT, KNOWN, NOW)).resolves.toEqual({
    id: 'new-1',
    missed: ['estimate', 'list'],
  });
  expect(missedLine(['estimate', 'list'])).toBe('Added; the estimate and the list were not set');
  expect(missedLine(['tags'])).toBe('Added; the tags were not set');
  expect(missedLine(['list'])).toBe('Added; the list was not set');
  expect(missedLine([])).toBeNull();
});

it('a failed add shows a fixed reason, never the raw text', async () => {
  mocks.set('wall2_task_add', () => {
    throw new Error('<b>raw</b> server text');
  });
  await expect(addFromClick(CLICK, 'y', DRAFT, KNOWN, NOW)).rejects.toThrow('Could not add the task');
});

it('the Add locks per suggestion id until a board read that started after it', async () => {
  const calls = record();
  const first = addFromClick(CLICK, 'k:m1:1', DRAFT, KNOWN, NOW);
  // A double press while the first is in flight makes no second task.
  await expect(addFromClick(CLICK, 'k:m1:1', DRAFT, KNOWN, NOW)).resolves.toBeNull();
  await first;
  expect(calls.filter(([c]) => c === 'wall2_task_add')).toHaveLength(1);
  expect(isLocked('k:m1:1')).toBe(true);
  // A read that started before the lock leaves it; one after frees it.
  boardReadDone(0);
  expect(isLocked('k:m1:1')).toBe(true);
  boardReadDone(Date.now() + 1);
  expect(isLocked('k:m1:1')).toBe(false);
  expect(tryLock('other')).toBe(true);
  expect(tryLock('other')).toBe(false);
  // Still running: no read frees it, whenever it started.
  boardReadDone(Date.now() + 60_000);
  expect(isLocked('other')).toBe(true);
  settleLock('other');
});

it('a board read that starts and ends while the POST is pending never frees the lock', async () => {
  let land: (id: string) => void = () => undefined;
  mocks.set('wall2_task_add', () => new Promise<string>((r) => (land = r)));
  for (const c of ['wall2_task_estimate', 'wall2_task_tags', 'wall2_task_list']) mocks.set(c, () => (c === 'wall2_task_tags' ? [] : undefined));
  const first = addFromClick(CLICK, 'k:m9:1', DRAFT, KNOWN, NOW);
  await new Promise((r) => setTimeout(r, 2));
  // A read starts after the press, before the POST lands, and finishes.
  boardReadDone(Date.now());
  expect(isLocked('k:m9:1')).toBe(true);
  await expect(addFromClick(CLICK, 'k:m9:1', DRAFT, KNOWN, NOW)).resolves.toBeNull();
  land('new-9');
  await first;
  // That read started before the chain settled: the lock holds until a later read.
  boardReadDone(Date.now() - 1);
  expect(isLocked('k:m9:1')).toBe(true);
  await new Promise((r) => setTimeout(r, 2));
  boardReadDone(Date.now());
  expect(isLocked('k:m9:1')).toBe(false);
});

it('anything but a click is refused, and so is a bad draft', async () => {
  const calls = record();
  await expect(addFromClick({ type: 'keydown' }, 'z', DRAFT, KNOWN, NOW)).rejects.toThrow('Add runs from a click only');
  await expect(addFromClick({ type: 'effect' }, 'z', DRAFT, KNOWN, NOW)).rejects.toThrow();
  await expect(addFromClick(CLICK, 'z', { ...DRAFT, list: 'Secret' }, KNOWN, NOW)).rejects.toThrow('Pick a list');
  expect(calls).toEqual([]);
  expect(isLocked('z')).toBe(false);
});

/** Every source file under src, tests left out, by its path from src. */
const SOURCES = Object.fromEntries(
  Object.entries(
    import.meta.glob('../**/*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>,
  )
    .filter(([p]) => !/\.test\.(ts|tsx)$/.test(p))
    .map(([p, src]) => [p.replace(/^\.\//, 'meet/').replace(/^\.\.\//, ''), src]),
);

it('only click handlers call the add: no effect, timer or load path does', () => {
  const files = Object.keys(SOURCES);
  expect(files.length).toBeGreaterThan(50);
  // The add command is invoked from the board's quick add and the Meet chain only.
  const invokers = files.filter((f) => SOURCES[f].includes("'wall2_task_add'"));
  expect(invokers.sort()).toEqual(['bridge/devMocks/tasks.ts', 'meet/addFlow.ts', 'tasks/board/addTask.ts']);
  // `addDraft` is private to addFlow and called from `addFromClick` alone.
  const flow = SOURCES['meet/addFlow.ts'];
  expect(flow).not.toMatch(/export\s+(async\s+)?function\s+addDraft/);
  expect(flow.match(/addDraft\(/g)).toHaveLength(2);
  // Every call of addFromClick (and of the list add that wraps it) sits in an onClick handler, never in an effect.
  for (const f of files) {
    const src = SOURCES[f];
    if (f.endsWith('addFlow.ts')) continue;
    const lines = src.split('\n');
    // The list add's own body: a function of a mouse event, itself pinned to onClick below.
    const start = lines.findIndex((l) => /const addPicked = async \(e: MouseEvent\) =>/.test(l));
    const end = start < 0 ? -1 : lines.findIndex((l, i) => i > start && /^  };$/.test(l));
    lines.forEach((line, i) => {
      if (!/addFromClick\(|addPicked\(/.test(line) || /^\s*(import|\/\/|\*)/.test(line) || /const addPicked = /.test(line)) return;
      if (/addFromClick\(/.test(line) && i > start && i < end) return;
      const near = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
      expect(near, `${f}:${i + 1}`).toMatch(/onClick=\{/);
    });
    expect(src, f).not.toMatch(/useEffect\([^)]*addFromClick/s);
  }
});

it('after a partial add, a later press re-runs only the missed writes on the same task and never adds again', async () => {
  const calls: [string, unknown][] = [];
  let tagsDown = true;
  mocks.set('wall2_task_add', (a) => (calls.push(['wall2_task_add', a]), 'made-1'));
  mocks.set('wall2_task_estimate', (a) => (calls.push(['wall2_task_estimate', a]), undefined));
  mocks.set('wall2_task_list', (a) => (calls.push(['wall2_task_list', a]), undefined));
  mocks.set('wall2_task_tags', (a) => {
    calls.push(['wall2_task_tags', a]);
    if (tagsDown) throw new Error('down');
    return [];
  });
  const first = await addFromClick(CLICK, 'k:m5:1', DRAFT, KNOWN, NOW);
  expect(first).toMatchObject({ id: 'made-1', missed: ['tags'] });
  expect(partialOf('k:m5:1')).toEqual({ id: 'made-1', missed: ['tags'] });
  // The lock frees on a later board read; the next press repairs.
  await new Promise((r) => setTimeout(r, 2));
  boardReadDone(Date.now());
  calls.length = 0;
  tagsDown = false;
  const again = await addFromClick(CLICK, 'k:m5:1', DRAFT, KNOWN, NOW);
  expect(again).toEqual({ id: 'made-1', missed: [], repaired: true });
  expect(calls).toEqual([['wall2_task_tags', { id: 'made-1', tags: ['northwind'] }]]);
  expect(partialOf('k:m5:1')).toBeNull();
});
