import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { forgetTagList } from '../tasks/board/TagsMenu';
import { TasksPlace } from './TasksPlace';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
interface Tag {
  label: string;
  key: string;
  icon: string | null;
  color: string | null;
}
const tag = (label: string, key = label.toLowerCase()): Tag => ({ label, key, icon: null, color: 'teal' });
const item = (id: string, title: string, tags: Tag[]) => ({ id, title, due_at: null, due_is_all_day: false, quadrant: 'q1', est: null, tags });
const LIST = [tag('Home'), tag('Work'), tag('Business Development'), tag('Phone Call')];
let board = [item('a', 'Alpha task', [tag('Home')]), item('b', 'Bravo task', [])];
let writes: { id: string; tags: string[] }[] = [];
let reads = 0;
let tagImpl: (a: { id: string; tags: string[] }) => Promise<Tag[]> = async (a) => a.tags.map((k) => tag(k));

const rowOf = (id: string) => document.querySelector(`[data-task=${id}]`) as HTMLElement | null;
const open = async (title: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  await flush();
  fireEvent.click(screen.getByRole('button', { name: `Open ${title}` }));
  await flush();
};
const openId = () => (document.querySelector('.tb-row.open') as HTMLElement).dataset.task!;
const tagsBtn = () => rowOf(openId())!.querySelector('.tb-tags-btn') as HTMLElement;
const openMenu = async () => {
  fireEvent.click(tagsBtn());
  await flush();
};
const items = () => Array.from(document.querySelectorAll<HTMLElement>('.tb-tags-menu [role="menuitemcheckbox"]'));
const ticked = () => items().filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent?.trim());
const pick = async (name: string) => {
  fireEvent.click(items().find((b) => b.textContent?.trim() === name)!);
  await flush();
};
const rowTags = (id: string) => Array.from(rowOf(id)!.querySelectorAll('.tb-tags .tb-tag')).map((e) => e.textContent?.trim());
const note = () => (document.querySelector('[data-tag-note]') as HTMLElement).textContent;

beforeEach(() => {
  localStorage.clear();
  forgetTagList();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 2, 8, 12, 0));
  board = [item('a', 'Alpha task', [tag('Home')]), item('b', 'Bravo task', [])];
  writes = [];
  reads = 0;
  tagImpl = async (a) => a.tags.map((k) => tag(k));
  mocks.set('wall2_tasks_board', () => (reads += 1, board));
  mocks.set('wall2_task_tag_list', () => LIST);
  mocks.set('wall2_task_tags', (a) => {
    const args = a as { id: string; tags: string[] };
    writes.push(args);
    return tagImpl(args).then((kept) => {
      board = board.map((t) => (t.id === args.id ? { ...t, tags: kept } : t));
      return kept;
    });
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('the Tags menu lists the app tags with a tick for each tag the task carries, and no free text box', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  expect(screen.getByRole('menu', { name: 'Tags' })).toBeTruthy();
  expect(items().map((b) => b.textContent?.trim())).toEqual(['Home', 'Work', 'Business Development', 'Phone Call']);
  expect(ticked()).toEqual(['Home']);
  expect(document.querySelector('.tb-tags-menu input')).toBeNull();
});

it('a tag the task carries that the app list lacks is listed, so it can be cleared', async () => {
  board = [item('a', 'Alpha task', [tag('Old Tag')]), item('b', 'Bravo task', [])];
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  expect(items().map((b) => b.textContent?.trim())).toContain('Old Tag');
  expect(ticked()).toEqual(['Old Tag']);
});

it('a tick shows at once, writes every key, then shows what the store kept (an alias rewritten)', async () => {
  let release: (v: Tag[]) => void = () => {};
  tagImpl = () => new Promise<Tag[]>((r) => (release = r));
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  const before = reads;
  await openMenu();
  await pick('Business Development');
  expect(writes).toEqual([{ id: 'a', tags: ['home', 'business development'] }]);
  expect(rowTags('a')).toEqual(['Home', 'Business Development']);
  expect(tagsBtn().textContent).toBe('Setting');
  expect(tagsBtn().getAttribute('aria-disabled')).toBe('true');
  expect(note()).toMatch(/^Business Development added\.?$/);
  // A second tick while the write runs is ignored.
  await pick('Work');
  expect(writes).toHaveLength(1);
  release([tag('Home'), tag('Biz Dev Stored')]);
  await flush();
  expect(reads).toBeGreaterThan(before);
  expect(rowTags('a')).toEqual(['Home', 'Biz Dev Stored']);
  expect(tagsBtn().textContent).toBe('Tags');
  // The menu stays open for the next tick.
  expect(screen.getByRole('menu', { name: 'Tags' })).toBeTruthy();
});

it('ticking a ticked tag clears it', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Home');
  expect(writes).toEqual([{ id: 'a', tags: [] }]);
  expect(rowTags('a')).toEqual([]);
  expect(note()).toMatch(/^Home removed\.?$/);
});

