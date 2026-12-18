import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEGACY_LATITUDE, LEGACY_LONGITUDE, MIGRATED_PREFIX, ORIGIN_KEY, runOrigin, type MigrationStep, type OriginStorage } from './origin';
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
      expect(JSON.parse(s.data[SETTINGS_KEY])).toEqual({ zenMode: 'sundown', latitude: LEGACY_LATITUDE, longitude: LEGACY_LONGITUDE });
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
    expect(JSON.parse(s.data[SETTINGS_KEY])).toEqual({ latitude: 12.34, longitude: 56.78, placeLabel: 'Testville' });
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

it('boot.tsx imports the origin before any other module', () => {
  const imports = readFileSync(new URL('../boot.tsx', import.meta.url), 'utf8').match(/^import .*$/gm) ?? [];
  expect(imports[0]).toBe("import './settings/origin';");
});
