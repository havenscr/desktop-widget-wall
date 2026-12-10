import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import type { BriefOut } from '../bridge/meetBrief';
import { boardReadDone, LOCKED_NOTE, resetLocksForTests } from './addFlow';
import { CATCH_HINT } from './CatchUp';
import { CATCH_SHOWN_KEY } from './FollowUps';
import { emptyState, FOLLOWUPS_KEY } from './followupsModel';
import { useFollowups } from './followupsStore';
import { useIslandTasks } from './IslandTasks';
import type { Meeting } from './model';
import { useTaskEdit } from './taskEditStore';
import { WRAP_HINT } from './WrapUp';

const MIN = 60_000;
// Catch up's timing reads the wall clock: after 23:45 a meeting an hour out starts tomorrow, leaving under 15 free minutes
// today, so Catch up rightly stays hidden. The Catch up tests pin Date to a weekday morning (only Date is faked; timers
// stay real); the rest of the file keeps the real clock, which the add lock's strictly-later board read needs.
const pinMorning = () => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 11, 10, 0) });
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const meeting = (key: string, start: number, end: number) => ({ key, title: 'Quarterly review', start: at(start), end: at(end) }) as unknown as Meeting;

function brief(over: Partial<BriefOut> = {}): BriefOut {
  return {
    state: 'ready',
    company: { name: 'Northwind', lifecycle: null, owner: null, lastActivity: null },
    items: [],
    followups: {
      krisp: 'ready',
      summary: ['Rollout moves to phase two'],
      suggestions: [{ id: 'k1', title: 'Send the rollout estimate', dueWords: null, due: null, mine: true, source: 'krisp', quote: null }],
    },
    digest: { openItems: [{ title: 'Send the signed change order', detail: null, owner: 'you', status: 'owed', statusLabel: null }] },
    ...over,
  } as unknown as BriefOut;
}

function Probe(p: Parameters<typeof useIslandTasks>[0]) {
  const t = useIslandTasks(p);
  return (
    <div>
      {t.card}
      {t.slot && (
        <div data-testid="slot">
          <button type="button" onClick={t.slot.toggle}>
            {t.slot.label}
          </button>
          {t.slot.open && t.slot.body}
        </div>
      )}
    </div>
  );
}

const added: string[] = [];
beforeEach(() => {
  localStorage.removeItem(FOLLOWUPS_KEY);
  localStorage.removeItem(CATCH_SHOWN_KEY);
  added.length = 0;
  mocks.set('wall2_tasks_board', () => [
    { id: 't1', title: 'Draft the statement of work', due_at: null, due_is_all_day: true, quadrant: 'q1', list: 'AE Work', tags: [{ label: 'Northwind', key: 'northwind' }] },
  ]);
  mocks.set('wall2_tasks_lists', () => ['AE Work']);
  mocks.set('wall2_task_tag_list', () => [{ label: 'Northwind', key: 'northwind' }]);
  mocks.set('wall2_task_add', (a) => (added.push((a as { title: string }).title), 'new-1'));
  for (const c of ['wall2_task_estimate', 'wall2_task_tags', 'wall2_task_list']) mocks.set(c, () => (c === 'wall2_task_tags' ? [] : undefined));
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  resetLocksForTests();
  useFollowups.setState({ state: emptyState(), openTasks: [], openTitles: [] });
  useTaskEdit.setState({ editing: null, askDrafts: {}, owedDraft: null, askResults: {} });
});

it('after a call ends, the wrap-up takes the card and queues the suggestions; Later puts the brief back', async () => {
  render(<Probe briefKey="m1" meeting={meeting('m1', -40 * MIN, -2 * MIN)} upNext={meeting('m2', 60 * MIN, 90 * MIN)} out={brief()} onAir={false} />);
  await act(async () => {});
  expect(screen.getByText(WRAP_HINT)).toBeTruthy();
  expect(useFollowups.getState().state.queue.map((q) => q.id)).toEqual(['k1']);
  fireEvent.click(screen.getByRole('button', { name: 'Later' }));
  expect(screen.queryByText(WRAP_HINT)).toBeNull();
});

