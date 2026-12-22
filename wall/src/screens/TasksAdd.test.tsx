// @ts-ignore node's own file call; the stylesheet rules are read as text.
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { TasksPlace } from './TasksPlace';
import { withSteps } from '../styles/sheetText';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const field = () => screen.getByRole('textbox', { name: 'Add a task' }) as HTMLInputElement;
// The box is always open in the left column; this only lets the first read and the due effect settle.
const open = async () => {
  await flush();
};
const type = (v: string) => fireEvent.change(field(), { target: { value: v } });
const pressed = (name: string) => within(screen.getByRole('group', { name: ['Today', 'Tomorrow', 'None'].includes(name) ? 'Due' : 'Lane' })).getByRole('button', { name }).getAttribute('aria-pressed');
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

it('Create a Task is always open in the left column under Due today; Add left the top row and Find has no Add after it', async () => {
  render(<TasksPlace />);
  await flush();
  const ctl = document.querySelector('.tb-ctl') as HTMLElement;
  expect(within(ctl).getAllByRole('button').map((b) => b.textContent?.trim())).not.toContain('Add');
  const box = field().closest('form') as HTMLFormElement;
  expect(box.closest('.wing')).not.toBeNull();
  expect(box.getAttribute('aria-label')).toBe('Create a Task');
  expect(field().placeholder).toBe('Create a Task');
  expect(screen.getByRole('group', { name: 'View' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Lane' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Due' })).toBeTruthy();
  expect(within(screen.getByRole('group', { name: 'Lane' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Urgent + Important', 'Urgent', 'Important', 'Neither']);
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
});

it('Escape in the field clears the text and keeps the box', async () => {
  render(<TasksPlace />);
  await flush();
  type('Half typed');
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(field().value).toBe('');
  expect(screen.getByRole('textbox', { name: 'Add a task' })).toBeTruthy();
});

it('the field is 16 px or more, the lane starts on Neither and the due on Today in the Today view', async () => {
  render(<TasksPlace />);
  await flush();
  await open();
  // Read from disk: vitest hands a stylesheet import back empty.
  const css = withSteps(readFileSync('src/styles/tasks.css', 'utf8') as string);
  const size = /\.tb-addtext \{[^}]*font: \d+ (\d+)px/.exec(css);
  expect(Number(size?.[1])).toBeGreaterThanOrEqual(16);
  expect(pressed('Neither')).toBe('true');
  expect(pressed('Urgent')).toBe('false');
  expect(pressed('Today')).toBe('true');
  expect(pressed('None')).toBe('false');
});

it('the due follows the view while the draft is empty: None when the view is not Today', async () => {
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
  expect(addedStatus().textContent).toMatch(/^Added to Urgent \+ Important \(not in this view\)\.?$/);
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
  expect(screen.getByRole('alert').textContent).toBe('Not added: error 500');
  expect(field().value).toBe('Keep me');
  expect(addedStatus().textContent).toBe('');
  expect(reads).toBe(before + 1);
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
  expect(screen.getByRole('alert').textContent).toBe('Title over 200 characters');
  type('a‮b');
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  await flush();
  expect(screen.getByRole('alert').textContent).toBe('Title has a bad character');
  expect(sent).toEqual([]);
});

const submit = () => fireEvent.submit(field().closest('form') as HTMLFormElement);
const deferred = () => {
  const calls: { a: unknown; ok: (id: string) => void; fail: (e: unknown) => void }[] = [];
  mocks.set('wall2_task_add', (a) => new Promise<string>((ok, fail) => calls.push({ a, ok, fail })));
  return calls;
};

it('Escape during a send keeps the draft and the write; success then clears it and announces', async () => {
  const calls = deferred();
  render(<TasksPlace />);
  await flush();
  type('Late win');
  submit();
  await flush();
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(field().value).toBe('Late win');
  await act(async () => calls[0].ok('n1'));
  await flush();
  expect(addedStatus().textContent).toMatch(/^Added to Neither/);
  expect(field().value).toBe('');
  expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  expect(calls).toHaveLength(1);
});

it('a send that fails keeps the draft and shows the reason under the box, and the box can send again', async () => {
  const calls = deferred();
  render(<TasksPlace />);
  await flush();
  type('Late loss');
  submit();
  await flush();
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => calls[0].fail('The service answered 500'));
  await flush();
  expect(screen.getByRole('alert').textContent).toBe('Not added: error 500');
  expect(screen.getByRole('alert').closest('.tb-addbar')).not.toBeNull();
  expect(addedStatus().textContent).toBe('');
  expect(field().value).toBe('Late loss');
  expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(false);
});

it('while a send is in flight the box says Adding, Add is blocked and Enter sends nothing more', async () => {
  const calls = deferred();
  render(<TasksPlace />);
  await flush();
  type('Still going');
  submit();
  await flush();
  expect(field().value).toBe('Still going');
  expect((screen.getByRole('button', { name: 'Adding' }) as HTMLButtonElement).disabled).toBe(true);
  submit();
  fireEvent.keyDown(field(), { key: 'Enter' });
  await flush();
  expect(calls).toHaveLength(1);
  await act(async () => calls[0].ok('n1'));
  await flush();
  expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  expect(field().value).toBe('');
  expect(document.activeElement).toBe(field());
});

it('two submits before a re-render send once', async () => {
  const calls = deferred();
  render(<TasksPlace />);
  await flush();
  await open();
  type('Twice');
  const form = field().closest('form') as HTMLFormElement;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  await flush();
  expect(calls).toHaveLength(1);
});

it('pressing Enter in the focused field adds once, and repeated Enter while sending sends nothing more', async () => {
  const calls = deferred();
  render(<TasksPlace />);
  await flush();
  await open();
  type('By keyboard');
  field().focus();
  const enter = fireEvent.keyDown(field(), { key: 'Enter', code: 'Enter' });
  expect(enter).toBe(false);
  await flush();
  expect(calls).toHaveLength(1);
  expect(calls[0].a).toEqual({ title: 'By keyboard', lane: 'q4', due: 'today' });
  fireEvent.keyDown(field(), { key: 'Enter', code: 'Enter', repeat: true });
  fireEvent.keyDown(field(), { key: 'Enter', code: 'Enter' });
  await flush();
  expect(calls).toHaveLength(1);
  await act(async () => calls[0].ok('n1'));
  await flush();
  expect(field().value).toBe('');
});

it('a failed add reads the board again; a timeout says to check the board before adding again', async () => {
  mocks.set('wall2_task_add', () => Promise.reject(new Error('Could not reach the service')));
  render(<TasksPlace />);
  await flush();
  await open();
  type('Maybe landed');
  const before = reads;
  submit();
  await flush();
  expect(reads).toBe(before + 1);
  expect(screen.getByRole('alert').textContent).toBe('No answer: check the board');
});

it('a task outside the current view or Find is announced as not in this view', async () => {
  mocks.set('wall2_task_add', () => 'n1');
  render(<TasksPlace />);
  await flush();
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'None' }));
  type('Someday');
  submit();
  await flush();
  expect(addedStatus().textContent).toMatch(/^Added to Neither \(not in this view\)\.?$/);
  fireEvent.click(within(screen.getByRole('group', { name: 'Due' })).getByRole('button', { name: 'Today' }));
  type('Now');
  submit();
  await flush();
  expect(addedStatus().textContent).toMatch(/^Added to Neither\.?$/);
});

