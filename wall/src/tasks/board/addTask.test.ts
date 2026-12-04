import { afterEach, expect, it } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { addReason, addTask, checkTitle, REASON_TITLE_CHAR, REASON_TITLE_EMPTY, REASON_TITLE_LONG, TITLE_MAX } from './addTask';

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
  await expect(addTask('a\nb', 'q1', null)).rejects.toThrow('Title has a bad character');
  await expect(addTask('x'.repeat(201), 'q1', null)).rejects.toThrow('Title over 200 characters');
  // @ts-expect-error a lane the type does not allow
  await expect(addTask('ok', 'q9', null)).rejects.toThrow('Invalid lane');
  // @ts-expect-error a due the type does not allow
  await expect(addTask('ok', 'q1', 'next week')).rejects.toThrow('Invalid due');
  expect(sent).toEqual([]);
});

it('turns a refusal from the command (a string or an Error) into its plain reason', async () => {
  mocks.set('wall2_task_add', () => Promise.reject('The service answered 500'));
  await expect(addTask('ok', 'q1', null)).rejects.toThrow('Not added: error 500');
  mocks.set('wall2_task_add', () => Promise.reject(new Error('Could not reach the service')));
  await expect(addTask('ok', 'q1', null)).rejects.toThrow('No answer: check the board');
  mocks.set('wall2_task_add', () => Promise.reject(undefined));
  await expect(addTask('ok', 'q1', null)).rejects.toThrow('Could not add the task');
  mocks.set('wall2_task_add', () => undefined);
  await expect(addTask('ok', 'q1', null)).rejects.toThrow('Could not add the task');
});

it('maps a long raw message to a short fixed line that fits one line', async () => {
  const raw = 'upstream connect error or disconnect/reset before headers. reset reason: connection failure, transport failure reason: delayed connect error: 111';
  mocks.set('wall2_task_add', () => Promise.reject(new Error(raw)));
  await expect(addTask('ok', 'q1', null)).rejects.toThrow('Could not add the task');
  expect(addReason(raw)).toBe('Could not add the task');
  expect(addReason(new Error('The service answered 503'))).toBe('Not added: error 503');
  // Every line it can return is 28 characters or fewer.
  for (const r of [addReason(raw), addReason('The service answered 500'), addReason('Could not reach the service'), REASON_TITLE_EMPTY, REASON_TITLE_LONG, REASON_TITLE_CHAR]) expect(r.length).toBeLessThanOrEqual(28);
});
