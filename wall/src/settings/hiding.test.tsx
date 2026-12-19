import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PanelSwitch } from '../ask/AskChat';
import { BriefSetup } from '../meet/BriefKey';
import { StagePop } from '../onair/v2/StagePop';
import { Home } from '../screens/Home';
import { ShelfPlace } from '../screens/ShelfPlace';
import { Work } from '../screens/Work';
import { StudioBlock } from '../studio/StudioBlock';
import { CONNECTION_IDS, placeHidden, useConnectionsStore, type ConnectionId, type Connections } from './connections';
import { usePlaceStore } from '../state/places';
import { Rail } from '../rail/Rail';
import { mocks } from '../bridge/tauri';
import { briefView } from '../meet/briefModel';

vi.mock('../meet/followupsStore', async (orig) => ({ ...(await orig<object>()), usePendingCount: () => 3 }));

// invoke reads the registered mocks and refuses everything else, so connections.ts fails closed to its defaults.
vi.mock('../bridge/tauri', async (orig) => {
  const m = await orig<typeof import('../bridge/tauri')>();
  return { ...m, invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => { const f = m.mocks.get(cmd); if (!f) throw new Error('off'); return f(args); }) };
});

const set = (off: ConnectionId[]) => {
  const c = Object.fromEntries(CONNECTION_IDS.map((id) => [id, !off.includes(id)])) as Connections;
  act(() => useConnectionsStore.setState({ connections: c }));
};

afterEach(() => {
  set([]);
  usePlaceStore.setState({ active: 'work', from: 'work' });
});

it('a place hides only when every connector it shows is off', () => {
  const all = Object.fromEntries(CONNECTION_IDS.map((id) => [id, true])) as Connections;
  for (const p of ['home', 'meet', 'tasks', 'work']) expect(placeHidden(p, all)).toBe(false);
  expect(placeHidden('home', { ...all, home: false, tasks: false, sonos: false })).toBe(true);
  expect(placeHidden('home', { ...all, home: false, tasks: false })).toBe(false);
  expect(placeHidden('meet', { ...all, calendar: false, brief: false, tasks: false })).toBe(true);
  expect(placeHidden('meet', { ...all, calendar: false, brief: false })).toBe(false);
  expect(placeHidden('tasks', { ...all, tasks: false })).toBe(true);
});

