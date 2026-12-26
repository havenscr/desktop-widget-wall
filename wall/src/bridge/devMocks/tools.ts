import { GROUP_KEY, useToolsStore, type ToolsFocus } from '../../tools/store';

const FOCUS: readonly string[] = ['accounts', 'connections', 'keylights', 'desktoken', 'sharekey', 'stagepop', 'health', 'lights', 'display', 'location', 'keyboard', 'vibe', 'extras'];
import { mocks } from '../tauri';
import { usePlace } from '../../settings/place';
import { usePlaceSearch, type FoundPlace } from '../../tools/placeSearch';
import { knob } from './long';
import { EXTRAS_APPLIED_KEY, useSoundOnly } from '../../settings/extras';
import { EXTRAS_FRESH_KEY, PUBLIC_PAGE_KEY, SOUND_ONLY_KEY } from '../../settings/extrasKeys';
import { resetListenSource, usePublicPage } from '../../unwind/spotify/model';

const PLACES_FOUND: FoundPlace[] = [
  { name: 'Bellevue', region: 'Washington', country: 'United States', latitude: 12.34, longitude: 56.78 },
  { name: 'Bellevue', region: 'Nebraska', country: 'United States', latitude: 23.45, longitude: 67.89 },
];

/**
 * Dev only: the Tools drawer's knobs for review stills.
 *
 *   ?tools=1          open the drawer on load (on the group this browser had open last)
 *   ?tools=connections   open at the Connections group (no ring)
 *   ?tools=accounts   open at Accounts and ring it; `keylights`, `desktoken`, `sharekey` and `stagepop` ring their block;
 *                     `health`, `lights`, `display` and `location` open that group
 *   ?tools=location&placesearch=results|none|failed   the Location group with a search already answered
 *   ?tools=extras&extras=fresh&ytm=off&ytdisc=off   the Unofficial extras group as a new install (all off); without `extras=fresh` a still is an old install (all on)
 *   ?keys=refused     `wall2_keys_summary` refuses the file with a long reason
 *   (`?source=default` is the existing knob for "no keys.json")
 *
 * With `?tools=` the build stamp is a fixed one, so the still reads like an installed build.
 * Registered after every other mock, so a knob wins. A no-op without knobs.
 */
export function registerExtrasKnob(): void {
  // The gallery's browsers are new installs, so `extras-v1` would turn the extras off for every still. A still shows an old install
  // (all four on) unless `?extras=fresh` asks for a new one. Runs first of all the mocks, so a later knob (`youtube=in`) can pick YouTube as the Listen source.
  const fresh = knob('extras') === 'fresh';
  try {
    if (!fresh) {
      for (const k of [PUBLIC_PAGE_KEY, SOUND_ONLY_KEY, EXTRAS_FRESH_KEY]) localStorage.removeItem(k);
      localStorage.setItem(EXTRAS_APPLIED_KEY, '1');
    }
  } catch {
    /* A blocked store is fine here. */
  }
  usePublicPage.setState({ on: !fresh });
  useSoundOnly.setState({ on: !fresh });
  resetListenSource();
}

export function registerToolsMocks(): void {
  // The town search: two invented answers for any words, none for "none", a failure for "fail".
  mocks.set('wall2_place_search', (args) => {
    const q = String(args?.query ?? '').toLowerCase();
    if (q === 'fail') throw 'unavailable';
    return q === 'none' ? [] : PLACES_FOUND;
  });
  const found = knob('placesearch');
  if (found) {
    // A picked place (the page only; nothing is saved), so the note reads as it does once a place is set.
    usePlace.setState({ latitude: 12.34, longitude: 56.78, label: 'Seattle, Washington', starting: false });
    const status = found === 'failed' ? 'failed' : 'done';
    usePlaceSearch.setState({ query: found === 'results' ? 'Bellev' : 'Zzyzx', status, results: found === 'results' ? PLACES_FOUND : [] });
  }
  if (knob('keys') === 'refused') {
    mocks.set('wall2_keys_summary', () => {
      throw 'app 3, key 7: chord is not in the allowed key list, so the whole file was refused and the built-in keys stay in use until it is fixed';
    });
  }
  const tools = knob('tools');
  if (!tools) return;
  // A still starts on Accounts unless the knob names a group, whatever an earlier still left in this browser.
  try {
    localStorage.removeItem(GROUP_KEY);
  } catch {
    /* A blocked store is fine here. */
  }
  mocks.set('wall2_build_info', () => ({ commit: '7c9f442', builtAt: '2026-11-13T16:17Z' }));
  // After the place the address names is open.
  setTimeout(() => useToolsStore.getState().openDrawer(FOCUS.includes(tools) ? (tools as ToolsFocus) : null), 600);
}
