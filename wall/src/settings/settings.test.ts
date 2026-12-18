import { expect, it } from 'vitest';
import { cleanPlaceLabel, DEFAULT_SETTINGS, loadSettings, placeIsStarting, saveSettings, SETTINGS_KEY } from './settings';

const store = (value: string | null) => ({ getItem: (k: string) => (k === SETTINGS_KEY ? value : null) });

it('defaults when nothing is saved', () => {
  expect(loadSettings(store(null))).toEqual({ latitude: 47.61, longitude: -122.33, placeLabel: 'Seattle', zenDimHour: 22, zenDimWaitMin: 10, zenMode: 'breath', zenSundownLights: false, shelfLists: [], tasksEdgeAppId: '', placeNames: { home: 'Home', office: 'Office' } });
  expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
});

it('overrides field by field and ignores bad values', () => {
  expect(loadSettings(store('{"latitude":12.34}'))).toEqual({ ...DEFAULT_SETTINGS, latitude: 12.34, placeLabel: '' });
  expect(loadSettings(store('{"latitude":"x","longitude":999}'))).toEqual(DEFAULT_SETTINGS);
  expect(loadSettings(store('not json'))).toEqual(DEFAULT_SETTINGS);
});

it('Zen dim hour takes 18 to 23 and wait takes 1 to 60, whole numbers only', () => {
  expect(loadSettings(store('{"zenDimHour":18,"zenDimWaitMin":1}'))).toMatchObject({ zenDimHour: 18, zenDimWaitMin: 1 });
  expect(loadSettings(store('{"zenDimHour":23,"zenDimWaitMin":60}'))).toMatchObject({ zenDimHour: 23, zenDimWaitMin: 60 });
  for (const bad of ['{"zenDimHour":17}', '{"zenDimHour":24}', '{"zenDimHour":21.5}', '{"zenDimHour":"22"}', '{"zenDimWaitMin":0}', '{"zenDimWaitMin":61}', '{"zenDimWaitMin":2.5}']) {
    expect(loadSettings(store(bad))).toEqual(DEFAULT_SETTINGS);
  }
});

it('keeps the Shelf list names that are text, trimmed, at most eight', () => {
  const names = ['A', ' B ', 3, '', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
  expect(loadSettings(store(JSON.stringify({ shelfLists: names }))).shelfLists).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  expect(loadSettings(store('{"shelfLists":"x"}')).shelfLists).toEqual([]);
});

it('Shelf list names match the native rules: no control characters, 60 characters at most, no duplicates after trimming', () => {
  const long60 = 'x'.repeat(60);
  const names = ['A', ' A ', 'bad\nname', 'tab\tname', 'nul\u0000', 'x'.repeat(61), ' ' + long60 + ' ', 'B', 'A'];
  expect(loadSettings(store(JSON.stringify({ shelfLists: names }))).shelfLists).toEqual(['A', long60, 'B']);
  const nine = ['1', '2', '3', '4', '5', '6', '7', '8', '8', '9'];
  expect(loadSettings(store(JSON.stringify({ shelfLists: nine }))).shelfLists).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
});

it('the Zen mode and the Sundown lights switch: Breath and off by default, bad values ignored', () => {
  expect(DEFAULT_SETTINGS.zenMode).toBe('breath');
  expect(DEFAULT_SETTINGS.zenSundownLights).toBe(false);
  expect(loadSettings(store('{"zenMode":"sundown","zenSundownLights":true}'))).toMatchObject({ zenMode: 'sundown', zenSundownLights: true });
  expect(loadSettings(store('{"zenMode":"disco","zenSundownLights":"yes"}'))).toEqual(DEFAULT_SETTINGS);
});

it('saveSettings keeps what else is stored', () => {
  const mem: Record<string, string> = { [SETTINGS_KEY]: '{"latitude":40.7,"other":1}' };
  const st = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => void (mem[k] = v) };
  saveSettings({ zenMode: 'sundown' }, st);
  expect(JSON.parse(mem[SETTINGS_KEY])).toEqual({ latitude: 40.7, other: 1, zenMode: 'sundown' });
  mem[SETTINGS_KEY] = 'not json';
  saveSettings({ zenSundownLights: true }, st);
  expect(JSON.parse(mem[SETTINGS_KEY])).toEqual({ zenSundownLights: true });
});

it('a saved place keeps its own name, or none; the starting name belongs to the starting place only', () => {
  const saved = loadSettings(store('{"latitude":12.34,"longitude":56.78,"placeLabel":"  Testville, Northshire "}'));
  expect(saved).toMatchObject({ latitude: 12.34, longitude: 56.78, placeLabel: 'Testville, Northshire' });
  expect(loadSettings(store('{"latitude":12.34,"longitude":56.78}')).placeLabel).toBe('');
  expect(loadSettings(store('{"placeLabel":"Testville"}')).placeLabel).toBe('Seattle');
});

it('a place name is trimmed, 1 to 80 characters, with no control characters', () => {
  expect(cleanPlaceLabel(' A ')).toBe('A');
  expect(cleanPlaceLabel('x'.repeat(80))).toBe('x'.repeat(80));
  for (const bad of ['', '   ', 'x'.repeat(81), 'a\nb', 'a\u0000b', 5, null]) expect(cleanPlaceLabel(bad)).toBeNull();
});

it('the place is the starting one until a latitude is saved', () => {
  expect(placeIsStarting(store(null))).toBe(true);
  expect(placeIsStarting(store('not json'))).toBe(true);
  expect(placeIsStarting(store('{"latitude":"x"}'))).toBe(true);
  expect(placeIsStarting(store('{"latitude":12.34}'))).toBe(false);
});

it('saves a place next to the other settings', () => {
  const mem: Record<string, string> = { [SETTINGS_KEY]: '{"zenMode":"sundown"}' };
  saveSettings({ latitude: 12.34, longitude: 56.78, placeLabel: 'Testville' }, { getItem: (k) => mem[k] ?? null, setItem: (k, v) => void (mem[k] = v) });
  expect(JSON.parse(mem[SETTINGS_KEY])).toEqual({ zenMode: 'sundown', latitude: 12.34, longitude: 56.78, placeLabel: 'Testville' });
});

it('place names: trimmed, 1 to 24 characters, no control characters, else the default', () => {
  const load = (placeNames: unknown) => loadSettings({ getItem: () => JSON.stringify({ placeNames }) }).placeNames;
  expect(load({ home: '  Flat ', office: 'Shed' })).toEqual({ home: 'Flat', office: 'Shed' });
  expect(load({ home: '', office: 'x'.repeat(25) })).toEqual({ home: 'Home', office: 'Office' });
  expect(load({ home: 'a\nb', office: 5 })).toEqual({ home: 'Home', office: 'Office' });
  expect(load('nope')).toEqual({ home: 'Home', office: 'Office' });
});
