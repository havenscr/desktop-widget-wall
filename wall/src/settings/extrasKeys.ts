/** Storage keys of the unofficial extras (`extras.ts`). No imports, so `origin.ts` can write them before any store reads storage. */

/** Spotify public page reads. Missing means on; only a stored 'off' turns it off. */
export const PUBLIC_PAGE_KEY = 'wall2-spotify-public-page';
/** YouTube as sound only (a video keeps playing with its player out of sight). Missing means on; only 'off' turns it off. */
export const SOUND_ONLY_KEY = 'wall2-yt-sound-only';
/** Written by the `extras-v1` step on a new install: the two native switches still have to be set off. */
export const EXTRAS_FRESH_KEY = 'wall2-extras-fresh-off';
/** Written once both native switches are off. */
export const EXTRAS_APPLIED_KEY = 'wall2-extras-applied';

/** This install's origin as `origin.ts` decided it at start (that file sets it); `legacy` until it has run, so a page that never loads it keeps "missing means on". */
export const installOrigin: { value: 'fresh' | 'legacy' } = { value: 'legacy' };
