/** Keyboard lights: what the light program on this PC reports, and the pure rules the chip and the card are drawn from. */

/** One key's color as the program sends it: hue 0 to 256, saturation and brightness 0 to 255. */
export type Hsv = readonly [number, number, number];

export interface KeyboardState {
  look: string;
  palette: string;
  music: string;
  speed: number;
  /** Light or dark, 0 to 100. 50 is as made. */
  tone: number;
  eggs_on: boolean;
  /** The keyboard shows a music effect now. */
  playing: boolean;
  /** Paused by hand so another program can use the keyboard. */
  paused: boolean;
  /** Why the keyboard shows nothing, in the program's own words, or empty. */
  problem: string;
  frame: readonly Hsv[];
}

export interface KeyboardStatus {
  /** An address is set; false hides the chip. */
  setUp: boolean;
  /** The wall is sending music. */
  on: boolean;
  /** Null when the light program does not answer. */
  state: KeyboardState | null;
}

/** An id, its name and one line about it. */
export type Choice = readonly [string, string, string];
export interface KeyboardAbout {
  /** x, y and width of each key, in key widths. */
  keys: readonly (readonly [number, number, number])[];
  routines: readonly Choice[];
  music: readonly Choice[];
}

/** One changed choice; the native side takes one at a time. */
export type KeyboardChange = Partial<Pick<KeyboardState, 'look' | 'music' | 'speed' | 'tone' | 'eggs_on' | 'paused'>>;

export const SPEED_MIN = 0.25;
export const SPEED_MAX = 3;

export function css([h, s, v]: Hsv): string {
  const sat = s / 255;
  const val = v / 255;
  const l = val * (1 - sat / 2);
  const k = l > 0 && l < 1 ? (val - l) / Math.min(l, 1 - l) : 0;
  return `hsl(${Math.round((h / 256) * 360)} ${Math.round(k * 100)}% ${Math.round(l * 100)}%)`;
}

const SWATCHES: Record<string, string> = {
  rings: 'linear-gradient(135deg, #19e3ff, #ff3dc8)',
  bars: 'linear-gradient(0deg, #19e3ff, #ff3dc8)',
  flood: 'linear-gradient(135deg, #8a3dff, #19e3ff)',
  muncher: 'linear-gradient(135deg, #ffe14a, #ff3dc8)',
  sunset: 'linear-gradient(0deg, #ff7a2a, #8a3dff)',
  aurora: 'linear-gradient(135deg, #19e3ff, #8a3dff)',
  arcade: 'linear-gradient(135deg, #ffe14a, #ff7a2a)',
  rain: 'linear-gradient(135deg, #2a1bff, #ff3d9a)',
  ripple: 'linear-gradient(135deg, #19e3ff, #2a1bff)',
};
/** The small color mark of a look; a still or unknown one is plain. */
export const lookSwatch = (id: string): string => SWATCHES[id] ?? 'linear-gradient(135deg, #b7afd6, #5b5480)';

/** The fixed words of a failed start, as a sentence. */
export function failText(word: string): string {
  if (word === 'not-answering') return 'The keyboard light program is not running.';
  if (word === 'refused') return 'The keyboard light program is too old for music.';
  return 'The keyboard did not start.';
}

/** Why the keyboard shows nothing of what the wall asks, or null. */
export function trouble(s: { status: KeyboardStatus | null; failure: string | null }): string | null {
  if (s.failure !== null) return failText(s.failure);
  if (s.status === null || !s.status.setUp) return null;
  if (s.status.state === null) return failText('not-answering');
  if (s.status.state.paused) return 'Keyboard lights are paused.';
  return s.status.state.problem || null;
}
