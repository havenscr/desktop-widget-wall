// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { CONNECTION_IDS, useConnectionsStore, type Connections } from '../settings/connections';
import { ConnectionsPanel, CONNECTORS, connectionsLine } from './ConnectionsPanel';
import { resetTools, useToolsStore } from './store';

const set = (v: boolean | Partial<Connections>) =>
  act(() => {
    const all = Object.fromEntries(CONNECTION_IDS.map((id) => [id, typeof v === 'boolean' ? v : (v[id] ?? true)])) as Connections;
    useConnectionsStore.setState({ connections: all });
  });

beforeEach(resetTools);
afterEach(cleanup);

it('lists the nine connectors in order with their file and key', () => {
  set(true);
  render(<ConnectionsPanel />);
  const rows = [...document.querySelectorAll('[data-connection]')].map((r) => r.querySelector('.tools-srcname')!.textContent);
  expect(rows).toEqual(['Tasks', 'Home', 'Agents', 'Brief and Ask', 'Calendar', 'Sonos', 'Studio lights', 'Share', 'Stage pop-out']);
  expect(screen.getByText('feeds.json · tasksBaseUrl')).toBeTruthy();
  expect(screen.getByText('meet.json · accounts')).toBeTruthy();
  expect(screen.getByText('feeds.json · sonosBaseUrl or homeBaseUrl')).toBeTruthy();
  expect(screen.getByText('Tools · key light addresses or homeBaseUrl')).toBeTruthy();
  expect(screen.getByText('Tools · share key or shareBaseUrl')).toBeTruthy();
});

it('all true reads 9 of 9, all Set up', () => {
  set(true);
  render(<ConnectionsPanel />);
  expect(useToolsStore.getState().rail.connections).toEqual({ text: '9 of 9 set up', tone: 'ok' });
  expect(screen.getAllByText('Set up')).toHaveLength(9);
  expect(screen.queryByText('Not set up')).toBeNull();
});

it('all false reads 0 of 9, all Not set up', () => {
  set(false);
  render(<ConnectionsPanel />);
  expect(useToolsStore.getState().rail.connections).toEqual({ text: '0 of 9 set up', tone: 'none' });
  expect(screen.getAllByText('Not set up')).toHaveLength(9);
});

it('the count follows one flag', () => {
  set({ sonos: false });
  render(<ConnectionsPanel />);
  expect(useToolsStore.getState().rail.connections.text).toBe(connectionsLine(8));
});

it('rows set up in Tools link to their section; file rows are plain text', () => {
  set(false);
  render(<ConnectionsPanel />);
  expect(CONNECTORS.filter((c) => c.link).map((c) => c.link)).toEqual(['keylights', 'sharekey', 'stagepop']);
  expect(document.querySelectorAll('button.tools-conn-link')).toHaveLength(3);
  fireEvent.click(screen.getByText('Tools · pairing code'));
  expect(useToolsStore.getState().open).toBe(true);
  expect(useToolsStore.getState().focus).toBe('stagepop');
});

it('the Share link opens Lights and home and rings the share section while share is off', () => {
  set(false);
  render(<ConnectionsPanel />);
  fireEvent.click(screen.getByText('Tools · share key or shareBaseUrl'));
  expect(useToolsStore.getState().open).toBe(true);
  expect(useToolsStore.getState().focus).toBe('sharekey');
});
