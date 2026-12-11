import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('../../bridge/tauri', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import type { TaskItem } from '../model';
import { ChecklistPop } from './ChecklistPop';
import { VIEW_KEY, type ChecklistItem, type ChecklistView } from './checklistTask';

const item = (index: number, text: string, done: boolean, group: string, fold: number): ChecklistItem => ({ index, text, done, depth: 0, group, fold, line_hash: (index + 1).toString(16).padStart(16, '0') });
const VIEW: ChecklistView = {
  items: [item(0, 'Pull the statements', true, 'Gather', 1), item(1, 'Reconcile', true, 'Gather', 1), item(2, 'Draft the page', false, 'Send', 2), item(3, 'Send the pack', false, 'Send', 2), item(4, 'Book the call', false, 'Later', 3)],
  block_hash: 'b'.repeat(16),
  done: 2,
  total: 5,
};
const task = (id = 'b2'): TaskItem => ({ id, title: 'Prepare the numbers', due_at: null, due_is_all_day: true, quadrant: 'q1', est: null, tags: [], checklist: { done: 2, total: 5 } });

let stage: HTMLElement;
let pill: HTMLButtonElement;
beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  invoke.mockResolvedValue(VIEW);
  stage = document.createElement('div');
  stage.className = 'stage';
  pill = document.createElement('button');
  pill.textContent = '2/5';
  stage.appendChild(pill);
  document.body.appendChild(stage);
});
afterEach(() => {
  cleanup();
  stage.remove();
});

/** A lock like the board's: one run at a time per task. */
const lockedSave = () => {
  let held = false;
  const calls: { alive: () => boolean }[] = [];
  const save = vi.fn((run: () => Promise<ChecklistView>, alive: () => boolean) => {
    if (held) return null;
    held = true;
    calls.push({ alive });
    const job = run();
    void job.catch(() => undefined).finally(() => (held = false));
    return job;
  });
  return { save, calls };
};

const open = async (props: Partial<Parameters<typeof ChecklistPop>[0]> = {}) => {
  const onClose = vi.fn();
  const s = lockedSave();
  const r = render(<ChecklistPop task={task()} pill={pill} busy={false} save={s.save} onCounts={() => {}} onOpenTask={() => {}} onClose={onClose} {...props} />);
  await screen.findByText('Draft the page');
  return { ...r, onClose, ...s };
};

it('Open hides done items behind a Show row; All shows them and is kept per task', async () => {
  const { unmount } = await open();
  expect(screen.queryByText('Pull the statements')).toBeNull();
  // Gather is all done, so it starts shut; its two done items are counted as hidden.
  expect(screen.getByText('2 done, hidden')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
  expect(JSON.parse(localStorage.getItem(VIEW_KEY)!)).toEqual(['b2']);
  unmount();
  // The same task opens in All again; another task opens in Open.
  await open();
  expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
  cleanup();
  render(<ChecklistPop task={task('b3')} pill={pill} busy={false} save={lockedSave().save} onCounts={() => {}} onOpenTask={() => {}} onClose={() => {}} />);
  await screen.findByText('Draft the page');
  expect(screen.getByRole('button', { name: 'Open' }).getAttribute('aria-pressed')).toBe('true');
});

it('folds: the first group with an open item opens; a header toggles its group', async () => {
  await open();
  const gather = screen.getByRole('button', { name: /Gather/ });
  const send = screen.getByRole('button', { name: /Send/ });
  const later = screen.getByRole('button', { name: /Later/ });
  expect([gather, send, later].map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false']);
  expect(screen.queryByText('Book the call')).toBeNull();
  fireEvent.click(later);
  expect(later.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Book the call')).toBeTruthy();
  fireEvent.click(send);
  expect(screen.queryByText('Draft the page')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open all groups' }));
  expect([gather, send, later].every((b) => b.getAttribute('aria-expanded') === 'true')).toBe(true);
});

it('Escape from any element inside closes it and asks for focus back on the pill', async () => {
  const { onClose } = await open();
  fireEvent.keyDown(screen.getByRole('checkbox', { name: 'Draft the page' }), { key: 'Escape' });
  expect(onClose).toHaveBeenCalledWith(true);
  onClose.mockClear();
  fireEvent.keyDown(screen.getByRole('button', { name: 'All' }), { key: 'Escape' });
  expect(onClose).toHaveBeenCalledWith(true);
});

it('Tab and Shift+Tab wrap inside the dialog', async () => {
  await open();
  const dialog = screen.getByRole('dialog');
  const buttons = Array.from(dialog.querySelectorAll<HTMLElement>('button'));
  const first = buttons[0]!;
  const last = buttons[buttons.length - 1]!;
  last.focus();
  fireEvent.keyDown(last, { key: 'Tab' });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(last);
});

it('a fast double click on one item sends one tick and says nothing about another change', async () => {
  let finish: (v: ChecklistView) => void = () => {};
  invoke.mockImplementation((cmd: string) => (cmd === 'wall2_task_check_line' ? new Promise<ChecklistView>((r) => (finish = r)) : Promise.resolve(VIEW)));
  const { save } = await open();
  const box = screen.getByRole('checkbox', { name: 'Draft the page' });
  fireEvent.click(box);
  fireEvent.click(box);
  expect(save).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls.filter((c) => c[0] === 'wall2_task_check_line')).toHaveLength(1);
  expect(screen.queryByText('Another change to this task is saving')).toBeNull();
  const ticked = { ...VIEW, items: VIEW.items.map((it) => (it.index === 2 ? { ...it, done: true } : it)), done: 3 };
  await act(async () => finish(ticked));
  // The ticked item stays in view in Open mode.
  expect(screen.getByRole('checkbox', { name: 'Draft the page' }).getAttribute('aria-checked')).toBe('true');
});

it('a tick still running when the pop-out closes is told it is no longer open', async () => {
  invoke.mockImplementation((cmd: string) => (cmd === 'wall2_task_check_line' ? new Promise(() => {}) : Promise.resolve(VIEW)));
  const { calls, unmount } = await open();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Draft the page' }));
  expect(calls[0]!.alive()).toBe(true);
  unmount();
  expect(calls[0]!.alive()).toBe(false);
});
