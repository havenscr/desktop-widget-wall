// @ts-ignore node's own file call; the stylesheet rules are read as text.
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { TasksPlace } from './TasksPlace';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const field = () => screen.getByRole('textbox', { name: 'Add a task' }) as HTMLInputElement;
const open = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  await flush();
};
const type = (v: string) => fireEvent.change(field(), { target: { value: v } });
const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
const addedStatus = () => document.querySelector('[data-added]') as HTMLElement;

let reads = 0;
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  reads = 0;
  mocks.set('wall2_tasks_board', () => (reads += 1, []));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('Add sits after Find, opens a bar in place of the view chips, and Cancel returns focus to Add', async () => {
  render(<TasksPlace />);
  await flush();
  const ctl = document.querySelector('.tb-ctl') as HTMLElement;
  const names = within(ctl).getAllByRole('button').map((b) => b.textContent?.trim());
  expect(names.indexOf('Add')).toBe(names.indexOf('Find') + 1);
  await open();
  expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
  expect(document.activeElement).toBe(field());
  expect(screen.getByRole('group', { name: 'Lane' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Due' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('group', { name: 'View' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' }));
});

it('Escape closes the bar and returns focus to Add', async () => {
  render(<TasksPlace />);
  await flush();
  await open();
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(screen.queryByRole('textbox', { name: 'Add a task' })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' }));
});

it('the field is 16 px or more, the lane starts on Neither and the due on Today in the Today view', async () => {
  render(<TasksPlace />);
  await flush();
  await open();
  // Read from disk: vitest hands a stylesheet import back empty.
  const css = (readFileSync('src/styles/tasks.css', 'utf8') as string);
  const size = /\.tb-addtext \{[^}]*font: \d+ (\d+)px/.exec(css);
  expect(Number(size?.[1])).toBeGreaterThanOrEqual(16);
  expect(pressed('Neither')).toBe('true');
  expect(pressed('Urgent')).toBe('false');
  expect(pressed('Today')).toBe('true');
  expect(pressed('None')).toBe('false');
});

it('the due starts on None when the view is not Today', async () => {
  render(<TasksPlace />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  await open();
  expect(pressed('None')).toBe('true');
  expect(pressed('Today')).toBe('false');
});

it('Enter adds with the chosen lane and due; success clears the field, stays open, announces and re-reads', async () => {
  const sent: unknown[] = [];
  mocks.set('wall2_task_add', (a) => (sent.push(a), 'n1'));
  render(<TasksPlace />);
  await flush();
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Urgent + Important' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
  expect(pressed('Urgent + Important')).toBe('true');
  expect(pressed('Neither')).toBe('false');
  type('  Pay the invoice ');
  const before = reads;
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  expect(sent).toEqual([{ title: 'Pay the invoice', lane: 'q1', due: 'tomorrow' }]);
  expect(field().value).toBe('');
  expect(document.activeElement).toBe(field());
  expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  expect(addedStatus().textContent).toMatch(/^Added to Urgent \+ Important\.?$/);
  expect(addedStatus().getAttribute('aria-live')).toBe('polite');
  expect(reads).toBe(before + 1);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('the same lane twice changes the announcement text so it is read again', async () => {
  mocks.set('wall2_task_add', () => 'n1');
  render(<TasksPlace />);
  await flush();
  await open();
  type('One');
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  const first = addedStatus().textContent;
  type('Two');
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  expect(addedStatus().textContent).not.toBe(first);
  expect(addedStatus().textContent).toMatch(/^Added to Neither/);
});

it('while sending the button says Adding and is off; a second Enter sends nothing more', async () => {
  let finish: (id: string) => void = () => undefined;
  const sent: unknown[] = [];
  mocks.set('wall2_task_add', (a) => (sent.push(a), new Promise<string>((r) => (finish = r))));
  render(<TasksPlace />);
  await flush();
  await open();
  type('Slow one');
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  const btn = screen.getByRole('button', { name: 'Adding' }) as HTMLButtonElement;
  expect(btn.disabled).toBe(true);
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  expect(sent).toHaveLength(1);
  await act(async () => finish('n2'));
  await flush();
  expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  expect(field().value).toBe('');
});

it('a failed add keeps the text and says the plain reason; the next edit clears the reason', async () => {
  mocks.set('wall2_task_add', () => Promise.reject('The service answered 500'));
  render(<TasksPlace />);
  await flush();
  await open();
  type('Keep me');
  const before = reads;
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  expect(screen.getByRole('alert').textContent).toBe('The service answered 500');
  expect(field().value).toBe('Keep me');
  expect(addedStatus().textContent).toBe('');
  expect(reads).toBe(before);
  expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  type('Keep me now');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('validation: an empty or bad title never reaches the command and says why', async () => {
  const sent: unknown[] = [];
  mocks.set('wall2_task_add', (a) => (sent.push(a), 'x'));
  render(<TasksPlace />);
  await flush();
  await open();
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  expect(screen.getByRole('alert').textContent).toBe('Type a title first');
  type('x'.repeat(201));
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  expect(screen.getByRole('alert').textContent).toMatch(/over 200/);
  type('a‮b');
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  expect(screen.getByRole('alert').textContent).toMatch(/cannot be used/);
  expect(sent).toEqual([]);
});
