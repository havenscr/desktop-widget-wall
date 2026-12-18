import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { mocks } from '../bridge/tauri';
import { resetSoundOnly, SOUND_ONLY_KEY, useSoundOnly } from '../settings/extras';
import { PAGE_SWITCH_TIP, PUBLIC_PAGE_KEY, resetPublicPage, usePublicPage } from '../unwind/spotify/model';
import { useDiscover } from '../unwind/ytmusic/discoverStore';
import { useYtmSearch } from '../unwind/ytmusic/ytmSearchStore';
import { EXTRAS_NOTE, ExtrasPanel } from './ExtrasPanel';
import { resetTools, useToolsStore } from './store';

const h = (on: boolean) => ({ state: on ? 'ok' : 'off', since: null, reason: null, lastOk: null, canaryAt: null, on, left: 57, until: null, back: null });
const row = (name: string) => screen.getByRole('group', { name });
const chip = (name: string, word: 'On' | 'Off') => within(row(name)).getByRole('button', { name: word });
const rail = () => useToolsStore.getState().rail.extras?.text;

beforeEach(() => {
  localStorage.clear();
  mocks.clear();
  resetTools();
  resetSoundOnly();
  resetPublicPage();
  useYtmSearch.setState({ health: h(true) as never, results: {} });
  useDiscover.setState({ health: h(true) as never });
});

it('shows the note, the four rows and "4 of 4 on" for an install that has them on', () => {
  render(<ExtrasPanel />);
  expect(screen.getByText(EXTRAS_NOTE)).toBeTruthy();
  expect(EXTRAS_NOTE).toBe('Each uses a service in a way its terms do not allow. They start off. Each can stop working at any time, and none of them uses your sign-ins.');
  for (const n of ['Spotify public page reads', 'YouTube as sound only', 'YouTube Music search', 'YouTube Music Discover']) expect(chip(n, 'On').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText(PAGE_SWITCH_TIP)).toBeTruthy();
  expect(rail()).toBe('4 of 4 on');
});

it('each switch changes its own setting and the rail count follows', async () => {
  const sets: string[] = [];
  mocks.set('wall2_ytmusic_set_on', (a) => (sets.push(`search:${a?.on}`), h(a?.on === true)));
  mocks.set('wall2_ytmusic_discover_set_on', (a) => (sets.push(`discover:${a?.on}`), h(a?.on === true)));
  render(<ExtrasPanel />);
  fireEvent.click(chip('Spotify public page reads', 'Off'));
  expect(usePublicPage.getState().on).toBe(false);
  expect(localStorage.getItem(PUBLIC_PAGE_KEY)).toBe('off');
  fireEvent.click(chip('YouTube as sound only', 'Off'));
  expect(useSoundOnly.getState().on).toBe(false);
  expect(localStorage.getItem(SOUND_ONLY_KEY)).toBe('off');
  await act(async () => fireEvent.click(chip('YouTube Music search', 'Off')));
  await act(async () => fireEvent.click(chip('YouTube Music Discover', 'Off')));
  expect(sets).toEqual(['search:false', 'discover:false']);
  expect(rail()).toBe('0 of 4 on');
  expect(chip('YouTube Music Discover', 'Off').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(chip('YouTube as sound only', 'On'));
  expect(useSoundOnly.getState().on).toBe(true);
  await act(async () => fireEvent.click(chip('YouTube Music search', 'On')));
  expect(sets).toEqual(['search:false', 'discover:false', 'search:true']);
  expect(rail()).toBe('2 of 4 on');
});
