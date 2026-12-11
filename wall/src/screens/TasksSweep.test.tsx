import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { LAST_ONE, SNOOZE_PASSED } from '../tasks/board/Sweep';
import { TasksPlace } from './TasksPlace';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const FRI = new Date(2026, 10, 13, 10, 24);
const WED = new Date(2026, 10, 11, 10, 24);
const ago = (d: number) => new Date(2026, 10, 13 - d, 9).toISOString();
const item = (id: string, title: string, o: Record<string, unknown> = {}) => ({ id, title, due_at: null, due_is_all_day: false, quadrant: 'q1', est: null, tags: [], updated_at: ago(1), ...o });
const board = () => [
  item('a', 'Alpha late', { due_at: '2026-11-04T00:00:00Z', due_is_all_day: true }),
  item('b', 'Bravo idle', { updated_at: ago(40), quadrant: 'q3' }),
  item('c', 'Charlie fresh'),
];
let dues: { id: string; due: string }[] = [];
let dones: string[] = [];
let moves: { id: string; lane: string }[] = [];
let dueFails = false;

const start = async (when: Date) => {
  vi.setSystemTime(when);
  render(<TasksPlace />);
  await flush();
};
const chip = () => screen.queryByRole('button', { name: /Friday sweep/ });
const key = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });
// A decision locks the keys for 400 ms; a press waits it out.
const press = async (name: string) => {
  fireEvent.click(key(name));
  await flush(450);
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  dues = [];
  dones = [];
  moves = [];
  dueFails = false;
  mocks.set('wall2_tasks_board', () => board());
  mocks.set('wall2_task_due', async (a) => {
    dues.push(a as { id: string; due: string });
    if (dueFails) throw new Error('The service answered 500');
  });
  mocks.set('wall2_task_done', async (a) => void dones.push((a as { id: string }).id));
  mocks.set('wall2_task_move', async (a) => void moves.push(a as { id: string; lane: string }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
});

it('the chip shows on a Friday with the stale count, and not on another day', async () => {
  await start(FRI);
  expect(chip()?.textContent).toBe('Friday sweep 2');
  cleanup();
  await start(WED);
  expect(chip()).toBeNull();
});

it('a card shows the task, a progress line and four keys; Keep writes nothing and is remembered for the week', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  expect(screen.getByRole('heading', { name: 'Alpha late' })).toBeTruthy();
  expect(document.querySelector('.sw-count')?.textContent).toBe('1 of 2');
  expect(['Keep', 'Next week', 'Move', 'Close'].map((n) => key(n).textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Keep'), expect.stringContaining('Next week'), expect.stringContaining('Move'), expect.stringContaining('Close')]));
  await press('Keep');
  expect(dues.length + dones.length + moves.length).toBe(0);
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem('wall2.tasks.sweep')!).ids).toEqual(['a']);
});

it('Next week writes the coming Monday, Close ticks done, then the done screen tallies and the chip is gone', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  expect(dues).toEqual([{ id: 'a', due: 'next_week' }]);
  await press('Close');
  expect(dones).toEqual(['b']);
  expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
  expect(document.querySelector('[data-tally="Next week"] dd')?.textContent).toBe('1');
  expect(document.querySelector('[data-tally="Closed"] dd')?.textContent).toBe('1');
  fireEvent.click(screen.getByRole('button', { name: 'Back to the board' }));
  await flush();
  expect(chip()).toBeNull();
});

it('Move opens the Move menu and writes the picked lane', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Move');
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Neither' }));
  await flush();
  expect(moves).toEqual([{ id: 'a', lane: 'q4' }]);
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
});

const back = async () => {
  fireEvent.click(screen.getByRole('button', { name: /^Back to \d+ that did not save/ }));
  await flush(450);
};

it('a failed write keeps its place: the pass goes on, then the task comes back with the reason; Try again retries', async () => {
  dueFails = true;
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  await press('Keep');
  expect(screen.getByRole('heading', { name: 'Not everything saved' })).toBeTruthy();
  await back();
  expect(screen.getByRole('heading', { name: 'Alpha late' })).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('Could not set the due date: The service answered 500');
  dueFails = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await flush(450);
  expect(dues.length).toBe(2);
  expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
});

