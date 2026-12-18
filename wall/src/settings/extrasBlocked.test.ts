import { afterEach, expect, it, vi } from 'vitest';

// Storage that throws on every read and write (blocked): the in-memory origin decides, not a marker or a missing key.
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

async function load(origin: 'fresh' | 'legacy') {
  vi.resetModules();
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  (await import('./extrasKeys')).installOrigin.value = origin;
  const { mocks } = await import('../bridge/tauri');
  mocks.clear();
  return { mocks, extras: await import('./extras'), model: await import('../unwind/spotify/model') };
}

it('fresh origin: both web-view extras read off and the native off-apply runs', async () => {
  const { mocks, extras, model } = await load('fresh');
  const calls: string[] = [];
  mocks.set('wall2_ytmusic_set_on', () => void calls.push('search'));
  mocks.set('wall2_ytmusic_discover_set_on', () => void calls.push('discover'));
  expect(extras.useSoundOnly.getState().on).toBe(false);
  expect(model.usePublicPage.getState().on).toBe(false);
  await expect(extras.beforeYtmCall('search')).resolves.toBeUndefined();
  expect(calls.sort()).toEqual(['discover', 'search']);
});

it('legacy origin: both web-view extras read on and no off-apply runs', async () => {
  const { mocks, extras, model } = await load('legacy');
  const off = vi.fn();
  mocks.set('wall2_ytmusic_set_on', off);
  mocks.set('wall2_ytmusic_discover_set_on', off);
  expect(extras.useSoundOnly.getState().on).toBe(true);
  expect(model.usePublicPage.getState().on).toBe(true);
  await extras.beforeYtmCall('search');
  expect(off).not.toHaveBeenCalled();
});
