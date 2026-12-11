import type { TaskItem } from '../model';
import type { EstimateChoice } from './estimateTask';
import { ratedLane, type LaneId } from './model';
import type { MoveTarget } from './moveTask';
import { DELETE_ASK, NOTE_ASK } from './noteDelete';
import { STOP_REPEAT_ASK, dueDayOf, snoozeRows, type SnoozeSlot } from './snooze';

/** The glyph an item shows at its left (TaskMenu.tsx draws them). */
export type MenuIcon = 'open' | 'check' | 'quad' | 'clock' | 'est' | 'list' | 'note' | 'copy' | 'trash' | 'sun' | 'moon' | 'cal' | 'x';

/** What an item does when picked. Every write here has a command behind it already. */
export type MenuAction =
  | { kind: 'open' }
  | { kind: 'complete' }
  | { kind: 'move'; lane: MoveTarget }
  | { kind: 'estimate'; choice: EstimateChoice }
  | { kind: 'list'; list: string }
  | { kind: 'snooze'; slot: SnoozeSlot; stopRepeat?: boolean }
  /** The repeat confirm's "Keep it": nothing is written. */
  | { kind: 'keep' }
  | { kind: 'copy' }
  | { kind: 'note' }
  | { kind: 'delete' };

/** The flyouts the root menu opens. */
export type MenuSub = 'quadrant' | 'estimate' | 'list' | 'snooze';

export interface MenuItem {
  /** Unique within its menu; also the `data-item` the tests and the fit-check find it by. */
  id: string;
  label: string;
  icon?: MenuIcon;
  /** Small text at the right (a slot's time). */
  hint?: string;
  /** A rule above this item. */
  rule?: boolean;
  /** Drawn in the danger colour (Delete). */
  danger?: boolean;
  /** Shown, walked by the keys, never picked. */
  disabled?: boolean;
  /** The task's current value in a flyout (Quadrant, Estimate): a check mark; picking it only closes the menu. */
  checked?: boolean;
  /** Opens this flyout (a chevron at the right). */
  sub?: MenuSub;
  /** Opens the date panel in the flyout's place (Snooze's Pick a date; a chevron at the right). */
  panel?: 'date';
  /** A line of text, not an item (the repeat confirm's question): never focused or picked. */
  note?: boolean;
  /** A second step: picking this item turns the root menu into this question, with a button that writes and Back. */
  step?: string;
  /** The step's Back: goes back to the root menu. */
  back?: boolean;
  action?: MenuAction;
}

/** The lists a task can be moved to: every list the lists read named, but its own (case ignored). */
export function otherLists(task: TaskItem, lists: readonly string[]): string[] {
  const own = (task.list ?? '').trim().toLowerCase();
  return lists.filter((name) => name.trim() !== '' && name.trim().toLowerCase() !== own);
}

/**
 * The row menu, in AE Tasks' order (`topItems` in its menu.js) and the approved mockup's: Open, Complete; Quadrant, Snooze,
 * Estimate, Move to list; Turn into note, Copy title; Delete. Turn into note and Delete each ask first (`step`), and both are left
 * out on a row mirrored on the DevOps board (the card there would be left behind). Move to list is left out when there is no other
 * list to move to (AE does the same). Push to DevOps is not offered.
 */
export function topItems(task: TaskItem, lists: readonly string[]): MenuItem[] {
  const items: MenuItem[] = [
    { id: 'open', label: 'Open', icon: 'open', action: { kind: 'open' } },
    { id: 'complete', label: 'Complete', icon: 'check', action: { kind: 'complete' } },
    { id: 'quadrant', label: 'Quadrant', icon: 'quad', rule: true, sub: 'quadrant' },
    { id: 'snooze', label: 'Snooze', icon: 'clock', sub: 'snooze' },
    { id: 'estimate', label: 'Estimate', icon: 'est', sub: 'estimate' },
  ];
  if (otherLists(task, lists).length > 0) items.push({ id: 'list', label: 'Move to list', icon: 'list', sub: 'list' });
  const mirrored = task.devops === true;
  if (!mirrored) items.push({ id: 'note', label: 'Turn into note', icon: 'note', rule: true, step: NOTE_ASK, action: { kind: 'note' } });
  items.push({ id: 'copy', label: 'Copy title', icon: 'copy', rule: mirrored, action: { kind: 'copy' } });
  if (!mirrored) items.push({ id: 'delete', label: 'Delete', icon: 'trash', rule: true, danger: true, step: DELETE_ASK, action: { kind: 'delete' } });
  return items;
}

