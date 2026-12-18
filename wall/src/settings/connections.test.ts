import { beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { useToolsStore } from '../tools/store';
import { CONNECTIONS_KEY, CONNECTION_IDS, isConnected, startConnections, useConnectionsStore } from './connections';

const none = Object.fromEntries(CONNECTION_IDS.map((id) => [id, false]));
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localStorage.clear();
  mocks.clear();
  useConnectionsStore.setState({ connections: Object.fromEntries(CONNECTION_IDS.map((id) => [id, true])) as never });
});

it('defaults every connector to set up', () => {
  for (const id of CONNECTION_IDS) expect(isConnected(id)).toBe(true);
});

it('a good read replaces the answer and caches it', async () => {
  mocks.set('wall2_connections', () => ({ ...none, tasks: true }));
  await useConnectionsStore.getState().read();
  expect(isConnected('tasks')).toBe(true);
  expect(isConnected('home')).toBe(false);
  expect(JSON.parse(localStorage.getItem(CONNECTIONS_KEY) ?? '')).toEqual({ ...none, tasks: true });
});

it('a failed or malformed read keeps the last answer', async () => {
  mocks.set('wall2_connections', () => none);
  await useConnectionsStore.getState().read();
  mocks.set('wall2_connections', () => {
    throw new Error('boom');
  });
  await useConnectionsStore.getState().read();
  expect(isConnected('home')).toBe(false);
  mocks.set('wall2_connections', () => ({ tasks: true }));
  await useConnectionsStore.getState().read();
  expect(isConnected('home')).toBe(false);
});

it('the cache seeds the store at load, in the real app only', async () => {
  localStorage.setItem(CONNECTIONS_KEY, JSON.stringify(none));
  vi.resetModules();
  expect((await import('./connections')).isConnected('home')).toBe(true);
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  try {
    vi.resetModules();
    const fresh = await import('./connections');
    expect(fresh.isConnected('home')).toBe(false);
    localStorage.setItem(CONNECTIONS_KEY, '{ not json');
    vi.resetModules();
    expect((await import('./connections')).isConnected('home')).toBe(true);
  } finally {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  }
});

it('an older read that finishes late is dropped', async () => {
  let release: (v: unknown) => void = () => undefined;
  mocks.set('wall2_connections', () => new Promise((r) => (release = r)));
  const slow = useConnectionsStore.getState().read();
  mocks.set('wall2_connections', () => ({ ...none, tasks: true }));
  await useConnectionsStore.getState().read();
  expect(isConnected('tasks')).toBe(true);
  expect(isConnected('home')).toBe(false);
  release({ ...none, tasks: false, home: true });
  await slow;
  expect(isConnected('tasks')).toBe(true);
  expect(isConnected('home')).toBe(false);
  expect(JSON.parse(localStorage.getItem(CONNECTIONS_KEY) ?? '')).toEqual({ ...none, tasks: true });
});

it('reads again when the window regains focus and when Tools closes', async () => {
  let calls = 0;
  mocks.set('wall2_connections', () => {
    calls += 1;
    return none;
  });
  const stop = startConnections();
  await flush();
  expect(calls).toBe(1);
  window.dispatchEvent(new Event('focus'));
  await flush();
  expect(calls).toBe(2);
  useToolsStore.setState({ open: true });
  useToolsStore.setState({ open: false });
  await flush();
  expect(calls).toBe(3);
  stop();
  window.dispatchEvent(new Event('focus'));
  useToolsStore.setState({ open: true });
  useToolsStore.setState({ open: false });
  await flush();
  expect(calls).toBe(3);
});
