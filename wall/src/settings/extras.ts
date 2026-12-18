import { create } from 'zustand';
import { invoke } from '../bridge/tauri';
import { EXTRAS_APPLIED_KEY, installOrigin, EXTRAS_FRESH_KEY, PUBLIC_PAGE_KEY, SOUND_ONLY_KEY } from './extrasKeys';

/**
 * The "Unofficial extras": four things that use a service in a way its terms do not allow (Spotify public page reads,
 * YouTube as sound only, YouTube Music search, YouTube Music Discover). An install that existed before this setting keeps
 * every one on; a new install starts with all four off. This file holds the two web-view switches and the one-time
 * move of the two native switches. The keys live in `extrasKeys.ts`, which loads nothing, so `origin.ts` can use them before any store reads storage.
 */

export { EXTRAS_APPLIED_KEY, EXTRAS_FRESH_KEY, PUBLIC_PAGE_KEY, SOUND_ONLY_KEY };

/** The stored value, or `undefined` when storage cannot be read at all (blocked): then the install's origin decides, never "missing means on". */
function read(key: string): string | null | undefined {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* blocked storage: the choice holds for this run only */
  }
}

/**
 * A web-view extra's stored state: only a stored 'off' is off, a missing key is on (an install from before this setting). When storage
 * cannot be read, a new install reads off and an old one on, from the origin `runOrigin` returned.
 */
export function storedOn(key: string): boolean {
  const v = read(key);
  return v === undefined ? installOrigin.value === 'legacy' : v !== 'off';
}

export const soundOnlyStored = (): boolean => storedOn(SOUND_ONLY_KEY);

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

export type NativeExtra = 'search' | 'discover';
const NATIVE_SET_ON: Record<NativeExtra, string> = { search: 'wall2_ytmusic_set_on', discover: 'wall2_ytmusic_discover_set_on' };
const RETRY_MS = 60_000;

let done = false;
let inflight: Promise<boolean> | null = null;
let failedAt = 0;
/** Switches the user has set themselves in Tools: the new-install move never overrides those. */
const chosen = new Set<NativeExtra>();

/** Does this install still owe the native off-apply? A marker says so; unreadable storage on a new install does too. */
function owed(): boolean {
  const applied = read(EXTRAS_APPLIED_KEY);
  if (applied === undefined) return installOrigin.value === 'fresh';
  return read(EXTRAS_FRESH_KEY) !== null && applied === null;
}

/**
 * A new install: set YouTube Music search and Discover off in the native state. Recorded only when both succeed. Only a success is
 * remembered; a failure is tried again on a later call, at most once a minute. Resolves true when nothing is left to do.
 */
export function applyFreshExtras(now = Date.now()): Promise<boolean> {
  if (done) return Promise.resolve(true);
  if (!owed()) return Promise.resolve((done = true));
  if (inflight) return inflight;
  if (failedAt && now - failedAt < RETRY_MS) return Promise.resolve(false);
  const todo = (Object.keys(NATIVE_SET_ON) as NativeExtra[]).filter((k) => !chosen.has(k));
  inflight = Promise.all(todo.map((k) => invoke(NATIVE_SET_ON[k], { on: false }))).then(
    () => {
      done = true;
      write(EXTRAS_APPLIED_KEY, '1');
      return true;
    },
    () => {
      failedAt = now;
      return false;
    },
  ).finally(() => {
    inflight = null;
  });
  return inflight;
}

/** The user set this switch themselves: it is theirs from now on (a new install's off-apply leaves it alone), and its calls need no apply. */
export function markExtraChosen(which: NativeExtra): void {
  chosen.add(which);
}

/**
 * Awaited before the first YouTube Music search or Discover read (and the search health, which can run a real search), so a new install
 * never calls them before they are off. When the move failed the call is refused with Rust's own "off" word, unless the user set that switch.
 */
export async function beforeYtmCall(which: NativeExtra = 'search'): Promise<void> {
  if (!(await applyFreshExtras()) && !chosen.has(which)) throw new Error('off');
}

/** Tests only: forget what this run knows. */
export function resetExtrasApply(): void {
  done = false;
  inflight = null;
  failedAt = 0;
  chosen.clear();
}