it('a failed write brings the old tags back and says why in plain words', async () => {
  tagImpl = () => Promise.reject('The service answered 500');
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Work');
  await flush();
  expect(rowTags('a')).toEqual(['Home']);
  const err = rowOf('a')!.querySelector('.tb-tagerr') as HTMLElement;
  expect(err.textContent).toBe('Could not set the tags: The service answered 500');
  expect(note()).toMatch(/Could not set the tags: The service answered 500/);
  expect(tagsBtn().getAttribute('aria-disabled')).toBeNull();
});

it('a timeout says the task app did not answer', async () => {
  tagImpl = () => Promise.reject('Could not reach the service');
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Work');
  await flush();
  expect((rowOf('a')!.querySelector('.tb-tagerr') as HTMLElement).textContent).toMatch(/No answer from the task app/);
});

it('arrow keys, Home and End walk the items; Escape closes the menu first and focus returns to the button, a second Escape closes the row', async () => {
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  const list = items();
  expect(document.activeElement).toBe(list[0]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(list[1]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'End' });
  expect(document.activeElement).toBe(list[list.length - 1]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(list[0]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(list[list.length - 1]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(tagsBtn());
  expect(rowOf('a')!.hasAttribute('data-open')).toBe(true);
  fireEvent.keyDown(tagsBtn(), { key: 'Escape' });
  await flush();
  expect(rowOf('a')!.hasAttribute('data-open')).toBe(false);
});

it('a failed tag list read says so and the task tags can still be cleared', async () => {
  mocks.set('wall2_task_tag_list', () => Promise.reject('The service answered 500'));
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  expect(screen.getByText('Could not read the tag list')).toBeTruthy();
  expect(items().map((b) => b.textContent?.trim())).toEqual(['Home']);
});

it('a write sends each tag\'s stored key, never one rebuilt from its label', async () => {
  // Title casing turned the stored sharp s into SS; lower casing that label would send "ss".
  board = [item('a', 'Alpha task', [tag('SS', '\u00df'), tag('Home')]), item('b', 'Bravo task', [])];
  mocks.set('wall2_task_tag_list', () => [tag('SS', '\u00df'), ...LIST]);
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Home');
  expect(writes).toEqual([{ id: 'a', tags: ['\u00df'] }]);
  await pick('Work');
  expect(writes[1].tags).toEqual(['\u00df', 'work']);
});

it('the menu is limited to the room on one side of its button, so it never covers the button', async () => {
  const sh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get() {
      return (this as HTMLElement).classList.contains('tb-tags-menu') ? 800 : 0;
    },
  });
  try {
    render(<TasksPlace />);
    await flush();
    await open('Alpha task');
    const btn = tagsBtn();
    btn.getBoundingClientRect = () => ({ top: 300, bottom: 340, left: 100, right: 200, width: 100, height: 40, x: 100, y: 300, toJSON: () => ({}) });
    await openMenu();
    const menu = document.querySelector('.tb-tags-menu') as HTMLElement;
    // Room below is 588 - 346 = 242, above is 300 - 14 = 286: the taller side, ending 6 px above the button.
    expect(menu.style.maxHeight).toBe('286px');
    expect(menu.style.top).toBe('8px');
    expect(parseFloat(menu.style.top) + parseFloat(menu.style.maxHeight)).toBeLessThanOrEqual(300 - 6);
  } finally {
    if (sh) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', sh);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight;
  }
});

it('when the last item goes the menu itself takes focus, so Escape still closes it', async () => {
  mocks.set('wall2_task_tag_list', () => Promise.reject('The service answered 500'));
  render(<TasksPlace />);
  await flush();
  await open('Alpha task');
  await openMenu();
  await pick('Home');
  expect(items()).toHaveLength(0);
  const menu = screen.getByRole('menu', { name: 'Tags' });
  expect(document.activeElement).toBe(menu);
  fireEvent.keyDown(menu, { key: 'Escape' });
  await flush();
  expect(screen.queryByRole('menu', { name: 'Tags' })).toBeNull();
});
