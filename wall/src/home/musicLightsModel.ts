/**
 * Music lights on Home: the house Hue lights moving with what Music Assistant plays on Sonos. The home app runs the show;
 * the wall reads its state (`wall2_music_lights`), flips the switch, Auto or the level (`wall2_music_lights_set`), and opens
 * the home app's page for everything else. Pure functions here; the store and the pill use them.
 */

export type WaitReason = 'no-music' | 'desk-sync' | 'engine-down';

export interface MusicLightsSong {
  title: string;
  artist: string;
}

/** The native shape (`wall2_musiclights.rs` `MusicLights`). */
export interface MusicLightsView {
  /** On by hand, or running under Auto. */
  on: boolean;
  auto: boolean;
  presetId: string | null;
  running: boolean;
  waiting: WaitReason | null;
  /** Sonos plays something the lights cannot hear. */
  outside: boolean;
  song: MusicLightsSong | null;
  stoppedOther: string | null;
  engineUp: boolean;
  canWrite: boolean;
  writeBlock: string | null;
}

export interface MusicLightsChange {
  on?: boolean;
  auto?: boolean;
  presetId?: LevelId;
}

export type LevelId = 'ambient' | 'balanced' | 'spotlight';

export const LEVELS: readonly { id: LevelId; name: string; line: string }[] = [
  { id: 'ambient', name: 'Ambient', line: 'Ambient: soft color that drifts with the music, no flashes.' },
  { id: 'balanced', name: 'Balanced', line: 'Balanced: lights move with the beat and the room stays easy to read in.' },
  { id: 'spotlight', name: 'Spotlight', line: 'Spotlight: strong pulses and white flashes on the beat, like a show.' },
];

export const CUSTOM_LINE = 'A custom preset from the home app is in use. Pick a level to change it.';
export const AUTO_HINT = 'Turns on with the music, off when it stops';
export const STREAM_NOTE = 'Uses the house Hue stream, so Gaming Desk sync pauses while this runs.';
/** The name the home app gives the office light sync when music lights took the stream from it. */
export const GAMING_DESK = 'Gaming Desk';
export const PAUSED_FOR_HOUSE = 'Paused for house music lights';

export function levelOf(id: string | null): (typeof LEVELS)[number] | null {
  return LEVELS.find((l) => l.id === id) ?? null;
}

/** The line under the level segment. */
export function levelLine(id: string | null): string {
  return levelOf(id)?.line ?? CUSTOM_LINE;
}

/** The switch reads on whenever music lights may light the room: on by hand, running, or Auto armed. */
export function switchOn(v: MusicLightsView): boolean {
  return v.on || v.auto;
}

/**
 * What a flip of the switch sends. Off turns Auto off too: with Auto still on the switch would read on and the show would
 * start again with the next song. On is a manual On (it takes the stream from the Gaming Desk, the home app says so).
 */
export function switchChange(next: boolean): MusicLightsChange {
  return next ? { on: true } : { on: false, auto: false };
}

export type PillState = 'off' | 'running' | 'waiting' | 'down';

export interface PillModel {
  state: PillState;
  checked: boolean;
  /** The word on the pill. */
  word: 'Lights' | 'Waiting';
  /** The pill's tip, first line. */
  tip: string;
}

/** What is waited for, in words. */
export function waitLine(v: MusicLightsView): string {
  if (v.waiting === 'engine-down') return 'The music lights engine is not running';
  if (v.waiting === 'desk-sync') return 'Waiting for Gaming Desk sync to end';
  if (v.outside) return "Sonos is playing something music lights can't hear";
  return 'Waiting for music';
}

export function pillModel(v: MusicLightsView): PillModel {
  const checked = switchOn(v);
  if (!checked) return { state: 'off', checked, word: 'Lights', tip: 'Music lights are off. Click for the level and Auto.' };
  if (v.waiting === 'engine-down') return { state: 'down', checked, word: 'Lights', tip: `${waitLine(v)}. Click for more.` };
  if (v.running) return { state: 'running', checked, word: 'Lights', tip: `${followText(v)}. Click for the level and Auto.` };
  return { state: 'waiting', checked, word: 'Waiting', tip: `${waitLine(v)}. Click for the level and Auto.` };
}

/** "Following Night Drive, Neon Coast" while running; the song may be unknown. */
export function followText(v: MusicLightsView): string {
  const s = v.song;
  if (!s) return 'Following the music';
  return `Following ${[s.title, s.artist].filter(Boolean).join(', ')}`;
}

/** The status line at the top of the popup: what is followed, or what is waited for, or off. */
export function statusLine(v: MusicLightsView): { kind: 'follow' | 'wait' | 'off' | 'down'; text: string; song: MusicLightsSong | null } {
  if (!switchOn(v)) return { kind: 'off', text: 'Off. The lights stay as they are.', song: null };
  if (v.waiting === 'engine-down') return { kind: 'down', text: waitLine(v), song: null };
  if (v.running) return { kind: 'follow', text: followText(v), song: v.song };
  return { kind: 'wait', text: waitLine(v), song: null };
}

/** Music lights hold the house's one Hue stream now, so the office Music sync cannot start without taking it. */
export function holdsStream(v: MusicLightsView | null): boolean {
  return v !== null && v.running;
}

/** The office Music sync was stopped by music lights and they still run. */
export function tookDeskStream(v: MusicLightsView | null): boolean {
  return v !== null && v.running && v.stoppedOther === GAMING_DESK;
}

/** A fixed native word, in plain words. */
export function failText(word: string): string {
  switch (word) {
    case 'not-set-up':
      return 'Add the desk token in Tools to change music lights from here.';
    case 'needs-private-address':
      return 'The home app address must be private (loopback or tailnet) to change music lights.';
    case 'forbidden':
      return 'The home app refused the desk token.';
    case 'home-not-set-up':
      return 'The home app has no desk token set yet.';
    case 'unknown':
      return 'The home app does not know that level.';
    case 'busy':
      return 'Another change is still going.';
    case 'unreachable':
      return 'The home app is not answering.';
    case 'absent':
      return 'This home app has no music lights yet.';
    default:
      return 'Could not change music lights. Try again.';
  }
}

/** A read failure that means the home app has no music lights (or none is set up): the pill hides. */
export function hidesPill(word: string): boolean {
  return word === 'absent' || word === 'not-configured';
}
