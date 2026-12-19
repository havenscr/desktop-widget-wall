import type { MusicLightsView } from '../../home';
import { mocks } from '../tauri';
import { knob } from './long';

/**
 * Dev only: the music lights commands, for `npm run dev` and the gallery. Every value is invented.
 *
 *   ?mlights=absent|off|on|waiting|desk|down|outside|took|custom|notoken
 *   ?mlwrite=ok|forbidden|busy|unreachable
 *
 *   absent    the home app has no music lights routes (the default: the pill hides, as on every older home app)
 *   off       set up, off, Auto off
 *   on        on and running on Balanced, following Night Drive by Neon Coast, Auto on
 *   waiting   Auto on, waiting for music
 *   desk      Auto on, waiting for the Gaming Desk sync to end
 *   down      Auto on, the engine is not running
 *   outside   Auto on, Sonos plays something the lights cannot hear
 *   took      on by hand, running, and it took the stream from the Gaming Desk
 *   custom    running on a custom preset from the home app
 *   notoken   on, but this PC has no desk token (every change is refused before it is sent)
 *   mlwrite   the answer of every change: ok (default), or a refusal
 *
 * A change follows the home app's rules: On runs at once (the mock pretends music plays) and takes the stream from the
 * Gaming Desk; Off turns Auto off too; a level goes to whatever drives the show.
 */
function start(mode: string | null): MusicLightsView | null {
  const base: MusicLightsView = {
    on: false,
    auto: false,
    presetId: 'balanced',
    running: false,
    waiting: null,
    outside: false,
    song: null,
    stoppedOther: null,
    engineUp: true,
    canWrite: true,
    writeBlock: null,
  };
  const song = { title: 'Night Drive', artist: 'Neon Coast' };
  switch (mode) {
    case 'off':
      return base;
    case 'on':
      return { ...base, on: true, auto: true, running: true, song };
    case 'waiting':
      return { ...base, auto: true, waiting: 'no-music' };
    case 'desk':
      return { ...base, auto: true, waiting: 'desk-sync' };
    case 'down':
      return { ...base, auto: true, waiting: 'engine-down', engineUp: false };
    case 'outside':
      return { ...base, auto: true, waiting: 'no-music', outside: true };
    case 'took':
      return { ...base, on: true, running: true, song, stoppedOther: 'Gaming Desk' };
    case 'custom':
      return { ...base, on: true, auto: true, running: true, song, presetId: 'c1a2b3c' };
    case 'notoken':
      return { ...base, on: true, auto: true, running: true, song, canWrite: false, writeBlock: 'not-set-up' };
    default:
      return null;
  }
}

export function registerMusicLightsMocks(): void {
  let state = start(knob('mlights'));
  mocks.set('wall2_music_lights', () => {
    if (!state) throw 'absent';
    return { ...state };
  });
  mocks.set('wall2_music_lights_set', (args) => {
    if (!state) throw 'absent';
    if (!state.canWrite) throw state.writeBlock ?? 'not-set-up';
    const w = knob('mlwrite');
    if (w && w !== 'ok') throw w;
    const a = (args ?? {}) as { on?: boolean; auto?: boolean; presetId?: string };
    const next = { ...state };
    if (a.presetId !== undefined) next.presetId = a.presetId;
    if (a.auto !== undefined) next.auto = a.auto;
    if (a.on === true) Object.assign(next, { on: true, running: true, waiting: null, song: { title: 'Night Drive', artist: 'Neon Coast' }, stoppedOther: 'Gaming Desk' });
    if (a.on === false) Object.assign(next, { on: false, running: false, song: null, stoppedOther: null, auto: a.auto ?? (state.running ? false : state.auto) });
    if (!next.on && !next.running) next.waiting = next.auto ? 'no-music' : null;
    state = next;
    return { ...state };
  });
  mocks.set('wall2_music_lights_open_settings', () => undefined);
}