it('a failure behind the pass never swaps the card under the finger', async () => {
  dueFails = true;
  mocks.set('wall2_tasks_board', () => [...board(), item('d', 'Delta idle', { updated_at: ago(30) })]);
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  expect(document.querySelector('.sw-note')?.textContent).toContain('1 did not save');
  await press('Keep');
  expect(screen.getByRole('heading', { name: 'Delta idle' })).toBeTruthy();
});

it('Skip drops a failed task without a write; Escape and Done for now close the sweep', async () => {
  dueFails = true;
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  await press('Keep');
  await back();
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  await flush(450);
  expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
  expect(document.querySelector('[data-tally="Skipped"] dd')?.textContent).toBe('1');
  fireEvent.keyDown(screen.getByRole('region', { name: 'Friday sweep' }), { key: 'Escape' });
  await flush();
  expect(screen.queryByRole('region', { name: 'Friday sweep' })).toBeNull();
  expect(JSON.parse(localStorage.getItem('wall2.tasks.sweep')!).ids).toEqual(['b']);
});

const stored = () => JSON.parse(localStorage.getItem('wall2.tasks.sweep') ?? '{"ids":[]}').ids as string[];

it('a kept task is asked again next Friday on a wall left running', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Keep');
  await press('Keep');
  fireEvent.click(screen.getByRole('button', { name: 'Back to the board' }));
  await flush();
  expect(chip()).toBeNull();
  vi.setSystemTime(new Date(2026, 10, 20, 10, 24));
  await flush(30_000);
  expect(chip()?.textContent).toBe('Friday sweep 2');
});

it('every settled decision is stored for the week, so a reload does not bring them back', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  await press('Close');
  expect(stored().sort()).toEqual(['a', 'b']);
  cleanup();
  await start(FRI);
  expect(chip()).toBeNull();
});

it('leaving while a write is pending, then it fails: the task is not stored and comes back on the chip', async () => {
  let fail: (e: Error) => void = () => {};
  mocks.set('wall2_task_due', () => new Promise<void>((_, rej) => (fail = rej)));
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Next week');
  fireEvent.click(screen.getByRole('button', { name: 'Done for now' }));
  await flush();
  expect(stored()).toEqual([]);
  await act(async () => {
    fail(new Error('The service answered 500'));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(stored()).toEqual([]);
  expect(chip()?.textContent).toBe('Friday sweep 2');
});

it('each board read refreshes the card and drops tasks that left the board', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  expect(screen.getByRole('heading', { name: 'Alpha late' })).toBeTruthy();
  mocks.set('wall2_tasks_board', () => [item('a', 'Alpha renamed', { due_at: '2026-11-04T00:00:00Z', due_is_all_day: true, quadrant: 'q2' }), item('c', 'Charlie fresh')]);
  await flush(120_000);
  expect(screen.getByRole('heading', { name: 'Alpha renamed' })).toBeTruthy();
  expect(document.querySelector('.sw-count')?.textContent).toBe('1 of 1');
  await press('Keep');
  expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
  expect(stored()).toEqual(['a']);
});

it('the current task leaving the board moves to the next one, and a tap meant for it is ignored', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  const staleKey = key('Close');
  const stale = staleKey.dataset.task;
  mocks.set('wall2_tasks_board', () => board().filter((x) => x.id !== 'a'));
  await flush(120_000);
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  staleKey.dataset.task = stale;
  fireEvent.click(staleKey);
  await flush(450);
  expect(dones).toEqual([]);
});

it('a double tap on Close closes one task only, and a held Enter does not act', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  const close = key('Close');
  fireEvent.click(close);
  fireEvent.click(close);
  await flush();
  expect(dones).toEqual(['a']);
  expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
  await flush(450);
  const held = fireEvent.keyDown(key('Close'), { key: 'Enter', repeat: true });
  expect(held).toBe(false);
});

