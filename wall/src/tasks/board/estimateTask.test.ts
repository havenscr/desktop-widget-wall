import { afterEach, expect, it } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { estimateAnnouncement, estimateField, isEstimateChoice, NO_ANSWER_ESTIMATE, setTaskEstimate } from './estimateTask';

afterEach(() => mocks.clear());

it('knows only the five typed choices; each sets a size, clear sets none', () => {
  for (const ok of ['15', '30', '45', '60plus', 'clear']) expect(isEstimateChoice(ok), ok).toBe(true);
  for (const bad of ['20', '60', '', 'junk', '15 ', 'Clear', '60PLUS', null, 15, undefined]) expect(isEstimateChoice(bad), String(bad)).toBe(false);
  expect(estimateField('45')).toBe('45');
  expect(estimateField('60plus')).toBe('60plus');
  expect(estimateField('clear')).toBeNull();
  expect(estimateField('20')).toBeUndefined();
});

it('announces the pick in words', () => {
  expect(estimateAnnouncement('30')).toBe('Estimate 30 minutes');
  expect(estimateAnnouncement('60plus')).toBe('Estimate 1 hour or more');
  expect(estimateAnnouncement('clear')).toBe('Estimate cleared');
  expect(estimateAnnouncement('nope')).toBe('');
});

it('sends the id and the choice to the command', async () => {
  const sent: unknown[] = [];
  mocks.set('wall2_task_estimate', (a) => void sent.push(a));
  await setTaskEstimate('t1', '15');
  await setTaskEstimate('t2', 'clear');
  expect(sent).toEqual([
    { id: 't1', estimate: '15' },
    { id: 't2', estimate: 'clear' },
  ]);
});

it('refuses a bad id or choice before the command is called', async () => {
  let calls = 0;
  mocks.set('wall2_task_estimate', () => void (calls += 1));
  await expect(setTaskEstimate('', '15')).rejects.toThrow('Unknown task');
  await expect(setTaskEstimate('  ', '15')).rejects.toThrow('Unknown task');
  for (const bad of ['', '20', '60', 'junk', '١٥']) await expect(setTaskEstimate('t1', bad)).rejects.toThrow('Invalid estimate');
  expect(calls).toBe(0);
});

it('turns a command error into a plain reason, and a timeout into the check-the-board line', async () => {
  mocks.set('wall2_task_estimate', () => Promise.reject('The service answered 500'));
  await expect(setTaskEstimate('t1', '30')).rejects.toThrow('The service answered 500');
  mocks.set('wall2_task_estimate', () => Promise.reject(new Error('Could not reach the service')));
  await expect(setTaskEstimate('t1', '30')).rejects.toThrow(NO_ANSWER_ESTIMATE);
  mocks.set('wall2_task_estimate', () => Promise.reject(new Error('')));
  await expect(setTaskEstimate('t1', '30')).rejects.toThrow('Could not set the estimate');
});
