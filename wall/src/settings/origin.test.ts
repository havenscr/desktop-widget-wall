import bootSource from '../boot.tsx?raw';
import { describe, expect, it } from 'vitest';
import { LEGACY_HOME_NAME, LEGACY_LATITUDE, LEGACY_LONGITUDE, MIGRATED_PREFIX, ORIGIN_KEY, placesV1, runOrigin, type MigrationStep, type OriginStorage } from './origin';
import { DEFAULT_SETTINGS, loadSettings, SETTINGS_KEY } from './settings';

function mem(initial: Record<string, string> = {}): OriginStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => void (data[k] = String(v)),
    key: (i) => Object.keys(data)[i] ?? null,
    get length() {
      return Object.keys(data).length;
    },
  };
}
const read = (s: ReturnType<typeof mem>) => loadSettings({ getItem: (k) => s.getItem(k) });

describe('install origin', () => {
  it('a fresh install is marked fresh and gets none of the legacy values', () => {
    const s = mem();
    expect(runOrigin(s)).toBe('fresh');
    expect(s.data[ORIGIN_KEY]).toBe('fresh');
    expect(SETTINGS_KEY in s.data).toBe(false);
    expect(read(s)).toEqual(DEFAULT_SETTINGS);
    expect(s.data[MIGRATED_PREFIX + 'location-v1']).toBe('1');
  });

  it('unrelated keys do not make an install legacy', () => {
    expect(runOrigin(mem({ other: '1', 'wall2x': '1' }))).toBe('fresh');
  });

  it('a legacy install (a wall2- or wall. key) gets the old place once, keeping its other settings', () => {
    for (const key of ['wall2-spotify-public-page', 'wall.tools.group']) {
      const s = mem({ [key]: 'x', [SETTINGS_KEY]: '{"zenMode":"sundown"}' });
      expect(runOrigin(s)).toBe('legacy');
      expect(JSON.parse(s.data[SETTINGS_KEY])).toEqual({ zenMode: 'sundown', latitude: LEGACY_LATITUDE, longitude: LEGACY_LONGITUDE, placeNames: { home: LEGACY_HOME_NAME } });
      expect(read(s)).toMatchObject({ latitude: LEGACY_LATITUDE, zenMode: 'sundown', placeLabel: '' });
    }
  });

  it('a second start changes nothing, and a fresh install never turns legacy by its own keys', () => {
    const s = mem();
    runOrigin(s);
    s.data[SETTINGS_KEY] = '{"zenMode":"sundown"}';
    const before = JSON.stringify(s.data);
    expect(runOrigin(s)).toBe('fresh');
    expect(JSON.stringify(s.data)).toBe(before);
  });

  it('a saved latitude is never overwritten', () => {
    const s = mem({ 'wall2-x': '1', [SETTINGS_KEY]: '{"latitude":12.34,"longitude":56.78,"placeLabel":"Testville"}' });
    runOrigin(s);
    expect(JSON.parse(s.data[SETTINGS_KEY])).toEqual({ latitude: 12.34, longitude: 56.78, placeLabel: 'Testville', placeNames: { home: LEGACY_HOME_NAME } });
  });

  it('migrates each coordinate on its own, never overwriting a valid one', () => {
    const run = (saved: string) => {
      const s = mem({ 'wall2-x': '1', [SETTINGS_KEY]: saved });
      runOrigin(s);
      return JSON.parse(s.data[SETTINGS_KEY]);
    };
    expect(run('{"longitude":10}')).toEqual({ longitude: 10, latitude: LEGACY_LATITUDE, placeNames: { home: LEGACY_HOME_NAME } });
    expect(run('{"latitude":40.7}')).toEqual({ latitude: 40.7, longitude: LEGACY_LONGITUDE, placeNames: { home: LEGACY_HOME_NAME } });
    expect(run('{"latitude":40.7,"longitude":10}')).toEqual({ latitude: 40.7, longitude: 10, placeNames: { home: LEGACY_HOME_NAME } });
    expect(run('{}')).toEqual({ latitude: LEGACY_LATITUDE, longitude: LEGACY_LONGITUDE, placeNames: { home: LEGACY_HOME_NAME } });
  });

  it('runs no step when the origin marker cannot be written', () => {
    const s = mem({ 'wall2-x': '1' });
    const set = s.setItem;
    s.setItem = (k, v) => {
      if (k === ORIGIN_KEY) throw new Error('quota');
      set(k, v);
    };
    expect(runOrigin(s)).toBe('legacy');
    expect(SETTINGS_KEY in s.data).toBe(false);
    expect(MIGRATED_PREFIX + 'location-v1' in s.data).toBe(false);
  });

  it('a later step runs once on an install that already ran the first, and reads only the marker', () => {
    const s = mem({ 'wall2-x': '1' });
    runOrigin(s);
    const seen: string[] = [];
    const later: MigrationStep = { id: 'later-v1', run: (o) => void seen.push(o) };
    runOrigin(s, [later]);
    runOrigin(s, [later]);
    expect(seen).toEqual(['legacy']);
  });

  it('a step that throws leaves no done marker and does not stop the rest', () => {
    const s = mem();
    const ran: string[] = [];
    runOrigin(s, [{ id: 'a', run: () => { throw new Error('x'); } }, { id: 'b', run: () => void ran.push('b') }]);
    expect(MIGRATED_PREFIX + 'a' in s.data).toBe(false);
    expect(ran).toEqual(['b']);
  });

  it('blocked or unreadable storage throws nothing and counts as fresh', () => {
    expect(runOrigin(null)).toBe('fresh');
    const boom = () => {
      throw new Error('blocked');
    };
    expect(runOrigin({ getItem: boom, setItem: boom, key: boom, length: 0 })).toBe('fresh');
    const readOnly = mem({ 'wall2-x': '1' });
    readOnly.setItem = boom;
    expect(() => runOrigin(readOnly)).not.toThrow();
  });
});

