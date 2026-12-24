/** Keyboard lights: what the light program on this PC reports, and the pure rules the chip and the card are drawn from. */

/** One key's color as the program sends it: hue 0 to 256, saturation and brightness 0 to 255. */
export type Hsv = readonly [number, number, number];

/** One part of the sound an effect may react to: its id, its name, whether it is on (null: it has no switch) and its sensitivity, 0 to 100. */
export type Hit = readonly [string, string, boolean | null, number];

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
  /** The hits of each music effect. A light program from before them sends none. */
  hits?: Readonly<Record<string, readonly Hit[]>>;
  /** How strong each hit is in the sound now, 0 to 1. Empty without music. */
  hearing?: Readonly<Record<string, number>>;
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
export type KeyboardChange = Partial<Pick<KeyboardState, 'look' | 'music' | 'speed' | 'tone' | 'eggs_on' | 'paused'>> & {
  /** One hit setting of one effect: the effect, `kick` (its switch) or `kick_sens` (its sensitivity), and the value. */
  opt?: readonly [string, string, boolean | number];
};

/** The state with one change in it, as the program will report it. */
export function withChange(s: KeyboardState, { opt, ...plain }: KeyboardChange): KeyboardState {
  const next = { ...s, ...plain };
  if (!opt || !s.hits?.[opt[0]]) return next;
  const [effect, setting, to] = opt;
  const hits = s.hits[effect].map((h): Hit => {
    if (typeof to === 'boolean') return h[0] === setting ? [h[0], h[1], to, h[3]] : h;
    return sensOf(h[0]) === setting ? [h[0], h[1], h[2], to] : h;
  });
  return { ...next, hits: { ...s.hits, [effect]: hits } };
}
/** The setting that holds a hit's sensitivity. An effect with one slider for all of the sound calls it `sens`. */
export const sensOf = (hit: string): string => (hit === 'sens' ? 'sens' : `${hit}_sens`);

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
