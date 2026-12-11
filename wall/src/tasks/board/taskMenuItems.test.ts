import { expect, it } from 'vitest';
import type { TaskItem } from '../model';
import { placeAtPoint, placeFlyout } from './MoveMenu';
import { DELETE_ASK, NOTE_ASK } from './noteDelete';
import { estimateItems, listItems, quadrantItems, stepItems, topItems } from './taskMenuItems';

const task = (extra: Partial<TaskItem> = {}): TaskItem => ({ id: 't1', title: 'Alpha', due_at: null, quadrant: 'q2', est: '30', list: 'Home', ...extra }) as TaskItem;

it('the root menu keeps AE Tasks order; Turn into note and Delete ask first; no Push to DevOps', () => {
  const items = topItems(task(), ['Home', 'Work']);
  expect(items.map((i) => i.label)).toEqual(['Open', 'Complete', 'Quadrant', 'Snooze', 'Estimate', 'Move to list', 'Turn into note', 'Copy title', 'Delete']);
  expect(items.filter((i) => i.rule).map((i) => i.id)).toEqual(['quadrant', 'note', 'delete']);
  expect(items.find((i) => i.id === 'snooze')).toMatchObject({ sub: 'snooze', icon: 'clock' });
  expect(items.find((i) => i.id === 'note')).toMatchObject({ step: NOTE_ASK, action: { kind: 'note' } });
  expect(items.find((i) => i.id === 'delete')).toMatchObject({ step: DELETE_ASK, danger: true, action: { kind: 'delete' } });
  expect(items.some((i) => i.disabled || i.hint !== undefined)).toBe(false);
  expect(items.every((i) => i.action !== undefined || i.sub !== undefined)).toBe(true);
  expect(items.some((i) => /devops/i.test(i.label))).toBe(false);
});

it('a row mirrored on the DevOps board has no Turn into note or Delete, and Copy title keeps the rule', () => {
  const items = topItems(task({ devops: true }), ['Home', 'Work']);
  expect(items.map((i) => i.id)).toEqual(['open', 'complete', 'quadrant', 'snooze', 'estimate', 'list', 'copy']);
  expect(items.filter((i) => i.rule).map((i) => i.id)).toEqual(['quadrant', 'copy']);
  expect(topItems(task({ devops: false }), []).map((i) => i.id)).toContain('delete');
});

it('a step is the question, the item again (which writes), and Back', () => {
  const del = topItems(task(), [])!.find((i) => i.id === 'delete')!;
  const step = stepItems(del);
  expect(step.map((i) => i.id)).toEqual(['step-ask', 'delete-go', 'step-back']);
  expect(step[0]).toMatchObject({ label: DELETE_ASK, note: true });
  expect(step[1]).toMatchObject({ label: 'Delete', danger: true, rule: false, action: { kind: 'delete' } });
  expect(step[1]!.step).toBeUndefined();
  expect(step[2]).toMatchObject({ label: 'Back', back: true });
  expect(step[2]!.action).toBeUndefined();
});

it('Move to list is left out when there is no other list, case ignored', () => {
  expect(topItems(task(), ['home']).some((i) => i.id === 'list')).toBe(false);
  expect(topItems(task(), []).some((i) => i.id === 'list')).toBe(false);
  expect(topItems(task({ list: undefined }), ['Home']).some((i) => i.id === 'list')).toBe(true);
  expect(listItems(task(), ['Home', 'Work', ' home ', 'Tax']).map((i) => i.label)).toEqual(['Work', 'Tax']);
  expect(listItems(task(), ['Work'])[0]!.action).toEqual({ kind: 'list', list: 'Work' });
});

it('Quadrant marks the task lane and offers Clear; an unrated task has Clear marked', () => {
  const q = quadrantItems(task());
  expect(q.map((i) => i.label)).toEqual(['Q1 Urgent + Important', 'Q2 Urgent', 'Q3 Important', 'Q4 Neither', 'Clear']);
  expect(q.filter((i) => i.checked).map((i) => i.id)).toEqual(['q2']);
  expect(q[4]).toMatchObject({ rule: true, action: { kind: 'move', lane: 'clear' } });
  expect(quadrantItems(task({ quadrant: null })).filter((i) => i.checked).map((i) => i.id)).toEqual(['clear']);
  expect(quadrantItems(task({ quadrant: 'zz' })).filter((i) => i.checked).map((i) => i.id)).toEqual(['clear']);
});