describe('places-v1', () => {
  it('a legacy install keeps Condo as its home name, the office name stays default, and other settings stay', () => {
    const s = mem({ 'wall2-x': '1', [SETTINGS_KEY]: '{"zenMode":"sundown"}' });
    runOrigin(s);
    expect(LEGACY_HOME_NAME).toBe('Condo');
    expect(JSON.parse(s.data[SETTINGS_KEY]).placeNames).toEqual({ home: 'Condo' });
    expect(read(s).placeNames).toEqual({ home: 'Condo', office: 'Office' });
    expect(read(s).zenMode).toBe('sundown');
    expect(s.data[MIGRATED_PREFIX + 'places-v1']).toBe('1');
  });

  it('a fresh install writes no name and reads Home', () => {
    const s = mem();
    runOrigin(s);
    expect(SETTINGS_KEY in s.data).toBe(false);
    expect(read(s).placeNames).toEqual({ home: 'Home', office: 'Office' });
  });

  it('a saved name survives on its own (no done marker), and an invalid one is replaced', () => {
    const kept = mem({ 'wall2-x': '1', [SETTINGS_KEY]: '{"placeNames":{"home":"Flat","office":"Shed"}}' });
    placesV1.run('legacy', kept);
    expect(read(kept).placeNames).toEqual({ home: 'Flat', office: 'Shed' });
    const bad = mem({ 'wall2-x': '1', [SETTINGS_KEY]: '{"placeNames":{"home":"  ","office":"Shed"}}' });
    placesV1.run('legacy', bad);
    expect(read(bad).placeNames).toEqual({ home: 'Condo', office: 'Shed' });
  });

  it('runs once: after the first run an invalid name is not turned into Condo again', () => {
    const s = mem({ 'wall2-x': '1' });
    runOrigin(s);
    expect(read(s).placeNames.home).toBe('Condo');
    s.data[SETTINGS_KEY] = '{"placeNames":{"home":""}}';
    runOrigin(s);
    expect(read(s).placeNames.home).toBe('Home');
  });
});

it('boot.tsx imports the origin before any other module', () => {
  const imports = bootSource.match(/^import .*$/gm) ?? [];
  expect(imports[0]).toBe("import './settings/origin';");
});
