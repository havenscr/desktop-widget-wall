import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CONNECTION_IDS, placeHidden, useConnectionsStore, type ConnectionId, type Connections } from './connections';
import { usePlaceStore } from '../state/places';
import { Rail } from '../rail/Rail';

vi.mock('../bridge/tauri', async (orig) => ({ ...(await orig<object>()), invoke: vi.fn(async () => { throw new Error('off'); }) }));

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
