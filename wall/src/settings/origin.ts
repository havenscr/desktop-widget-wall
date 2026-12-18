/**
 * Where this install came from, and the one-time moves that keep an existing install showing what
 * it showed before a setting got a new default.
 *
 * Imported FIRST in `boot.tsx`: several stores read localStorage when their module loads, so every
 * step here runs synchronously at import, before any of them. On the first start of a build that has
 * this file it writes `wall2-install-origin` once: `legacy` when a `wall2-` or `wall.` key already
 * exists (a wall from before the marker), else `fresh`. It never rewrites the marker.
 *
 * A later step decides only from the marker, never from "are there keys now": a fresh install has
 * keys by its second start and must not be mistaken for an old one. Each step has its own done
 * marker (`wall2-migrated-<id>`) and runs at most once, so a step added by a later change still runs
 * on an install that already ran the earlier ones. Add a step to `STEPS` below.
 *
 * Storage that is blocked or unreadable counts as fresh: nothing is read, written or thrown.
 */

import { EXTRAS_FRESH_KEY, installOrigin, PUBLIC_PAGE_KEY, SOUND_ONLY_KEY } from './extrasKeys';

export const ORIGIN_KEY = 'wall2-install-origin';
export const MIGRATED_PREFIX = 'wall2-migrated-';
export type Origin = 'fresh' | 'legacy';

/** The slice of Storage the steps need (a test passes a plain object). */
export type OriginStorage = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;

export interface MigrationStep {
  /** The done marker is `wall2-migrated-<id>`; never rename an id once shipped. */
  id: string;
  /** Runs once, synchronously, and gets the origin. A step on a fresh install normally does nothing. */
  run: (origin: Origin, storage: OriginStorage) => void;
}

/**
 * The place the wall showed before the place became a setting, kept only so an install that already
 * existed keeps its weather and sky. A fresh install never gets it.
 */
export const LEGACY_LATITUDE = 47.68;
export const LEGACY_LONGITUDE = -122.21;

const SETTINGS_KEY = 'wall2-settings';

function validCoord(v: unknown, limit: number): boolean {
  return typeof v === 'number' && Number.isFinite(v) && v >= -limit && v <= limit;
}

/** Legacy install: fill in whichever of latitude and longitude is missing or invalid with the built-in place; a valid saved one and every other setting stay. */
export const locationV1: MigrationStep = {
  id: 'location-v1',
  run(origin, storage) {
    if (origin !== 'legacy') return;
    let saved: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(storage.getItem(SETTINGS_KEY) ?? '{}') as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed as Record<string, unknown>;
    } catch {
      /* unreadable settings load as defaults, so the place goes in beside nothing */
    }
    const needLat = !validCoord(saved.latitude, 90);
    const needLon = !validCoord(saved.longitude, 180);
    if (!needLat && !needLon) return;
    storage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ ...saved, ...(needLat ? { latitude: LEGACY_LATITUDE } : {}), ...(needLon ? { longitude: LEGACY_LONGITUDE } : {}) }),
    );
  },
};

/** The name the first place's moods heading showed before it became a setting; kept so an install that already existed keeps reading it. */
export const LEGACY_HOME_NAME = 'Condo';

/** The same rule as `cleanPlaceName` in settings.ts (not imported: this file must load before anything that reads storage). */
function validName(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const t = v.trim();
  return t.length > 0 && [...t].length <= 24 && !/\p{Cc}/u.test(t);
}

/** Legacy install: with no valid saved home name, save "Condo" (the office name stays its default); a saved name is never overwritten. */
export const placesV1: MigrationStep = {
  id: 'places-v1',
  run(origin, storage) {
    if (origin !== 'legacy') return;
    let saved: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(storage.getItem(SETTINGS_KEY) ?? '{}') as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed as Record<string, unknown>;
    } catch {
      /* unreadable settings load as defaults, so the name goes in beside nothing */
    }
    const names = saved.placeNames && typeof saved.placeNames === 'object' && !Array.isArray(saved.placeNames) ? (saved.placeNames as Record<string, unknown>) : {};
    if (validName(names.home)) return;
    storage.setItem(SETTINGS_KEY, JSON.stringify({ ...saved, placeNames: { ...names, home: LEGACY_HOME_NAME } }));
  },
};

/**
 * A new install starts with the four unofficial extras off (`settings/extras.ts`); an install that existed keeps them on, since a missing
 * key means on. The two native switches are set off by the web view later, which reads the fresh marker written here.
 */
export const extrasV1: MigrationStep = {
  id: 'extras-v1',
  run(origin, storage) {
    if (origin !== 'fresh') return;
    storage.setItem(PUBLIC_PAGE_KEY, 'off');
    storage.setItem(SOUND_ONLY_KEY, 'off');
    storage.setItem(EXTRAS_FRESH_KEY, '1');
  },
};

/** Every step, in order. Later changes add theirs here. */
export const STEPS: readonly MigrationStep[] = [locationV1, placesV1, extrasV1];

function ownsKey(k: string | null): boolean {
  return k !== null && (k.startsWith('wall2-') || k.startsWith('wall.'));
}

/** Writes the origin marker if missing, runs the steps not yet done, and returns the origin. Never throws. */
export function runOrigin(storage: OriginStorage | null, steps: readonly MigrationStep[] = STEPS): Origin {
  if (!storage) return 'fresh';
  try {
    let origin: Origin;
    const saved = storage.getItem(ORIGIN_KEY);
    if (saved === 'fresh' || saved === 'legacy') {
      origin = saved;
    } else {
      origin = 'fresh';
      for (let i = 0; i < storage.length; i++) {
        if (ownsKey(storage.key(i))) {
          origin = 'legacy';
          break;
        }
      }
      try {
        storage.setItem(ORIGIN_KEY, origin);
      } catch {
        // No marker, so a later start could not tell this install from an old one: run no steps now.
        return origin;
      }
    }
    for (const step of steps) {
      const done = MIGRATED_PREFIX + step.id;
      if (storage.getItem(done) !== null) continue;
      try {
        step.run(origin, storage);
        storage.setItem(done, '1');
      } catch {
        /* a failed step leaves no marker and tries again next start */
      }
    }
    return origin;
  } catch {
    return 'fresh';
  }
}

function pageStorage(): OriginStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** This install's origin; the steps ran when this module loaded. */
export const INSTALL_ORIGIN: Origin = runOrigin(pageStorage());
installOrigin.value = INSTALL_ORIGIN;
