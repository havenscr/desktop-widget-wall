import { afterEach, expect, it } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { addTask, checkTitle, TITLE_MAX } from './addTask';

afterEach(() => mocks.clear());

it('checks the title: trimmed, 1 to 200 characters, no control or invisible characters', () => {
  expect(checkTitle('  Buy milk  ')).toEqual({ title: 'Buy milk' });
  expect(checkTitle('x'.repeat(TITLE_MAX))).toEqual({ title: 'x'.repeat(TITLE_MAX) });
  expect(checkTitle('日本語 é')).toEqual({ title: '日本語 é' });
  for (const bad of ['', '   ', '\t\n', 'a\nb', 'a\u0000b', 'a‮b', 'a​b', 'a⁦b', 'a﻿b', 'x'.repeat(TITLE_MAX + 1)]) {
    expect('error' in checkTitle(bad), JSON.stringify(bad)).toBe(true);
  }
  // Counted in characters, not code units: 200 emoji pass, 201 do not.
  expect('error' in checkTitle('😀'.repeat(200))).toBe(false);
  expect('error' in checkTitle('😀'.repeat(201))).toBe(true);
});

it('sends the trimmed title, the lane and the due choice, and returns the id', async () => {
  const sent: unknown[] = [];
  mocks.set('wall2_task_add', (a) => (sent.push(a), 'new1'));
  await expect(addTask('  Buy milk ', 'q3', 'tomorrow')).resolves.toBe('new1');
  await expect(addTask('Call', 'q4', null)).resolves.toBe('new1');
  expect(sent).toEqual([
    { title: 'Buy milk', lane: 'q3', due: 'tomorrow' },
    { title: 'Call', lane: 'q4', due: null },
  ]);
});

it('refuses a bad title, lane or due before the command is called', async () => {
  const sent: unknown[] = [];
  mocks.set('wall2_task_add', (a) => (sent.push(a), 'x'));
  await expect(addTask('   ', 'q1', null)).rejects.toThrow('Type a title first');
  await expect(addTask('a\nb', 'q1', null)).rejects.toThrow('cannot be used');
  await expect(addTask('x'.repeat(201), 'q1', null)).rejects.toThrow('over 200');
  // @ts-expect-error a lane the type does not allow
  await expect(addTask('ok', 'q9', null)).rejects.toThrow('Invalid lane');
  // @ts-expect-error a due the type does not allow
  await expect(addTask('ok', 'q1', 'next week')).rejects.toThrow('Invalid due');
  expect(sent).toEqual([]);
});

it('turns a refusal from the command (a string or an Error) into its plain reason', async () => {
  mocks.set('wall2_task_add', () => Promise.reject('The service answered 500'));
  await expect(addTask('ok', 'q1', null)).rejects.toThrow('The service answered 500');
  mocks.set('wall2_task_add', () => Promise.reject(new Error('Could not reach the service')));
  await expect(addTask('ok', 'q1', null)).rejects.toThrow('No answer from the task app; check the board before adding again');
  mocks.set('wall2_task_add', () => Promise.reject(undefined));
  await expect(addTask('ok', 'q1', null)).rejects.toThrow('Could not add the task');
  mocks.set('wall2_task_add', () => undefined);
  await expect(addTask('ok', 'q1', null)).rejects.toThrow('Could not add the task');
});
