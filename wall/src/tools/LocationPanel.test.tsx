import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mocks } from '../bridge/tauri';
import { usePlace } from '../settings/place';
import { loadSettings } from '../settings/settings';
import { WeatherLine } from '../weather/WeatherCard';
import type { WeatherState } from '../weather/useWeather';
import { FOLLOW_NOTE, LocationPanel, STARTING_LINE, STARTING_NOTE } from './LocationPanel';
import { usePlaceSearch, placeLabelOf } from './placeSearch';
import { useToolsStore } from './store';

const FOUND = [
  { name: 'Testville', region: 'Northshire', country: 'Exampleland', latitude: 12.34, longitude: 56.78 },
  { name: 'Testville', region: null, country: 'Otherland', latitude: 23.45, longitude: 67.89 },
];
const START = { latitude: 47.61, longitude: -122.33, label: 'Seattle', starting: true };

beforeEach(() => {
  usePlace.setState(START);
  usePlaceSearch.getState().clear();
});
afterEach(() => {
  localStorage.clear();
  mocks.clear();
});

const type = (v: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Town or city' }), { target: { value: v } });

it('on the starting place it says so, in the line, the rail and the note', () => {
  render(<LocationPanel />);
  expect(screen.getByText(STARTING_NOTE)).toBeTruthy();
  expect(screen.getAllByText(STARTING_LINE).length).toBeGreaterThan(0);
  expect(useToolsStore.getState().rail.location.text).toBe(STARTING_LINE);
});

it('finds towns, the first Use is the cyan one, and Use saves the place and its name', async () => {
  const sent: unknown[] = [];
  mocks.set('wall2_place_search', (a) => (sent.push(a), FOUND));
  render(<LocationPanel />);
  type('  Testv ');
  fireEvent.click(screen.getByRole('button', { name: /Find/ }));
  await screen.findByRole('list', { name: 'Places found' });
  expect(sent).toEqual([{ query: 'Testv' }]);
  const uses = screen.getAllByRole('button', { name: /^Use / });
  expect(uses.map((b) => b.className.includes('cy'))).toEqual([true, false]);
  fireEvent.click(uses[0]);
  expect(loadSettings()).toMatchObject({ latitude: 12.34, longitude: 56.78, placeLabel: 'Testville, Northshire' });
  expect(usePlace.getState()).toMatchObject({ starting: false, label: 'Testville, Northshire' });
  expect(screen.getByText(FOLLOW_NOTE)).toBeTruthy();
  expect(useToolsStore.getState().rail.location.text).toBe('Testville, Northshire');
  expect(screen.queryByRole('list', { name: 'Places found' })).toBeNull();
});

it('says so when nothing is found', async () => {
  mocks.set('wall2_place_search', () => []);
  render(<LocationPanel />);
  type('Zzyzx');
  fireEvent.click(screen.getByRole('button', { name: /Find/ }));
  expect((await screen.findByRole('status')).textContent).toMatch(/No town found/);
});

it('a failed search says so and Retry searches again', async () => {
  let calls = 0;
  mocks.set('wall2_place_search', () => {
    if (++calls === 1) throw 'unavailable';
    return FOUND;
  });
  render(<LocationPanel />);
  type('Testville');
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Town or city' }), { key: 'Enter' });
  expect((await screen.findByRole('alert')).textContent).toMatch(/could not be read/);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.getAllByRole('button', { name: /^Use / })).toHaveLength(2));
});

it('one letter is not searched, and an old answer never replaces a newer one', async () => {
  let release: (v: unknown) => void = () => {};
  let n = 0;
  mocks.set('wall2_place_search', () => (++n === 1 ? new Promise((r) => (release = r)) : [FOUND[1]]));
  render(<LocationPanel />);
  usePlaceSearch.setState({ status: 'done', results: FOUND });
  type('a');
  fireEvent.click(screen.getByRole('button', { name: /Find/ }));
  expect(n).toBe(0);
  expect((await screen.findByRole('status')).textContent).toBe('Type at least two letters.');
  expect(usePlaceSearch.getState().results).toEqual([]);
  type('Old');
  void usePlaceSearch.getState().find();
  type('New');
  await act(() => usePlaceSearch.getState().find());
  release(FOUND);
  await act(async () => {});
  expect(usePlaceSearch.getState().results).toEqual([FOUND[1]]);
});

it('a long name is cut to the 80 characters a saved name may hold', () => {
  expect([...placeLabelOf({ name: 'n'.repeat(60), region: 'r'.repeat(60) })]).toHaveLength(80);
  expect(placeLabelOf({ name: 'Testville', region: null })).toBe('Testville');
});

const reading = { temp: 58, look: { label: 'Partly cloudy', icon: 'cloud-sun' }, fetchedAt: 1000 } as unknown as WeatherState['reading'];
const state = { reading, failed: false, now: 1000 } as WeatherState;

it('the clock weather line names the place only while it is the starting one', () => {
  const { container, rerender } = render(<WeatherLine state={state} />);
  expect(container.textContent).toBe('58° in Seattle');
  act(() => usePlace.setState({ ...START, label: 'Testville', starting: false }));
  rerender(<WeatherLine state={state} />);
  expect(container.textContent).toBe('58°, partly cloudy');
});
