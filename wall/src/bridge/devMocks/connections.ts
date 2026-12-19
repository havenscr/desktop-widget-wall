import { mocks } from '../tauri';
import { CONNECTION_IDS } from '../../settings/connections';

/**
 * `?fresh=1` is a fresh install: every connector reads as not set up, and the existing per-feed off modes are
 * turned on (a knob the address already sets stays as it is). Without it every connector reads as set up.
 * `&on=tasks,calendar` keeps those connectors set up in a fresh install: they read true and their knobs stay unset.
 * Dev server only, like the rest of this folder; the address is changed before the other mocks read it.
 */
const FRESH_KNOBS: Record<string, string> = {
  tasks: 'off',
  home: 'off',
  agents: 'off',
  meet: 'off',
  sonos: 'off',
  sp: 'waiting',
  sharekey: 'none',
  keys2: 'none',
  studio: 'absent',
  brief: 'off',
  box: 'none',
};

/** The connector each knob stands for. */
const KNOB_CONNECTOR: Record<string, string> = { meet: 'calendar', sp: 'stagepop', sharekey: 'share', keys2: 'keylights', studio: 'home', box: 'agents' };

function fresh(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('fresh') === '1';
}

export function registerConnectionsMocks(): void {
  const isFresh = fresh();
  const on = (typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('on') ?? '')).split(',');
  if (isFresh) {
    const u = new URL(window.location.href);
    let changed = false;
    for (const [k, v] of Object.entries(FRESH_KNOBS)) {
      if (!u.searchParams.has(k) && !on.includes(KNOB_CONNECTOR[k] ?? k)) {
        u.searchParams.set(k, v);
        changed = true;
      }
    }
    if (changed) window.history.replaceState(null, '', u.toString());
  }
  mocks.set('wall2_connections', () => Object.fromEntries(CONNECTION_IDS.map((id) => [id, !isFresh || on.includes(id)])));
}
