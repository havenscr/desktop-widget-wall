import { create } from 'zustand';
import { invoke } from '../bridge/tauri';
import { EXTRAS_APPLIED_KEY, EXTRAS_FRESH_KEY, PUBLIC_PAGE_KEY, SOUND_ONLY_KEY } from './extrasKeys';

/**
 * The "Unofficial extras": four things that use a service in a way its terms do not allow (Spotify public page reads,
 * YouTube as sound only, YouTube Music search, YouTube Music Discover). An install that existed before this setting keeps
 * every one on; a new install starts with all four off. This file holds the two web-view switches and the one-time
 * move of the two native switches. The keys live in `extrasKeys.ts`, which loads nothing, so `origin.ts` can use them before any store reads storage.
 */

export { EXTRAS_APPLIED_KEY, EXTRAS_FRESH_KEY, PUBLIC_PAGE_KEY, SOUND_ONLY_KEY };

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* blocked storage: the choice holds for this run only */
  }
}

export const soundOnlyStored = (): boolean => read(SOUND_ONLY_KEY) !== 'off';

export const useSoundOnly = create<{ on: boolean; setOn: (on: boolean) => void }>((set) => ({
  on: soundOnlyStored(),
  setOn: (on) => {
    write(SOUND_ONLY_KEY, on ? 'on' : 'off');
    set({ on });
  },
}));

/** Tests only: read the stored choice again. */
export function resetSoundOnly(): void {
  useSoundOnly.setState({ on: soundOnlyStored() });
}

/** The one line a place shows where an extra is off. */
export const EXTRAS_WHERE = 'Tools, Unofficial extras';

let pending: Promise<boolean> | null = null;

/**
 * A new install: set YouTube Music search and Discover off in the native state, once. Done only when both succeed and
 * only then is it recorded, so a failure tries again on the next start. Resolves true when nothing is left to do.
 */
export function applyFreshExtras(): Promise<boolean> {
  if (pending) return pending;
  if (read(EXTRAS_FRESH_KEY) === null || read(EXTRAS_APPLIED_KEY) !== null) return (pending = Promise.resolve(true));
  pending = Promise.all([invoke('wall2_ytmusic_set_on', { on: false }), invoke('wall2_ytmusic_discover_set_on', { on: false })]).then(
    () => {
      write(EXTRAS_APPLIED_KEY, '1');
      return true;
    },
    () => false,
  );
  return pending;
}

/**
 * Awaited before the first YouTube Music search or Discover read, so a new install never calls either before they are off.
 * When the move failed, the call is refused with Rust's own "off" word until the next start.
 */
export async function beforeYtmCall(): Promise<void> {
  if (!(await applyFreshExtras())) throw new Error('off');
}

/** Tests only: forget the memo. */
export function resetExtrasApply(): void {
  pending = null;
}
