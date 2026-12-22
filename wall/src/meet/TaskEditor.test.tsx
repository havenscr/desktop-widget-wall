import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { EDITOR_FOOT, TaskEditor } from './TaskEditor';
import type { TaskDraft } from './taskDraft';
const css = Object.values(
  import.meta.glob('../styles/meet-tasks.css', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>,
)[0];

const NOW = new Date(2026, 11, 9, 10, 57);
const LISTS = ['AE Work', 'Home chores'];
const TAGS = [
  { label: 'Northwind', key: 'northwind', color: 'green' },
  { label: 'Follow up', key: 'follow-up', color: 'blue' },
];
const DRAFT: TaskDraft = {
  title: 'Send the revised quote',
  due: '2026-12-11',
  time: '13:00',
  allDay: false,
  quadrant: 'q1',
  estimate: '30',
  list: 'AE Work',
  tags: ['northwind'],
};

function open(over: Partial<TaskDraft> = {}) {
  const onSave = vi.fn();
  const onCancel = vi.fn();
  render(<TaskEditor heading="Edit task" source="Krisp action item: send it Friday" initial={{ ...DRAFT, ...over }} lists={LISTS} tags={TAGS} now={NOW} onSave={onSave} onCancel={onCancel} />);
  return { onSave, onCancel };
}

it('has the fields of editor A and nothing else', () => {
  open();
  expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Send the revised quote');
  expect(screen.getByRole('group', { name: 'Due quick picks' }).textContent).toBe('TodayTomorrowFri 11Mon 14');
  expect(screen.getByRole('group', { name: 'Time quick picks' }).textContent).toContain('9:00 AM1:00 PM6:00 PM');
  expect(screen.getByRole('checkbox', { name: 'All day' })).toBeTruthy();
  expect(Array.from(screen.getByRole('radiogroup', { name: 'Quadrant' }).querySelectorAll<HTMLElement>('[role=radio]')).map((b) => b.dataset.q)).toEqual(['q1', 'q3', 'q2', 'q4']);
  expect(screen.getByRole('radiogroup', { name: 'Estimate' }).textContent).toBe('15m30m45m60m+');
  expect(screen.getByRole('combobox', { name: 'List' })).toBeTruthy();
  expect(screen.getByText('Northwind')).toBeTruthy();
  expect(screen.getByText(EDITOR_FOOT)).toBeTruthy();
  for (const gone of [/checklist item/i, /^notes$/i, /attach/i, /repeat/i, /status/i, /delete/i]) expect(screen.queryByRole('button', { name: gone })).toBeNull();
  expect(screen.getByRole('button', { name: 'Close without saving' }).className).toBe('mtk-close');
});

it('the selected quadrant takes its own colour and the close X is red', () => {
  open();
  expect(screen.getByRole('radio', { name: /Q1/ }).getAttribute('aria-checked')).toBe('true');
  expect(css).toMatch(/--mtk-q1: #ff9a4d/);
  expect(css).toMatch(/--mtk-q2: #ffd24d/);
  expect(css).toMatch(/--mtk-q3: #a98bff/);
  expect(css).toMatch(/\.mtk-quad\[aria-checked='true'\] \{\s*border-color: var\(--q\)/);
  expect(css).toMatch(/\.mtk-close \{[^}]*color: var\(--red\)/);
});

it('quick picks set the date and time; All day clears the time', () => {
  const { onSave } = open();
  fireEvent.click(screen.getByRole('button', { name: 'Mon 14' }));
  fireEvent.click(screen.getByRole('button', { name: '9:00 AM' }));
  fireEvent.click(screen.getByRole('radio', { name: /Q4/ }));
  fireEvent.click(screen.getByRole('radio', { name: '60m+' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'List' }), {
    target: { value: 'Home chores' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSave).toHaveBeenLastCalledWith({
    ...DRAFT,
    due: '2026-12-14',
    time: '09:00',
    allDay: false,
    quadrant: 'q4',
    estimate: '60plus',
    list: 'Home chores',
  });
  fireEvent.click(screen.getByRole('checkbox', { name: 'All day' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ time: null, allDay: true }));
});

it('tags come from the wall tag list only', () => {
  const { onSave } = open();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Northwind' }));
  fireEvent.click(screen.getByRole('button', { name: /Add a tag|Tag/ }));
  const menu = screen.getByRole('menu', { name: 'Add a tag' });
  expect(menu.textContent).toContain('Follow up');
  fireEvent.click(screen.getByRole('menuitem', { name: /Follow up/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ tags: ['follow-up'] }));
});

it('a tag chip and an Add-tag item show the tag glyph in its colour; a tag with no icon keeps the dot', () => {
  const tags = [
    { label: 'Home', key: 'home', icon: 'home', color: 'teal' },
    { label: 'Misc', key: 'misc', icon: null, color: 'green' },
    { label: 'Garden', key: 'garden', icon: 'plant-2', color: 'green' },
  ];
  render(<TaskEditor heading="Edit task" initial={{ ...DRAFT, tags: ['home', 'misc'] }} lists={LISTS} tags={tags} now={NOW} onSave={() => {}} onCancel={() => {}} />);
  const chip = (name: string) => screen.getByRole('button', { name: `Remove ${name}` }).closest('.mtk-tag')!;
  expect(chip('Home').querySelector('.mtk-tag-ic svg')).toBeTruthy();
  expect(chip('Home').querySelector(':scope > i')).toBeNull();
  expect(chip('Home').getAttribute('style')).toContain('--c');
  expect(chip('Misc').querySelector('.mtk-tag-ic')).toBeNull();
  expect(chip('Misc').querySelector(':scope > i')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Tag/ }));
  const item = screen.getByRole('menuitem', { name: /Garden/ });
  expect(item.querySelector('.mtk-tag-ic svg')).toBeTruthy();
  expect(css).toMatch(/\.mtk-tag-ic \{[^}]*color: rgb\(var\(--c\)\)/);
});

it('Save is off while the draft has a problem; Save and close write nothing', () => {
  const calls: string[] = [];
  for (const c of ['wall2_task_add', 'wall2_task_estimate', 'wall2_task_tags', 'wall2_task_list']) mocks.set(c, () => calls.push(c));
  const { onSave, onCancel } = open();
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
    target: { value: '   ' },
  });
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('status').textContent).toBe('Type a title first');
  fireEvent.click(screen.getByRole('button', { name: 'Close without saving' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onCancel).toHaveBeenCalledTimes(2);
  expect(onSave).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
  mocks.clear();
});

it('in Meet, tapping the chosen estimate keeps it, and Default list is offered with no hint (the board options are off)', () => {
  open();
  const est = screen.getByRole('radio', { name: '30m' });
  expect(est.getAttribute('title')).toBeNull();
  fireEvent.click(est);
  expect(est.getAttribute('aria-checked')).toBe('true');
  const list = screen.getByRole('combobox', { name: 'List' }) as HTMLSelectElement;
  expect(Array.from(list.options).map((o) => o.text)).toEqual(['Default list', 'AE Work', 'Home chores']);
  expect(list.getAttribute('aria-describedby')).toBeNull();
});

it('in a short card (scrolls) the fields scroll between the title and the footer; elsewhere the form is as it was', () => {
  const form = (scrolls: boolean) => render(<TaskEditor heading="Edit task" scrolls={scrolls} initial={DRAFT} lists={LISTS} tags={TAGS} now={NOW} onSave={vi.fn()} onCancel={vi.fn()} />).container.querySelector('.mtk-editor')!;
  const short = form(true);
  expect(short.className).toBe('mtk-editor scrolls');
  const grid = short.querySelector('.mtk-ed-grid')!;
  expect(grid.className).toContain('sb-fade-bottom');
  // The title and the keys are not in the part that scrolls.
  expect(grid.querySelector('.mtk-ed-name, .mtk-ed-foot')).toBeNull();
  const plain = form(false);
  expect(plain.className).toBe('mtk-editor');
  expect(plain.querySelector('.mtk-ed-grid')!.className).toBe('mtk-ed-grid');
  // Every rule for the short card names it, so no other card's form changes.
  expect(css).toMatch(/\.mtk-editor\.scrolls \.mtk-ed-grid \{[^}]*overflow: hidden auto/);
  expect(css).toMatch(/\.mtk-editor\.scrolls \.mtk-quad \{[^}]*height: auto/);
  expect(css).toMatch(/\n\.mtk-quad \{[^}]*height: 60px/);
});
