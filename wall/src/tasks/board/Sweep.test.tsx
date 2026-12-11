import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TaskItem } from '../model';
import { PICK_BUSY, Sweep, type SweepSnooze } from './Sweep';
import type { TasksBoardState } from './useTasksBoard';

const NOW = new Date(2026, 10, 13, 10, 24);
const task = (id: string, title: string): TaskItem =>
  ({ id, title, due_at: '2026-11-04T00:00:00Z', due_is_all_day: true, quadrant: 'q1', est: null, tags: [], updated_at: NOW.toISOString() }) as unknown as TaskItem;
const board = {
  dueErrors: {},
  moveErrors: {},
  marks: {},
  dueBusy: new Set(),
  moving: new Set(),
  closing: new Set(),
  clearDueError: () => undefined,
  clearMoveError: () => undefined,
  setDue: () => undefined,
  move: () => undefined,
  complete: () => undefined,
} as unknown as TasksBoardState;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('Pick a day stays open and says why when the snooze is refused (the task is busy), and closes once it is sent', async () => {
  let refuse = true;
  const sent: string[] = [];
  const snooze: SweepSnooze = {
    run: (_id, slot) => {
      if (refuse) return false;
      sent.push(slot);
      return true;
    },
    busy: new Set(),
    errors: {},
    clear: () => undefined,
  };
  const rows = [task('a', 'Alpha late'), task('b', 'Bravo late')];
  render(<Sweep queue={rows} rows={rows} board={board} now={NOW} onSettle={() => undefined} onClose={() => undefined} snooze={snooze} expanded={false} onExpand={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: /^Pick a day/ }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
  expect(screen.getByRole('dialog', { name: 'Pick a day' })).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe(PICK_BUSY);
  expect(screen.getByRole('heading', { name: 'Alpha late' })).toBeTruthy();
  refuse = false;
  fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
  expect(sent).toEqual(['date:2026-11-14']);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Bravo late' })).toBeTruthy();
});