it('the Move menu is shut when the card changes', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  await press('Move');
  expect(screen.getByRole('menuitemradio', { name: 'Neither' })).toBeTruthy();
  await press('Keep');
  expect(screen.queryByRole('menuitemradio', { name: 'Neither' })).toBeNull();
});

it('closing the sweep returns focus to the chip while it shows, else to Find', async () => {
  await start(FRI);
  fireEvent.click(chip()!);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Done for now' }));
  await flush();
  expect(document.activeElement).toBe(chip());
  fireEvent.click(chip()!);
  await flush();
  await press('Keep');
  await press('Keep');
  fireEvent.click(screen.getByRole('button', { name: 'Back to the board' }));
  await flush();
  expect(chip()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Find/ }));
});

describe('snooze keys, Skip for now and Expand', () => {
  let snoozes: { id: string; slot: string }[] = [];
  let snoozeFails = false;
  beforeEach(() => {
    snoozes = [];
    snoozeFails = false;
    mocks.set('wall2_task_snooze', async (a) => {
      snoozes.push(a as { id: string; slot: string });
      if (snoozeFails) throw new Error('The service answered 500');
      return { needsConfirm: false, repeatCleared: false, updatedAt: null };
    });
  });
  const open = async () => {
    await start(FRI);
    fireEvent.click(chip()!);
    await flush();
  };
  const snzKeys = () => [...document.querySelectorAll<HTMLButtonElement>('.sw-snz-keys .sw-key')];
  const tally = (label: string) => document.querySelector(`[data-tally="${label}"] dd`)?.textContent;

  it('shows the board snooze days without Next Monday, then Pick a day; each day key sends its slot', async () => {
    await open();
    expect(snzKeys().map((k) => k.textContent)).toEqual(['Later today1 PM', 'Tonight6 PM', 'TomorrowSat 9 AM', 'TomorrowSat 1 PM', 'Next TuesdayNov 17', 'Pick a dayDate and time']);
    expect(document.querySelector('.sw-snz')?.textContent).not.toContain('Next Monday');
    const slots = snzKeys().slice(0, 5).map((k) => k.dataset.slot);
    expect(slots).toEqual(['later:13', 'later:18', 'tomorrow_am', 'tomorrow_pm', 'next_tue']);
    fireEvent.click(snzKeys()[2]!);
    await flush(450);
    expect(snoozes).toEqual([{ id: 'a', slot: 'tomorrow_am' }]);
    expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
    fireEvent.click(snzKeys()[4]!);
    await flush(450);
    expect(snoozes[1]).toEqual({ id: 'b', slot: 'next_tue' });
    expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
    expect(tally('Snoozed')).toBe('2');
    expect(document.querySelector('.sw-end .sw-facts')?.textContent).toContain('2 snoozed');
    expect(JSON.parse(localStorage.getItem('wall2.tasks.sweep')!).ids).toEqual(['a', 'b']);
  });

  it('a task due later than today gets no Later today or Tonight', async () => {
    mocks.set('wall2_tasks_board', () => [item('a', 'Alpha idle', { updated_at: ago(40), due_at: '2026-11-20T00:00:00Z', due_is_all_day: true })]);
    await open();
    expect(snzKeys().map((k) => k.dataset.slot ?? 'pick')).toEqual(['tomorrow_am', 'tomorrow_pm', 'next_tue', 'pick']);
  });

  it('Pick a day: a date alone is all day, a date and time sets the time; Back and Escape return to the row', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: /^Pick a day/ }));
    await flush();
    const dialog = screen.getByRole('dialog', { name: 'Pick a day' });
    expect(dialog).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Pick a day/ }));
    await flush();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: 'Friday sweep' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Pick a day/ }));
    await flush();
    fireEvent.change(document.querySelector('.sw-date input[type="date"]')!, { target: { value: '2026-11-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
    await flush(450);
    expect(snoozes).toEqual([{ id: 'a', slot: 'date:2026-11-20' }]);
    fireEvent.click(screen.getByRole('button', { name: /^Pick a day/ }));
    await flush();
    fireEvent.change(document.querySelector('.sw-date input[type="date"]')!, { target: { value: '2026-11-21' } });
    fireEvent.change(document.querySelector('.sw-date input[type="time"]')!, { target: { value: '14:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
    await flush(450);
    expect(snoozes[1]).toEqual({ id: 'b', slot: 'date:2026-11-21T14:30' });
  });

  it('Pick a day keeps Tab inside it', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: /^Pick a day/ }));
    await flush();
    const dialog = screen.getByRole('dialog');
    const all = [...dialog.querySelectorAll<HTMLElement>('button, input')].filter((x) => !x.hasAttribute('disabled'));
    all[all.length - 1]!.focus();
    fireEvent.keyDown(all[all.length - 1]!, { key: 'Tab' });
    expect(document.activeElement).toBe(all[0]);
    fireEvent.keyDown(all[0]!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(all[all.length - 1]);
  });

  it('the snooze keys come before the four keys in Tab order, and the card still focuses Keep', async () => {
    await open();
    const order = [...document.querySelectorAll<HTMLElement>('.sw-card .sw-key')].map((k) => k.textContent);
    expect(order.slice(0, 6).every((t, i) => t === snzKeys()[i]!.textContent)).toBe(true);
    expect(order[6]).toContain('Keep');
    expect(document.activeElement?.textContent).toContain('Keep');
  });

  it('a failed snooze keeps its place with the reason; Try again sends the slot again', async () => {
    snoozeFails = true;
    await open();
    fireEvent.click(snzKeys()[0]!);
    await flush(450);
    expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
    await press('Keep');
    expect(screen.getByRole('heading', { name: 'Not everything saved' })).toBeTruthy();
    expect(tally('Snoozed')).toBe('0');
    await back();
    expect(screen.getByRole('alert').textContent).toContain('Could not snooze the task: The service answered 500');
    snoozeFails = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await flush(450);
    expect(snoozes).toEqual([
      { id: 'a', slot: 'later:13' },
      { id: 'a', slot: 'later:13' },
    ]);
    expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
    expect(tally('Snoozed')).toBe('1');
  });

  it('Skip for now sends the task to the end once; a second Skip leaves it skipped, not stored', async () => {
    await open();
    expect(document.querySelector('.sw-up li')?.textContent).toBe('Bravo idle');
    await press('Skip for now');
    expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
    expect(document.querySelector('.sw-up li')?.textContent).toBe('Alpha late');
    await press('Keep');
    expect(screen.getByRole('heading', { name: 'Alpha late' })).toBeTruthy();
    await press('Skip for now');
    expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
    expect(tally('Skipped')).toBe('1');
    expect(tally('Kept')).toBe('1');
    expect(snoozes.length + dues.length + dones.length + moves.length).toBe(0);
    expect(JSON.parse(localStorage.getItem('wall2.tasks.sweep')!).ids).toEqual(['b']);
  });

  it('Expand turns into Shrink and back; Done for now and finishing the pass reset it', async () => {
    await open();
    const place = () => document.querySelector('.tasks-place')!;
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    await flush();
    expect(place().classList.contains('sweep-big')).toBe(true);
    expect(document.querySelector('.sw')?.classList.contains('big')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Shrink' }));
    await flush();
    expect(place().classList.contains('sweep-big')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Done for now' }));
    await flush();
    expect(place().classList.contains('sweep-big')).toBe(false);
    fireEvent.click(chip()!);
    await flush();
    expect(screen.getByRole('button', { name: 'Expand' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    await flush();
    await press('Keep');
    await press('Keep');
    expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
    expect(place().classList.contains('sweep-big')).toBe(false);
    expect(screen.getByRole('button', { name: 'Expand' })).toBeTruthy();
  });
  it('a failed Later today whose hour has gone asks for another time instead of Try again', async () => {
    snoozeFails = true;
    await open();
    fireEvent.click(snzKeys()[0]!);
    await flush(450);
    await press('Keep');
    await back();
    snoozeFails = false;
    vi.setSystemTime(new Date(2026, 10, 13, 16, 30));
    // The board's clock ticks every 30 seconds, and the keys follow it.
    await flush(31_000);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await flush(450);
    expect(snoozes).toEqual([{ id: 'a', slot: 'later:13' }]);
    expect(screen.getByRole('alert').textContent).toContain(SNOOZE_PASSED);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(snzKeys().length).toBeGreaterThan(1);
    fireEvent.click(snzKeys()[0]!);
    await flush(450);
    expect(snoozes[1]).toEqual({ id: 'a', slot: 'tomorrow_am' });
    expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
  });

  it('a failed Later today retried after 11 sends the hour the row has now', async () => {
    snoozeFails = true;
    await open();
    fireEvent.click(snzKeys()[0]!);
    await flush(450);
    await press('Keep');
    await back();
    snoozeFails = false;
    vi.setSystemTime(new Date(2026, 10, 13, 11, 30));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await flush(450);
    expect(snoozes).toEqual([
      { id: 'a', slot: 'later:13' },
      { id: 'a', slot: 'later:18' },
    ]);
    expect(tally('Snoozed')).toBe('1');
  });

  it('Skip for now on the last open task says it is the last one; a second Skip leaves it', async () => {
    await open();
    await press('Keep');
    expect(document.querySelector('.sw-last')).toBeNull();
    await press('Skip for now');
    expect(screen.getByRole('heading', { name: 'Bravo idle' })).toBeTruthy();
    expect(document.querySelector('.sw-last[role="status"]')?.textContent).toBe(LAST_ONE);
    await press('Skip for now');
    expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
    expect(tally('Skipped')).toBe('1');
  });

  it('a settled snooze is stored for the week; one that fails after Done for now is not', async () => {
    let fail: (e: Error) => void = () => undefined;
    mocks.set('wall2_task_snooze', (a) => {
      snoozes.push(a as { id: string; slot: string });
      if (snoozes.length === 1) return Promise.resolve({ needsConfirm: false, repeatCleared: false, updatedAt: null });
      return new Promise((_, reject) => (fail = reject));
    });
    await open();
    fireEvent.click(snzKeys()[1]!);
    await flush(450);
    expect(JSON.parse(localStorage.getItem('wall2.tasks.sweep')!).ids).toEqual(['a']);
    fireEvent.click(snzKeys()[1]!);
    await flush(50);
    fireEvent.click(screen.getByRole('button', { name: 'Done for now' }));
    await flush();
    fail(new Error('The service answered 500'));
    await flush(450);
    expect(snoozes.map((x) => x.id)).toEqual(['a', 'b']);
    expect(JSON.parse(localStorage.getItem('wall2.tasks.sweep')!).ids).toEqual(['a']);
  });

  it('Skip for now on a failed card being reviewed skips it at once, not stored', async () => {
    dueFails = true;
    await open();
    await press('Next week');
    await press('Keep');
    await back();
    expect(screen.getByRole('heading', { name: 'Alpha late' })).toBeTruthy();
    await press('Skip for now');
    expect(screen.getByRole('heading', { name: 'Sweep done' })).toBeTruthy();
    expect(tally('Skipped')).toBe('1');
    expect(JSON.parse(localStorage.getItem('wall2.tasks.sweep')!).ids).toEqual(['b']);
  });

  it('Monday to Thursday, This weekend shows and the five-key cap cuts Next Tuesday', async () => {
    window.history.replaceState(null, '', '/?sweep=on');
    try {
      await start(WED);
      fireEvent.click(chip()!);
      await flush();
      expect(snzKeys().map((k) => k.dataset.slot ?? 'pick')).toEqual(['later:13', 'later:18', 'tomorrow_am', 'tomorrow_pm', 'weekend', 'pick']);
      expect(document.querySelector('.sw-snz')?.textContent).not.toContain('Next Tuesday');
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });
});
