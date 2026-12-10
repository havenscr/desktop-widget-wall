// @ts-ignore node's own file call; the stylesheet rules are read as text (vitest hands a stylesheet import back empty).
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { listColor } from '../tasks/board/listColor';
import { TasksPlace } from './TasksPlace';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
const item = (id: string, quadrant: string, list: string | null, est = '30') => ({ id, title: `Task ${id}`, due_at: today, due_is_all_day: true, quadrant, est, tags: [], ...(list ? { list } : {}) });
let lists = ['AE Work', 'Home', 'Content'];
let board = [item('a', 'q1', 'AE Work'), item('b', 'q3', 'AE Work', '15'), item('c', 'q3', 'Home'), item('d', 'q4', null)];

const chip = () => screen.getByRole('button', { name: /^List: / });
const laneCount = (id: string) => document.querySelector(`.tb-lane[data-lane=${id}] .tb-tot b`)?.textContent;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  lists = ['AE Work', 'Home', 'Content'];
  board = [item('a', 'q1', 'AE Work'), item('b', 'q3', 'AE Work', '15'), item('c', 'q3', 'Home'), item('d', 'q4', null)];
  mocks.set('wall2_tasks_board', () => board);
  mocks.set('wall2_tasks_lists', () => lists);
  mocks.set('wall2_task_tag_list', () => []);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('one All lists chip after Find opens a menu: All lists, then each list with its dot and its count', async () => {
  render(<TasksPlace />);
  await flush();
  const c = chip();
  expect(c.textContent).toBe('All lists');
  expect(c.previousElementSibling?.textContent).toBe('Find');
  expect(c.getAttribute('aria-haspopup')).toBe('menu');
  fireEvent.click(c);
  await flush();
  const menu = screen.getByRole('menu', { name: 'Show list' });
  const items = within(menu).getAllByRole('menuitemradio');
  expect(items.map((i) => [i.querySelector('.tb-mi-lname')?.textContent, i.querySelector('.tb-mi-count')?.textContent])).toEqual([
    ['All lists', '4'],
    ['AE Work', '2'],
    ['Home', '1'],
    ['Content', '0'],
  ]);
  expect(items[0]!.getAttribute('aria-checked')).toBe('true');
  expect(items[0]!.querySelector('.tb-ldot')).toBeNull();
  expect((items[1]!.querySelector('.tb-ldot') as HTMLElement).style.getPropertyValue('--ldot')).toBe(listColor('AE Work'));
  expect(document.activeElement).toBe(items[0]);
});

it('picking a list narrows every lane, the chip reads the list name, and the counts and summary follow', async () => {
  render(<TasksPlace />);
  await flush();
  expect(laneCount('q3')).toBe('2');
  fireEvent.click(chip());
  await flush();
  fireEvent.click(screen.getByRole('menuitemradio', { name: /AE Work/ }));
  await flush();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(chip().textContent).toBe('AE Work');
  expect(chip().getAttribute('aria-pressed')).toBe('true');
  expect(document.activeElement).toBe(chip());
  expect(laneCount('q1')).toBe('1');
  expect(laneCount('q3')).toBe('1');
  expect(laneCount('q4')).toBe('0');
  expect(screen.queryByText('Task c')).toBeNull();
  expect(document.querySelector('.tb-sum')?.textContent).toBe('2 shown in AE Work, 45m');
  // Back to every list.
  fireEvent.click(chip());
  await flush();
  fireEvent.click(screen.getByRole('menuitemradio', { name: /All lists/ }));
  await flush();
  expect(laneCount('q3')).toBe('2');
  expect(document.querySelector('.tb-sum')?.textContent).toBe('4 shown, 1h 45m');
});

it('the choice is kept while the place is open, as the view chips are (not stored)', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(chip());
  await flush();
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Home/ }));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Week' }));
  await flush();
  expect(chip().textContent).toBe('Home');
  expect(Object.keys(localStorage).filter((k) => /list/i.test(k))).toEqual([]);
});

it('Escape and a press outside close the menu; arrow keys, Home and End walk the items', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(chip());
  await flush();
  const items = screen.getAllByRole('menuitemradio');
  fireEvent.keyDown(items[0]!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items[1]);
  fireEvent.keyDown(items[1]!, { key: 'End' });
  expect(document.activeElement).toBe(items[3]);
  fireEvent.keyDown(items[3]!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(items[0]!, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(items[3]);
  fireEvent.keyDown(items[3]!, { key: 'Home' });
  expect(document.activeElement).toBe(items[0]);
  fireEvent.keyDown(items[0]!, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(chip());
  fireEvent.click(chip());
  await flush();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();
});

it('a chosen list that no longer exists falls back to All lists', async () => {
  // Boat is on a task but not in the lists read (a list made since): it is offered, and goes when its last task goes.
  board = [...board, item('e', 'q2', 'Boat')];
  render(<TasksPlace />);
  await flush();
  fireEvent.click(chip());
  await flush();
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Boat/ }));
  await flush();
  expect(chip().textContent).toBe('Boat');
  expect(laneCount('q2')).toBe('1');
  board = board.filter((t) => t.list !== 'Boat');
  await flush(130_000);
  expect(chip().textContent).toBe('All lists');
  expect(laneCount('q3')).toBe('2');
});

it('a list deleted in the task app leaves the menu at the next board read, and a filter on it falls back to All lists', async () => {
  // Content is in the lists read but holds no open task; it is deleted in the task app while picked.
  render(<TasksPlace />);
  await flush();
  fireEvent.click(chip());
  await flush();
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Content/ }));
  await flush();
  expect(chip().textContent).toBe('Content');
  lists = ['AE Work', 'Home'];
  await flush(130_000);
  expect(chip().textContent).toBe('All lists');
  fireEvent.click(chip());
  await flush();
  expect(screen.queryByRole('menuitemradio', { name: /Content/ })).toBeNull();
});

it('a long list name is two lines at most in the menu; the item names it in full to a screen reader and in its title', async () => {
  const long = 'Quarterly close and audit preparation for the holding companies and every subsidiary';
  lists = ['AE Work', long];
  board = [item('a', 'q1', long), item('b', 'q3', 'AE Work')];
  render(<TasksPlace />);
  await flush();
  fireEvent.click(chip());
  await flush();
  const it = screen.getByRole('menuitemradio', { name: `${long}, 1` });
  expect(it.getAttribute('title')).toBe(long);
  const name = it.querySelector('.tb-mi-lname') as HTMLElement;
  expect(name.textContent).toBe(long);
  // The clamp and fade are drawn by CSS: two 22 px lines, hidden past them (the fit check measures the drawn menu).
  const css = (readFileSync('src/styles/tasks.css', 'utf8') as string).replace(/\r\n/g, '\n');
  const rule = css.slice(css.indexOf('.tb-mi-lname {'), css.indexOf('}', css.indexOf('.tb-mi-lname {')));
  expect(rule).toMatch(/line-height: 22px/);
  expect(rule).toMatch(/max-height: 44px/);
  expect(rule).toMatch(/overflow: hidden/);
  expect(css).toMatch(/\.tb-mi-lname\.clip \{[^}]*mask-image/);
  expect(screen.getByRole('menuitemradio', { name: 'All lists, 2' }).hasAttribute('title')).toBe(false);
});