/** The root menu while an item's step shows: the question, the item itself (picking it writes), and Back. */
export function stepItems(item: MenuItem): MenuItem[] {
  const { step, ...go } = item;
  return [
    { id: 'step-ask', label: step ?? '', note: true },
    { ...go, id: `${item.id}-go`, rule: false },
    { id: 'step-back', label: 'Back', back: true },
  ];
}

const QUADRANTS: readonly { id: LaneId; label: string }[] = [
  { id: 'q1', label: 'Q1 Urgent + Important' },
  { id: 'q2', label: 'Q2 Urgent' },
  { id: 'q3', label: 'Q3 Important' },
  { id: 'q4', label: 'Q4 Neither' },
];

/** Quadrant: Q1 to Q4 (the task's own checked), then Clear, which leaves it unrated (checked when it is). */
export function quadrantItems(task: TaskItem): MenuItem[] {
  const here = ratedLane(task.quadrant);
  return [
    ...QUADRANTS.map(({ id, label }) => ({ id, label, checked: here === id, action: { kind: 'move', lane: id } as MenuAction })),
    { id: 'clear', label: 'Clear', rule: true, checked: here === null, action: { kind: 'move', lane: 'clear' } },
  ];
}

const ESTIMATES: readonly { id: Exclude<EstimateChoice, 'clear'>; label: string }[] = [
  { id: '15', label: '15m' },
  { id: '30', label: '30m' },
  { id: '45', label: '45m' },
  { id: '60plus', label: '60m+' },
];

/** Estimate: 15m, 30m, 45m, 60m+ (the task's own checked), then Clear (checked when it has none). */
export function estimateItems(task: TaskItem): MenuItem[] {
  const est = task.est ?? null;
  return [
    ...ESTIMATES.map(({ id, label }) => ({ id: `e${id}`, label, checked: est === id, action: { kind: 'estimate', choice: id } as MenuAction })),
    { id: 'eclear', label: 'Clear', rule: true, checked: est === null, action: { kind: 'estimate', choice: 'clear' } },
  ];
}

/** Move to list: every other list, in the lists read's order. */
export function listItems(task: TaskItem, lists: readonly string[]): MenuItem[] {
  return otherLists(task, lists).map((name, i) => ({ id: `l${i}`, label: name, action: { kind: 'list', list: name } }));
}

const SNOOZE_ICONS: Record<string, MenuIcon> = { later: 'sun', tonight: 'moon', tomorrow_am: 'clock', tomorrow_pm: 'clock' };

/**
 * Snooze, as the mockup (m-a): the slot rows `snoozeRows` offers at `now` (labels name the slot, hints resolve it), a rule, Pick a date
 * (the date panel) and Clear due. `confirm` (Rust found a repeat on Clear due) puts the question in Clear due's place, with Stop
 * repeating, which clears both, and Keep it.
 */
export function snoozeItems(task: TaskItem, now: Date, confirm = false): MenuItem[] {
  const rows: MenuItem[] = snoozeRows(dueDayOf(task), now).map((r) => ({
    id: `s-${r.key}`,
    label: r.label,
    hint: r.hint,
    icon: SNOOZE_ICONS[r.key] ?? 'cal',
    action: { kind: 'snooze', slot: r.slot },
  }));
  rows.push({ id: 's-pick', label: 'Pick a date', icon: 'cal', rule: true, panel: 'date' });
  if (!confirm) rows.push({ id: 's-clear', label: 'Clear due', icon: 'x', action: { kind: 'snooze', slot: 'clear' } });
  else
    rows.push(
      { id: 's-ask', label: STOP_REPEAT_ASK, note: true, rule: true },
      { id: 's-stop', label: 'Stop repeating', icon: 'x', danger: true, action: { kind: 'snooze', slot: 'clear', stopRepeat: true } },
      { id: 's-keep', label: 'Keep it', action: { kind: 'keep' } },
    );
  return rows;
}

/** The items of a flyout. `now` and `confirm` are Snooze's. */
export function subItems(sub: MenuSub, task: TaskItem, lists: readonly string[], now: Date = new Date(Date.now()), confirm = false): MenuItem[] {
  if (sub === 'quadrant') return quadrantItems(task);
  if (sub === 'estimate') return estimateItems(task);
  if (sub === 'snooze') return snoozeItems(task, now, confirm);
  return listItems(task, lists);
}