it('the rail shows every key with everything set up, and drops Home, Meet and Tasks without connectors', () => {
  render(<Rail />);
  for (const n of ['Home', 'Meet', 'Tasks']) expect(screen.queryByRole('button', { name: n })).not.toBeNull();
  set(['home', 'sonos', 'tasks', 'calendar', 'brief']);
  for (const n of ['Home', 'Meet', 'Tasks']) expect(screen.queryByRole('button', { name: n })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Work' })).not.toBeNull();
});

it('an open place whose key hides falls back to Work, and a hidden place is never opened', () => {
  usePlaceStore.getState().setActive('tasks');
  set(['tasks']);
  expect(usePlaceStore.getState().active).toBe('work');
  usePlaceStore.getState().setActive('tasks');
  expect(usePlaceStore.getState().active).toBe('work');
  set([]);
  usePlaceStore.getState().setActive('tasks');
  expect(usePlaceStore.getState().active).toBe('tasks');
});

it('Zen Leave goes to Work when its return place is hidden', () => {
  usePlaceStore.getState().setActive('tasks');
  usePlaceStore.getState().setActive('zen');
  set(['tasks']);
  expect(usePlaceStore.getState().from).toBe('work');
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

it('Work: the Tasks card follows tasks and the Agents header follows agents', async () => {
  mocks.set('wall2_omni_summary', () => { throw new Error('not-configured'); });
  const { container, unmount } = render(<Work />);
  await flush();
  expect(container.querySelector('.wr [aria-label="Tasks"]')).not.toBeNull();
  expect(container.querySelector('.centre-note')?.textContent).toBe('Agentsnot set up');
  unmount();
  set(['tasks', 'agents']);
  const off = render(<Work />);
  await flush();
  expect(off.container.querySelector('.wr [aria-label="Tasks"]')).toBeNull();
  expect(off.container.querySelector('.centre-note')).toBeNull();
  mocks.clear();
});

it('Home: Moods and Sound stay mounted but hidden, the ring and Chores unmount', async () => {
  const shown = render(<Home />);
  await flush();
  expect(shown.container.querySelector('.home-centre [hidden]')).toBeNull();
  expect(shown.container.querySelector('[aria-label="Network and security"]')).not.toBeNull();
  const chores = shown.container.querySelector('.home-right')!.children.length;
  expect(chores).toBe(2);
  shown.unmount();
  set(['home', 'tasks', 'sonos']);
  const off = render(<Home />);
  await flush();
  expect(off.container.querySelectorAll('.home-centre [hidden]')).toHaveLength(2);
  expect(off.container.querySelector('[aria-label="Network and security"]')).toBeNull();
  expect(off.container.querySelector('.home-right')!.children).toHaveLength(0);
});

it('Shelf: the list card follows tasks', async () => {
  mocks.set('wall2_tasks_lists', () => []);
  mocks.set('wall2_tasks_summary', () => ({ next: [], remaining: 0 }));
  const on = render(<ShelfPlace />);
  await flush();
  expect(on.container.querySelector('[aria-label="Tasks"]')).not.toBeNull();
  on.unmount();
  set(['tasks']);
  const off = render(<ShelfPlace />);
  await flush();
  expect(off.container.querySelector('[aria-label="Tasks"]')).toBeNull();
  mocks.clear();
});

it('Meet tabs: both with everything set up, one each, and no switch at all with neither', () => {
  const tabs = () => [...document.querySelectorAll('.ask-tabs button')].map((b) => b.textContent);
  const r = render(<PanelSwitch view="today" today="Today" onToday={() => {}} onAsk={() => {}} />);
  expect(tabs()).toEqual(['Today', 'Ask', 'Follow-ups · 3']);
  set(['brief']);
  r.rerender(<PanelSwitch view="today" today="Today" onToday={() => {}} onAsk={() => {}} />);
  expect(tabs()).toEqual(['Today', 'Follow-ups · 3']);
  set(['tasks']);
  r.rerender(<PanelSwitch view="today" today="Today" onToday={() => {}} onAsk={() => {}} />);
  expect(tabs()).toEqual(['Today', 'Ask']);
  set(['brief', 'tasks']);
  r.rerender(<PanelSwitch view="today" today="Today" onToday={() => {}} onAsk={() => {}} />);
  expect(document.querySelector('.ask-tabs')).toBeNull();
});

it('the brief Connect line: the island line drops with noBrief, and the hero Connect follows brief', async () => {
  expect(briefView(null, 'not-configured').line).not.toBeNull();
  expect(briefView(null, 'not-configured', Date.now(), { noBrief: true }).line).toBeNull();
  mocks.set('wall2_meet_brief_token_status', () => ({ set: false, unreadable: false }));
  const on = render(<BriefSetup />);
  await flush();
  expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeNull();
  on.unmount();
  set(['brief']);
  const off = render(<BriefSetup />);
  await flush();
  expect(off.container.innerHTML).toBe('');
  mocks.clear();
});

it('StudioBlock: the home app line needs key lights or the home app', async () => {
  mocks.set('wall2_studio', () => { throw 'absent'; });
  mocks.set('wall2_keylights_status', () => ({ left: { set: false }, right: { set: false } }));
  mocks.set('wall2_keylights_read', () => ({ left: 'not-set-up', right: 'not-set-up' }));
  const on = render(<StudioBlock />);
  await flush();
  expect(on.container.querySelector('.st-homeline')).not.toBeNull();
  on.unmount();
  set(['keylights', 'home']);
  const off = render(<StudioBlock />);
  await flush();
  expect(off.container.querySelector('.st-homeline')).toBeNull();
  mocks.clear();
});

it('the prompter follows stagepop', () => {
  const on = render(<StagePop />);
  expect(screen.queryByRole('group', { name: 'Prompter' })).not.toBeNull();
  on.unmount();
  set(['stagepop']);
  render(<StagePop />);
  expect(screen.queryByRole('group', { name: 'Prompter' })).toBeNull();
});

it('the Follow-ups badge on the Meet key needs tasks', () => {
  const r = render(<Rail />);
  expect(document.querySelector('.mtk-rail-count')?.textContent).toBe('3');
  set(['tasks']);
  r.rerender(<Rail />);
  expect(document.querySelector('.mtk-rail-count')).toBeNull();
});

it('the LLM row follows agents, readings or not', async () => {
  const { MachinesReadout } = await import('../machines/MachinesReadout');
  mocks.set('wall2_machines', () => ({ pc: { cpuPct: 34, gpuPct: 71, ramPct: 58 }, box: { cpuPct: 61, gpuPct: 48, ramPct: 48, tempC: 52 }, boxStale: false }));
  const on = render(<MachinesReadout />);
  await flush();
  expect(on.container.querySelector('[data-machine="box"]')).not.toBeNull();
  on.unmount();
  set(['agents']);
  const off = render(<MachinesReadout />);
  await flush();
  expect(off.container.querySelector('[data-machine="pc"]')).not.toBeNull();
  expect(off.container.querySelector('[data-machine="box"]')).toBeNull();
  mocks.clear();
});

it('a stored Ask view resets to Today when the brief goes, and does not reopen when it returns', async () => {
  const { useAskStore } = await import('../ask/store');
  const { Meet } = await import('../meet/Meet');
  act(() => useAskStore.getState().setMeetView('ask'));
  set(['brief']);
  render(<Meet />);
  await flush();
  expect(useAskStore.getState().meetView).toBe('today');
  set([]);
  await flush();
  expect(useAskStore.getState().meetView).toBe('today');
});

it('a hidden-place fallback goes through setActive', () => {
  usePlaceStore.getState().setActive('tasks');
  set(['tasks']);
  expect(usePlaceStore.getState().active).toBe('work');
});
