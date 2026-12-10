import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TaskItem } from '../model';
import { BoardLane } from './BoardLane';
import { LIST_PALETTE, listColor } from './listColor';
import type { Lane } from './model';

const task = (id: string, list?: string): TaskItem => ({ id, title: `Task ${id}`, due_at: null, due_is_all_day: true, quadrant: 'q4', est: null, tags: [], ...(list ? { list } : {}) });
const lane = (tasks: TaskItem[]): Lane => ({ id: 'q4', title: 'Neither', tasks, minutes: 0 }) as Lane;

afterEach(cleanup);

it('every card has a list dot: the list colour, or a hollow ring with no list; the list name is on the card description', () => {
  const { container } = render(<BoardLane lane={lane([task('a', 'Home'), task('b')])} now={Date.now()} marks={{}} pendingIds={new Set()} onOpen={() => {}} onDone={() => {}} onUndo={() => {}} />);
  const dots = Array.from(container.querySelectorAll<HTMLElement>('.tb-ldot'));
  expect(dots).toHaveLength(2);
  expect(dots[0]!.style.getPropertyValue('--ldot')).toBe(listColor('Home'));
  expect(dots[0]!.classList.contains('none')).toBe(false);
  expect(dots[1]!.classList.contains('none')).toBe(true);
  expect(dots.every((d) => d.getAttribute('aria-hidden') === 'true')).toBe(true);
  const card = screen.getByRole('button', { name: 'Edit Task a' });
  const desc = (card.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent);
  expect(desc[0]).toBe('List Home.');
  const plain = screen.getByRole('button', { name: 'Edit Task b' });
  expect(document.getElementById(plain.getAttribute('aria-describedby') ?? '')?.textContent).toBe('No list.');
});

it('a tap on a card opens the editor for that task; cards no longer expand in place', () => {
  const onOpen = vi.fn();
  const { container } = render(<BoardLane lane={lane([task('a'), task('b')])} now={Date.now()} marks={{}} pendingIds={new Set()} onOpen={onOpen} onDone={() => {}} onUndo={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Task b' }));
  expect(onOpen).toHaveBeenCalledWith('b');
  expect(screen.getByRole('button', { name: 'Edit Task b' }).getAttribute('aria-haspopup')).toBe('dialog');
  expect(container.querySelector('.tb-more, [data-open]')).toBeNull();
});

it('the list colour is fixed per name, whatever the case or outer spaces, and from the palette', () => {
  expect(listColor('AE Work')).toBe(listColor(' ae work '));
  expect(LIST_PALETTE).toContain(listColor('Boat (Skål)'));
  expect(listColor(null)).toBeNull();
  expect(listColor('  ')).toBeNull();
});
