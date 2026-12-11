import { afterEach, expect, it } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { deleteTask, turnIntoNote } from './noteDelete';

afterEach(() => mocks.clear());

it('sends only the id, and reads already from the answer', async () => {
  const sent: [string, unknown][] = [];
  mocks.set('wall2_task_kind', (a) => (sent.push(['kind', a]), { already: false }));
  mocks.set('wall2_task_delete', (a) => (sent.push(['delete', a]), { already: true }));
  expect(await turnIntoNote('t1')).toEqual({ already: false });
  expect(await deleteTask('t2')).toEqual({ already: true });
  expect(sent).toEqual([
    ['kind', { id: 't1' }],
    ['delete', { id: 't2' }],
  ]);
  mocks.set('wall2_task_kind', () => ({ already: 'yes' }));
  expect(await turnIntoNote('t1')).toEqual({ already: false });
  mocks.set('wall2_task_kind', () => null);
  expect(await turnIntoNote('t1')).toEqual({ already: false });
});

it("rejects with the native side's reason, or a plain one", async () => {
  mocks.set('wall2_task_delete', () => {
    throw 'On the DevOps board: delete it in AE Tasks';
  });
  await expect(deleteTask('t1')).rejects.toThrow('On the DevOps board: delete it in AE Tasks');
  mocks.set('wall2_task_delete', () => {
    throw new Error('  ');
  });
  await expect(deleteTask('t1')).rejects.toThrow('Could not delete the task');
  mocks.set('wall2_task_kind', () => {
    throw '';
  });
  await expect(turnIntoNote('t1')).rejects.toThrow('Could not turn the task into a note');
});
