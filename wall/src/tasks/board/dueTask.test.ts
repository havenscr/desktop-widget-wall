import { afterEach, expect, it } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { dayWords, dueAnnouncement, dueFields, DUE_MAX_DAYS, NO_ANSWER_DUE, resolveDue, setTaskDue, snoozeResult } from './dueTask';

afterEach(() => mocks.clear());

// Sunday 8 March 2026, local noon.
const NOW = new Date(2026, 2, 8, 12, 0);

it('resolves each choice to a local day; next week is the coming Monday, seven days on from a Monday', () => {
  const day = (c: string, now = NOW) => {
    const r = resolveDue(c, now);
    return 'day' in r ? (r.day === null ? null : `${r.day.getFullYear()}-${r.day.getMonth() + 1}-${r.day.getDate()}`) : r.error;
  };
  expect(day('today')).toBe('2026-3-8');
  expect(day('tomorrow')).toBe('2026-3-9');
  expect(day('next_week')).toBe('2026-3-9');
  expect(day('next_week', new Date(2026, 2, 9, 9))).toBe('2026-3-16');
  expect(day('next_week', new Date(2026, 2, 11, 9))).toBe('2026-3-16');
  expect(day('clear')).toBeNull();
  expect(day('date:2026-03-20')).toBe('2026-3-20');
});

it('refuses junk, impossible dates, past dates and dates past two years', () => {
  for (const bad of ['', 'Today', 'soon', '2026-03-20', 'date:', 'date:2026-3-20', 'date:2026-02-30', 'date:2027-02-29', 'date:2026-13-01', 'date:2026-03-20 ']) {
    expect(resolveDue(bad, NOW), bad).toEqual({ error: 'Invalid due' });
  }
  expect(resolveDue('date:2026-03-07', NOW)).toEqual({ error: 'That date has passed' });
  expect(resolveDue('date:2028-03-08', NOW)).toHaveProperty('day');
  expect(resolveDue('date:2028-03-09', NOW)).toEqual({ error: 'That date is too far ahead' });
  expect(DUE_MAX_DAYS).toBe(731);
});

it('the stored fields are an all-day date, or none for clear', () => {
  expect(dueFields('tomorrow', NOW)).toEqual({ due_at: '2026-03-09T00:00:00Z', due_is_all_day: true });
  expect(dueFields('clear', NOW)).toEqual({ due_at: null, due_is_all_day: false });
  expect(dueFields('nope', NOW)).toBeNull();
});

it('announces the pick, and says when the row left the view', () => {
  expect(dueAnnouncement('tomorrow', NOW, false)).toBe('Due tomorrow');
  expect(dueAnnouncement('today', NOW, false)).toBe('Due today');
  expect(dueAnnouncement('date:2026-12-11', NOW, true)).toBe('Due Friday 11 Dec (not in this view)');
  expect(dueAnnouncement('clear', NOW, true)).toBe('Due date cleared (not in this view)');
  expect(dayWords(new Date(2026, 11, 12))).toBe('Saturday 12 Dec');
});

it('sends the id and the choice to the command', async () => {
  const sent: unknown[] = [];
  mocks.set('wall2_task_due', (a) => void sent.push(a));
  await setTaskDue('t1', 'tomorrow');
  await setTaskDue('t2', 'clear');
  expect(sent).toEqual([
    { id: 't1', due: 'tomorrow' },
    { id: 't2', due: 'clear' },
  ]);
});

it('refuses a bad id or choice before the command is called', async () => {
  let calls = 0;
  mocks.set('wall2_task_due', () => void (calls += 1));
  await expect(setTaskDue('', 'today')).rejects.toThrow('Unknown task');
  await expect(setTaskDue('  ', 'today')).rejects.toThrow('Unknown task');
  for (const bad of ['', 'soon', 'date:2026-02-30', 'date:2001-01-01', 'date:2999-01-01']) {
    await expect(setTaskDue('t1', bad)).rejects.toThrow();
  }
  expect(calls).toBe(0);
});

it('turns a command error into a plain reason, and a timeout into the check-the-board line', async () => {
  mocks.set('wall2_task_due', () => Promise.reject('The service answered 500'));
  await expect(setTaskDue('t1', 'today')).rejects.toThrow('The service answered 500');
  mocks.set('wall2_task_due', () => Promise.reject(new Error('Could not reach the service')));
  await expect(setTaskDue('t1', 'today')).rejects.toThrow(NO_ANSWER_DUE);
  mocks.set('wall2_task_due', () => Promise.reject(new Error('')));
  await expect(setTaskDue('t1', 'today')).rejects.toThrow('Could not set the due date');
});

it('a repeat question carries the version it asked about; Stop repeating sends it back', async () => {
  expect(snoozeResult({ needsConfirm: true, repeatCleared: false, updatedAt: 'v1' })).toEqual({ needsConfirm: true, repeatCleared: false, updatedAt: 'v1' });
  expect(snoozeResult({ needsConfirm: true, updatedAt: 5 })).toEqual({ needsConfirm: true, repeatCleared: false, updatedAt: null });
  expect(snoozeResult(null)).toEqual({ needsConfirm: false, repeatCleared: false, updatedAt: null });
  const args: unknown[] = [];
  mocks.set('wall2_task_due', (a) => {
    args.push(a);
    return { needsConfirm: false, repeatCleared: true };
  });
  await setTaskDue('t1', 'clear', new Date(), 'v1');
  await setTaskDue('t1', 'clear');
  expect(args).toEqual([{ id: 't1', due: 'clear', stopRepeatAt: 'v1' }, { id: 't1', due: 'clear' }]);
});