const longRaw = 'Proxy error: upstream connect error or disconnect/reset before headers. reset reason: connection failure, transport failure reason: delayed connect error: 111';

it('a long raw failure message shows as a short fixed line, never itself', async () => {
  mocks.set('wall2_task_add', () => Promise.reject(new Error(longRaw)));
  render(<TasksPlace />);
  await flush();
  await open();
  type('Raw failure');
  submit();
  await flush();
  const text = screen.getByRole('alert').textContent ?? '';
  expect(text).toBe('Could not add the task');
  expect(text.length).toBeLessThan(30);
});

it('the reason is a button over the due chips only: a tap or Escape clears it and keeps the text, the lane chips stay usable', async () => {
  mocks.set('wall2_task_add', () => Promise.reject('The service answered 500'));
  render(<TasksPlace />);
  await flush();
  await open();
  type('Keep me');
  submit();
  await flush();
  const days = () => document.querySelector('.tb-adddays') as HTMLElement;
  const lane = screen.getByRole('button', { name: 'Urgent' }) as HTMLButtonElement;
  expect(lane.disabled).toBe(false);
  expect(document.querySelector('.tb-adddue .tb-adderr')?.tagName).toBe('BUTTON');
  // A tap on the reason clears it; the text stays.
  fireEvent.click(document.querySelector('.tb-adderr') as HTMLElement);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(days()).toBeTruthy();
  expect(field().value).toBe('Keep me');
  // Escape clears the reason only; a second Escape clears the text.
  submit();
  await flush();
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(field().value).toBe('Keep me');
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(field().value).toBe('');
  // A lane or a day change clears a reason too.
  type('Again');
  submit();
  await flush();
  fireEvent.click(lane);
  expect(screen.queryByRole('alert')).toBeNull();
  submit();
  await flush();
  expect(screen.getByRole('alert')).toBeTruthy();
});
