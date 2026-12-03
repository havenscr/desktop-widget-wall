import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TaskItem } from '../model';
import { NowSlots } from './NowSlots';

const task = (id: string, title: string): TaskItem => ({ id, title, due_at: null, due_is_all_day: true, quadrant: 'q1', est: null, tags: [] });
const TASKS = [task('a', 'First slot title'), task('b', 'Second slot title'), task('c', 'Third slot title')];

const mount = (tasks: TaskItem[] = TASKS) =>
  render(<NowSlots tasks={tasks} now={Date.now()} marks={{}} pendingIds={new Set()} onDone={() => {}} onUndo={() => {}} onOut={() => {}} />);

/** Lay the slots out at `height` px each with a 6 px gap, in a lane `room` px high. */
function layout(room: number, height: number) {
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(room),
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(height * 3 + 12),
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return Array.from(this.parentElement?.children ?? []).indexOf(this) * (height + 6);
    }),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
  ];
  return () => spies.forEach((s) => s.mockRestore());
}

afterEach(cleanup);

it('shows every slot and no "plus N more" when all three fit, with the window the height of the slots', () => {
  const undo = layout(400, 100);
  try {
    mount();
    expect(screen.queryByText(/^plus \d+ more$/)).toBeNull();
    expect((document.querySelector('.tb-slots') as HTMLElement).style.height).toBe('312px');
  } finally {
    undo();
  }
});

it('cuts the window to whole slots and counts the slot that does not fit', () => {
  const undo = layout(300, 100);
  try {
    mount();
    // room 300 less the 46 px "plus N more" row leaves 254: slots one and two (206 px) fit, three does not.
    expect(screen.getByText('plus 1 more')).toBeTruthy();
    expect((document.querySelector('.tb-slots') as HTMLElement).style.height).toBe('206px');
  } finally {
    undo();
  }
});

it('a slot taller than the room shows from its top, the others are counted, and "plus N more" moves past it', () => {
  const undo = layout(300, 500);
  try {
    mount();
    const list = document.querySelector('.tb-slots') as HTMLElement;
    expect(screen.getByText('plus 2 more')).toBeTruthy();
    expect(list.style.height).toBe('254px');
    fireEvent.click(screen.getByText('plus 2 more'));
    expect(list.scrollTop).toBe(506);
  } finally {
    undo();
  }
});

it('keeps the three slots in the list and never truncates a title', () => {
  mount();
  const items = within(screen.getByRole('list', { name: 'Now, 3 of 3' })).getAllByRole('listitem');
  expect(items).toHaveLength(3);
  expect(document.querySelector('.tb-slots')?.getAttribute('style') ?? '').not.toMatch(/overflow|ellipsis/);
});

it('has a focusable Now heading and a polite status that reads the slot count', () => {
  mount(TASKS.slice(0, 2));
  const head = screen.getByRole('heading', { name: 'Now' });
  expect(head.getAttribute('tabindex')).toBe('-1');
  const status = screen.getByRole('status');
  expect(status.getAttribute('aria-live')).toBe('polite');
  expect(status.textContent).toBe('Now, 2 of 3');
});
