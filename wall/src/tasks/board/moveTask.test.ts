import { afterEach, expect, it } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { moveTask, NO_ANSWER_MOVE } from './moveTask';

afterEach(() => mocks.clear());

it('sends the id and the lane to the command', async () => {
  const sent: unknown[] = [];
  mocks.set('wall2_task_move', (a) => void sent.push(a));
  await moveTask('t1', 'q2');
  await moveTask('t2', 'q4');
  expect(sent).toEqual([
    { id: 't1', lane: 'q2' },
    { id: 't2', lane: 'q4' },
  ]);
});

it('refuses a bad id or lane before the command is called', async () => {
  let calls = 0;
  mocks.set('wall2_task_move', () => void (calls += 1));
  await expect(moveTask('', 'q1')).rejects.toThrow('Unknown task');
  await expect(moveTask('   ', 'q1')).rejects.toThrow('Unknown task');
  for (const lane of ['', 'q0', 'q5', 'Q1', 'urgent']) {
    await expect(moveTask('t1', lane as never)).rejects.toThrow('Invalid lane');
  }
  expect(calls).toBe(0);
});

it('turns a command error into a plain reason, and a timeout into the check-the-board line', async () => {
  mocks.set('wall2_task_move', () => Promise.reject('The service answered 500'));
  await expect(moveTask('t1', 'q1')).rejects.toThrow('The service answered 500');
  mocks.set('wall2_task_move', () => Promise.reject(new Error('Could not reach the service')));
  await expect(moveTask('t1', 'q1')).rejects.toThrow(NO_ANSWER_MOVE);
  mocks.set('wall2_task_move', () => Promise.reject(new Error('')));
  await expect(moveTask('t1', 'q1')).rejects.toThrow('Could not move the task');
});