it('Estimate offers 15m, 30m, 45m, 60m+ and Clear, the current one marked', () => {
  const e = estimateItems(task());
  expect(e.map((i) => i.label)).toEqual(['15m', '30m', '45m', '60m+', 'Clear']);
  expect(e.map((i) => i.action)).toEqual(['15', '30', '45', '60plus', 'clear'].map((choice) => ({ kind: 'estimate', choice })));
  expect(e.filter((i) => i.checked).map((i) => i.label)).toEqual(['30m']);
  expect(estimateItems(task({ est: null })).filter((i) => i.checked).map((i) => i.label)).toEqual(['Clear']);
});

it('a menu opened at a point flips left at the right edge, above near the floor, and otherwise shifts to stay on the stage', () => {
  // Room everywhere: its top left at the point.
  expect(placeAtPoint({ x: 1000, y: 100 }, 340, 437, 588)).toEqual({ left: 1000, top: 100 });
  // Near the right edge (2552): to the left of the point.
  expect(placeAtPoint({ x: 2400, y: 100 }, 340, 437, 588)).toEqual({ left: 2060, top: 100 });
  // Near the floor with room above: above the point.
  expect(placeAtPoint({ x: 1000, y: 560 }, 340, 437, 588)).toEqual({ left: 1000, top: 123 });
  // No room above or below: shifted up just enough to sit on the floor.
  expect(placeAtPoint({ x: 1000, y: 300 }, 340, 437, 588)).toEqual({ left: 1000, top: 151 });
  // Off the left or top: inside the 8 px edge.
  expect(placeAtPoint({ x: -40, y: -10 }, 340, 437, 588)).toEqual({ left: 8, top: 8 });
  // A floor too low for the menu never pushes it off the top.
  expect(placeAtPoint({ x: 100, y: 100 }, 340, 437, 300).top).toBe(8);
});

it('a flyout sits beside its item, flips left past 2552 and moves up past the floor', () => {
  // Root at 1000 to 1340, item top 200: right of the root, first item level with the parent item.
  expect(placeFlyout({ left: 1000, right: 1340, top: 200 }, 300, 243, 588)).toEqual({ left: 1346, top: 193, flipped: false, maxHeight: 572 });
  // Root near the right edge: to the root's left.
  expect(placeFlyout({ left: 2100, right: 2440, top: 200 }, 300, 243, 588)).toEqual({ left: 1794, top: 193, flipped: true, maxHeight: 572 });
  // Exactly fits (1346 + 1200 = 2546 <= 2552): stays right.
  expect(placeFlyout({ left: 1000, right: 1340, top: 200 }, 1200, 100, 588).flipped).toBe(false);
  // An item low on the root: moved up so the foot stays on the floor.
  expect(placeFlyout({ left: 1000, right: 1340, top: 500 }, 300, 243, 588)).toEqual({ left: 1346, top: 345, flipped: false, maxHeight: 572 });
});

it('a flyout taller than the room above the floor is capped there (floor less 8 px top and bottom) and placed by that height', () => {
  // 24 lists at about 44 px each: 1062 px natural, capped to 572 (floor 588), its foot on the floor.
  expect(placeFlyout({ left: 1000, right: 1340, top: 300 }, 300, 1062, 588)).toEqual({ left: 1346, top: 16, flipped: false, maxHeight: 572 });
  // Under a full ribbon the floor is lower in the band: the cap follows it.
  expect(placeFlyout({ left: 1000, right: 1340, top: 300 }, 300, 1062, 502).maxHeight).toBe(486);
  // A short flyout keeps its own height and place.
  expect(placeFlyout({ left: 1000, right: 1340, top: 300 }, 300, 200, 588).top).toBe(293);
});