it('no wrap-up while the call runs or On Air is live, and none once the next call has started', async () => {
  const { rerender } = render(<Probe briefKey="m1" meeting={meeting('m1', -10 * MIN, 20 * MIN)} out={brief()} onAir={false} />);
  await act(async () => {});
  expect(screen.queryByText(WRAP_HINT)).toBeNull();
  rerender(<Probe briefKey="m1" meeting={meeting('m1', -40 * MIN, -2 * MIN)} out={brief()} onAir />);
  expect(screen.queryByText(WRAP_HINT)).toBeNull();
  rerender(<Probe briefKey="m1" meeting={meeting('m1', -40 * MIN, -2 * MIN)} upNext={meeting('m2', -1 * MIN, 30 * MIN)} out={brief()} onAir={false} />);
  expect(screen.queryByText(WRAP_HINT)).toBeNull();
});

it('Catch up shows in a free stretch with follow-ups waiting, and Keep for later closes it', async () => {
  pinMorning();
  // The 5 PM moment is a second, separate showing: mark it shown so this test sees the free-stretch one alone, at any hour.
  const d = new Date();
  localStorage.setItem(CATCH_SHOWN_KEY, JSON.stringify([`five:${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`]));
  render(<Probe briefKey="m3" meeting={meeting('m3', 60 * MIN, 90 * MIN)} out={brief()} onAir={false} />);
  await act(async () => {});
  expect(screen.getByText(CATCH_HINT)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Keep for later' }));
  expect(screen.queryByText(CATCH_HINT)).toBeNull();
});

it('the Tasks button swaps in the client tasks; + Task opens the editor, Save writes nothing, Add writes once', async () => {
  render(<Probe briefKey="m4" meeting={meeting('m4', 60 * MIN, 90 * MIN)} out={brief({ followups: null } as Partial<BriefOut>)} onAir={false} />);
  await act(async () => {});
  const slot = screen.getByTestId('slot');
  fireEvent.click(slot.querySelector('button')!);
  expect(screen.getByText('Draft the statement of work')).toBeTruthy();
  expect(screen.getByText('Send the signed change order')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Task$/ }));
  expect(screen.getByRole('region', { name: 'Edit task' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(added).toEqual([]);
  const add = screen.getByRole('button', { name: 'Add to task app' });
  await act(async () => {
    fireEvent.click(add);
  });
  expect(added).toEqual(['Send the signed change order']);
});

it('the owed Add: a partial add shows a done line and Set the rest repairs that task; a clean add stops offering + Task', async () => {
  let tagsDown = true;
  for (const c of ['wall2_task_estimate', 'wall2_task_tags', 'wall2_task_list'])
    mocks.set(c, () => {
      if (tagsDown) throw new Error('down');
      return c === 'wall2_task_tags' ? [] : undefined;
    });
  render(<Probe briefKey="m6" meeting={meeting('m6', 60 * MIN, 90 * MIN)} out={brief({ followups: null } as Partial<BriefOut>)} onAir={false} />);
  await act(async () => {});
  fireEvent.click(screen.getByTestId('slot').querySelector('button')!);
  fireEvent.click(screen.getByRole('button', { name: /Task$/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add to task app' }));
  });
  expect(screen.getByRole('status').textContent).toMatch(/^Added; .* not set$/);
  expect(added).toEqual(['Send the signed change order']);
  // A press before the board catches up says so and writes nothing.
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Set the rest' }));
  });
  expect(screen.getByRole('status').textContent).toBe(LOCKED_NOTE);
  await new Promise((r) => setTimeout(r, 2));
  boardReadDone(Date.now());
  tagsDown = false;
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Set the rest|Add to task app/ }));
  });
  expect(added).toEqual(['Send the signed change order']);
  expect(screen.getByRole('status').textContent).toBe('Added to the task app');
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('Send the signed change order')).toBeNull();
});
