import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { TaskItem } from '../tasks/model';
import { BriefTasks, briefTasksLabel, tasksForTags } from './BriefTasks';

const NOW = new Date(2026, 11, 9, 10, 57);
const task = (id: string, title: string, tags: { label: string; key?: string }[], list?: string): TaskItem => ({ id, title, due_at: null, due_is_all_day: true, quadrant: 'q3', tags, list }) as TaskItem;
const OPEN = [task('t1', 'Draft the statement of work', [{ label: 'Northwind', key: 'northwind' }], 'AE Work'), task('t2', 'Water the plants', [{ label: 'Home' }]), task('t3', 'Review the invoice', [{ label: 'NORTHWIND ' }])];

afterEach(() => mocks.clear());

it('picks the open tasks carrying the client tags, by key or label', () => {
  expect(tasksForTags(OPEN, ['Northwind']).map((t) => t.id)).toEqual(['t1', 't3']);
  expect(tasksForTags(OPEN, ['  '])).toEqual([]);
  expect(briefTasksLabel(2)).toBe('Tasks · 2');
});

it('lists your tasks, then what is owed in mail; + Task opens the editor and adds nothing', () => {
  const sent: string[] = [];
  mocks.set('wall2_task_add', () => sent.push('add'));
  const onTask = vi.fn();
  const onOpen = vi.fn();
  render(<BriefTasks tasks={tasksForTags(OPEN, ['northwind'])} tagWord="Northwind" owed={[{ id: 'o1', title: 'Send the signed copy' }]} now={NOW} onTask={onTask} onOpen={onOpen} />);
  expect(screen.getByText('tagged Northwind')).toBeTruthy();
  expect(screen.getByText('AE Work')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Draft the statement of work' }));
  expect(onOpen).toHaveBeenCalledWith('t1');
  fireEvent.click(screen.getByRole('button', { name: /Task/ }));
  expect(onTask).toHaveBeenCalledWith({ id: 'o1', title: 'Send the signed copy' });
  expect(sent).toEqual([]);
});

it('an empty tag list says so and hides the owed block when there is none', () => {
  render(<BriefTasks tasks={[]} tagWord="Northwind" owed={[]} now={NOW} onTask={() => undefined} />);
  expect(screen.getByText('No open tasks with this tag.')).toBeTruthy();
  expect(screen.queryByText('Owed in mail')).toBeNull();
});
