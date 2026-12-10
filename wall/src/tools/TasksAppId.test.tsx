import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { mocks } from '../bridge/tauri';
import { SETTINGS_KEY, loadSettings } from '../settings/settings';
import { openTask } from '../tasks/model';
import { APP_ID_BAD, APP_ID_HELP, TasksAppId } from './TasksAppId';

const ID = 'abcdefghijklmnopabcdefghijklmnop';

afterEach(() => {
  localStorage.clear();
  mocks.clear();
});

it('says where to find the id and saves only a valid one', () => {
  render(<TasksAppId />);
  expect(screen.getByText(APP_ID_HELP)).toBeTruthy();
  expect(APP_ID_HELP).toContain('edge://web-app-internals');
  expect(APP_ID_HELP).toContain('app_id listed for AE Tasks');
  const field = screen.getByRole('textbox', { name: 'AE Tasks Edge app id' });
  fireEvent.change(field, { target: { value: 'not-an-id' } });
  expect(screen.getByRole('alert').textContent).toBe(APP_ID_BAD);
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  fireEvent.change(field, { target: { value: ` ${ID.toUpperCase()} ` } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(loadSettings().tasksEdgeAppId).toBe(ID);
});

it('a saved id that is not 32 letters a to p is ignored', () => {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ tasksEdgeAppId: 'qrstuvwxyzqrstuvwxyzqrstuvwxyzqr' }));
  expect(loadSettings().tasksEdgeAppId).toBe('');
});

it('Open in AE Tasks passes the app id when one is set', () => {
  const sent: unknown[] = [];
  mocks.set('wall2_open_task', (a) => sent.push(a));
  openTask('t-1');
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ tasksEdgeAppId: ID }));
  openTask('t-1');
  expect(sent).toEqual([{ id: 't-1' }, { id: 't-1', appId: ID }]);
});
