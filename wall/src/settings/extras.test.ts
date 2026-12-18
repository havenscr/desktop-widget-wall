import { beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { applyFreshExtras, beforeYtmCall, EXTRAS_APPLIED_KEY, EXTRAS_FRESH_KEY, resetExtrasApply } from './extras';
import { runOrigin, type OriginStorage } from './origin';
import { PUBLIC_PAGE_KEY, SOUND_ONLY_KEY } from './extrasKeys';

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

beforeEach(() => {
  localStorage.clear();
  mocks.clear();
  resetExtrasApply();
});

it('extras-v1: a legacy install writes nothing, so every extra stays on', () => {
  const s = mem({ 'wall2-spotify-public-page': 'on' });
  runOrigin(s);
  expect(s.data[PUBLIC_PAGE_KEY]).toBe('on');
  expect(SOUND_ONLY_KEY in s.data).toBe(false);
  expect(EXTRAS_FRESH_KEY in s.data).toBe(false);
  expect(s.data['wall2-migrated-extras-v1']).toBe('1');
});

it('extras-v1: a fresh install turns the two web view extras off and marks the native ones to follow', () => {
  const s = mem();
  runOrigin(s);
  expect(s.data[PUBLIC_PAGE_KEY]).toBe('off');
  expect(s.data[SOUND_ONLY_KEY]).toBe('off');
  expect(s.data[EXTRAS_FRESH_KEY]).toBe('1');
  expect(s.data['wall2-migrated-extras-v1']).toBe('1');
});

it('a legacy install never calls the set-off commands and its search and Discover go straight through', async () => {
  const off = vi.fn();
  mocks.set('wall2_ytmusic_set_on', off);
  mocks.set('wall2_ytmusic_discover_set_on', off);
  expect(await applyFreshExtras()).toBe(true);
  await expect(beforeYtmCall()).resolves.toBeUndefined();
  expect(off).not.toHaveBeenCalled();
});

it('a fresh install sets both off once, records it, and does not do it again', async () => {
  localStorage.setItem(EXTRAS_FRESH_KEY, '1');
  const calls: string[] = [];
  mocks.set('wall2_ytmusic_set_on', (a) => void calls.push(`search:${a?.on}`));
  mocks.set('wall2_ytmusic_discover_set_on', (a) => void calls.push(`discover:${a?.on}`));
  await beforeYtmCall();
  expect(calls.sort()).toEqual(['discover:false', 'search:false']);
  expect(localStorage.getItem(EXTRAS_APPLIED_KEY)).toBe('1');
  resetExtrasApply(); // the next start
  expect(await applyFreshExtras()).toBe(true);
  expect(calls).toHaveLength(2);
});

it('a failure records nothing, refuses the first calls with the off word, and the next start tries again', async () => {
  localStorage.setItem(EXTRAS_FRESH_KEY, '1');
  mocks.set('wall2_ytmusic_set_on', () => undefined);
  mocks.set('wall2_ytmusic_discover_set_on', () => {
    throw new Error('down');
  });
  await expect(beforeYtmCall()).rejects.toThrow('off');
  expect(localStorage.getItem(EXTRAS_APPLIED_KEY)).toBeNull();
  resetExtrasApply(); // the next start
  mocks.set('wall2_ytmusic_discover_set_on', () => undefined);
  await expect(beforeYtmCall()).resolves.toBeUndefined();
  expect(localStorage.getItem(EXTRAS_APPLIED_KEY)).toBe('1');
});
