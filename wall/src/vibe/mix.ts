import { hitKindOf, LOOK_INDEX, newRotation, nextTry, pickLooks, type HitKind, type LookPair, type MixRotation } from './glitchMix';
import { GLITCH_LENGTH_S, GLITCH_STRENGTH_GAIN, type VibeSettings } from '../horizon/vibeSettings';

/**
 * The vibe effects' mix, with no drawing. One call per frame turns the settings, the slow energy
 * and the drop stamps into the strengths the layers draw with. The effects run on Listen and
 * Watch alike; this module does not know which screen it is on.
 *
 * Not pure: `stepVibe`, `settleVibe` and `noteDrop` mutate the `VibeState` (and, for `stepVibe`,
 * the `VibeFrame`) they are given, so nothing allocates per frame. The caller owns that state and
 * that frame. Stepping advances the eases, so never call `stepVibe` for a preview or a peek: use
 * a state of its own, or read the last frame.
 *
 * Hard rule: nothing ends abruptly. Every strength is a two stage exponential ease (a toggle's
 * per frame change stays small from the first frame to the last, and lands exactly on 0 or 1),
 * and every drop envelope starts and ends at 0 along a smooth step.
 */

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : Number.isFinite(x) ? x : 0);
/** Smooth step from 0 at `a` to 1 at `b`. */
export const sstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Time constant of each of the two ease stages for a toggle or a cover change, seconds. */
export const EASE_TAU_S = 0.28;
/** Same for the music stopping or starting: everything is at 0 about 2.5 seconds after the sound ends. */
export const LIVE_TAU_S = 0.3;
/** The palette position follows the (already slow) energy over this, seconds. */
export const PALETTE_TAU_S = 0.5;
/** Longest step a frame may advance, seconds (a stalled frame must not jump). */
/** The aurora's own ease: two stages of this make Off fade out in half a second (exactly 0 by then). */
export const AURORA_TAU_S = 0.055;
/** The aurora level's strength: Off 0, Soft half, Full today's look. */
export const AURORA_GAIN = { off: 0, soft: 0.5, full: 1 } as const;
/** A kick makes the grain specks this much stronger, easing back over `KICK_S`. */
export const KICK_GRAIN = 0.3;
export const KICK_S = 0.25;
/** The grain pulse for `s` seconds since a kick: 1 at the kick, eased to exactly 0 at `KICK_S`. */
export const kickPulse = (s: number): number => (s >= 0 && s < KICK_S ? Math.pow(1 - s / KICK_S, 2) : 0);
export const MAX_DT_S = 1 / 20;
const SNAP = 0.002;

/** A drop's tail: 50 ms in, then (1 - s/0.95)^2 out. */
export const DROP_S = 0.95;
/** Seconds between glitch slice steps. */
export const STEP_S = 1 / 13;

/** The glitch envelope for `s` seconds since a drop: 0 before and after, 50 ms rise, eased tail over `dur` seconds (the Length setting; `DROP_S` is today's). */
export const envOf = (s: number, dur: number = DROP_S): number => (s >= 0 && s < dur ? sstep(0, 0.05, s) * Math.pow(1 - s / dur, 2) : 0);

/** Beat hits: a quarter of a drop's strength, on beats at least this hard (the detector's strength is dB over its onset bar, over 12, so real hard beats sit around 0.2 to 0.5), no more often than every 4 s and never within 2 s after a drop. The 4 s limit thins the rest. */
export const BEAT_HIT_POWER = 0.25;
export const BEAT_HIT_MIN_STRENGTH = 0.2;
export const BEAT_HIT_GAP_S = 4;
export const BEAT_HIT_AFTER_DROP_S = 2;
/** A drop that fires within this long after a beat hit takes over: the hit's glitch ends early and the drop plays. */
export const BEAT_HIT_YIELD_S = 0.3;
/** A hit weaker than this (power times the level) draws nothing: glitch.ts skips under 0.01, and Calm cap halves the level. */
export const BEAT_HIT_MIN_POWER = 0.02;
/** Strength never goes past this, so Hard on a full drop stays close to today's top. */
export const POWER_CAP = 1.15;
/** Below this the swell tail counts as finished (about 2.6 s after a drop) and is exactly 0. */
export const SWELL_EPS = 0.002;
/** The glow swell for `s` seconds since a drop: 70 ms rise, exp(-s / 0.42), exactly 0 once under `SWELL_EPS`. */
export const swellOf = (s: number): number => {
  if (!(s >= 0)) return 0;
  const v = sstep(0, 0.07, s) * Math.exp(-s / 0.42);
  return v < SWELL_EPS ? 0 : v;
};

/** Drop stamps kept. A new drop past this replaces the one contributing least, so the envelope never cuts. */
export const MAX_DROPS = 8;

interface Ease2 {
  a: number;
  b: number;
}

function ease1(cur: number, target: number, dt: number, tau: number): number {
  const next = cur + (target - cur) * (1 - Math.exp(-dt / tau));
  return Math.abs(target - next) < SNAP ? target : next;
}
function ease2(e: Ease2, target: number, dt: number, tau: number): number {
  e.a = ease1(e.a, target, dt, tau);
  e.b = ease1(e.b, e.a, dt, tau);
  return e.b;
}

export interface VibeState {
  auto: Ease2;
  tape: Ease2;
  glitch: Ease2;
  calm: Ease2;
  /** The aurora level's strength, 0 to 1. */
  aurora: Ease2;
  /** Frame clock seconds of the last kick; -Infinity for none. */
  kickAt: number;
  /** 1 while music plays; eases to 0 after it stops. */
  live: Ease2;
  palette: number;
  /** Frame clock seconds of each live drop; -Infinity marks a free slot. Fixed size, never reallocated. */
  drops: Float64Array;
  /** How hard each drop hits, parallel to `drops` (`DROP_MIN_STRENGTH` to 1). */
  power: Float64Array;
  /** How long each stamp's glitch lasts, seconds, parallel to `drops`. */
  dur: Float64Array;
  /** How much of each stamp's glow swell shows: 1 for a drop and a try, 0 for a beat hit. */
  swellW: Float64Array;
  /** Clock seconds of the last real drop, the last beat hit, and the last Try it; -Infinity for none. */
  lastDropAt: number;
  lastBeatHitAt: number;
  /** The stamp slot of the last beat hit, so a drop right after can end it early. */
  beatSlot: number;
  tryAt: number;
  /** The look of each stamp, parallel to `drops`: 0 Tear, 1 Split, 2 Roll, 3 Flash, -1 for a stamp made while Drop Glitch was Off (it draws nothing). */
  look: Int8Array;
  /** A stamp's second look (the biggest drops in Mix), or -1. */
  look2: Int8Array;
  /** 1 for a stamp made in Mix: it keeps drawing only its own look(s) after Mix is left; 0 for a single look's stamp. */
  mixed: Uint8Array;
  /** What each Mix group played last, so a group alternates its looks. */
  rotation: MixRotation;
}

const ease0 = (v = 0): Ease2 => ({ a: v, b: v });

/** The state at rest: the settings' defaults, as if just started with no music. */
export function createVibeState(): VibeState {
  return {
    auto: ease0(), tape: ease0(), glitch: ease0(), calm: ease0(), aurora: ease0(), kickAt: -Infinity, live: ease0(),
    palette: 0, drops: new Float64Array(MAX_DROPS).fill(-Infinity), power: new Float64Array(MAX_DROPS).fill(1),
    dur: new Float64Array(MAX_DROPS).fill(DROP_S), swellW: new Float64Array(MAX_DROPS).fill(1), lastDropAt: -Infinity, lastBeatHitAt: -Infinity, beatSlot: -1, tryAt: -Infinity,
    look: new Int8Array(MAX_DROPS), look2: new Int8Array(MAX_DROPS).fill(-1), mixed: new Uint8Array(MAX_DROPS), rotation: newRotation(),
  };
}

/** Put every level at its target at once (a first frame; tests). */
export function settleVibe(s: VibeState, settings: VibeSettings, playing: boolean, energy: number): void {
  const t = targets(settings, playing);
  s.auto = ease0(t.auto);
  s.tape = ease0(t.tape);
  s.glitch = ease0(t.glitch);
  s.calm = ease0(t.calm);
  s.aurora = ease0(t.aurora);
  s.kickAt = -Infinity;
  s.live = ease0(t.live);
  s.palette = clamp01(energy);
  s.drops.fill(-Infinity);
  s.lastDropAt = -Infinity;
  s.lastBeatHitAt = -Infinity;
  s.tryAt = -Infinity;
  s.rotation.bold = -1;
  s.rotation.light = -1;
  s.rotation.tryIt = -1;
}

const contribution = (s: VibeState, i: number, nowS: number): number => Math.max(envOf(nowS - s.drops[i], s.dur[i]), swellOf(nowS - s.drops[i]) * s.swellW[i]);

/**
 * A drop at `nowS`. Earlier drops keep fading, so drops overlap their tails and nothing cuts. It
 * takes a free slot, or when all are in use the one contributing least right now (a finished
 * tail first), which can only change the envelope by that smallest amount.
 */
function stamp(s: VibeState, nowS: number, power: number, dur: number, swellW: number, look = 0, look2 = -1, mixed = 0): number {
  let slot = 0;
  let least = Infinity;
  for (let i = 0; i < s.drops.length; i++) {
    const c = s.drops[i] === -Infinity ? -1 : contribution(s, i, nowS);
    if (c < least) {
      least = c;
      slot = i;
    }
  }
  s.drops[slot] = nowS;
  s.power[slot] = power;
  s.dur[slot] = dur;
  s.swellW[slot] = swellW;
  s.look[slot] = look;
  s.look2[slot] = look2;
  s.mixed[slot] = mixed;
  return slot;
}

/** The strength a stamp hits with: the jump's (or the hit's) own power times the Strength setting, held under `POWER_CAP`. */
const powerOf = (strength: number, settings: VibeSettings | undefined): number => {
  const p = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 1;
  return settings ? Math.min(POWER_CAP, p * GLITCH_STRENGTH_GAIN[settings.glitchStrength]) : p;
};
/** Scratch for the looks one hit picks: the frame path allocates nothing. */
const PAIR: LookPair = { a: 0, b: -1 };

/** The look numbers a hit of `kind` takes under `settings`: Mix picks from its groups, a single look is itself, none given is Tear. */
function looksFor(s: VibeState, settings: VibeSettings | undefined, kind: HitKind): LookPair {
  if (!settings) {
    PAIR.a = 0;
    PAIR.b = -1;
  } else if (settings.dropGlitch === 'mix') pickLooks(settings.mixLooks, kind, s.rotation, PAIR);
  else {
    PAIR.a = settings.dropGlitch === 'off' ? -1 : LOOK_INDEX[settings.dropGlitch];
    PAIR.b = -1;
  }
  return PAIR;
}

const isMix = (settings: VibeSettings | undefined): number => (settings && settings.dropGlitch === 'mix' ? 1 : 0);
const durOf = (settings: VibeSettings | undefined): number => (settings ? GLITCH_LENGTH_S[settings.glitchLength] : DROP_S);

/**
 * A drop at `nowS`, with the Length and Strength in `settings` (today's when left out). Earlier drops keep fading, so
 * drops overlap their tails and nothing cuts. It takes a free slot, or when all are in use the one contributing least
 * right now (a finished tail first), which can only change the envelope by that smallest amount.
 */
export function noteDrop(s: VibeState, nowS: number, strength = 1, settings?: VibeSettings): void {
  // A beat hit from the last 0.3 s yields: its glitch ends now and the drop plays instead.
  if (s.beatSlot >= 0 && nowS - s.lastBeatHitAt < BEAT_HIT_YIELD_S && s.drops[s.beatSlot] === s.lastBeatHitAt && s.swellW[s.beatSlot] === 0) s.drops[s.beatSlot] = -Infinity;
  s.beatSlot = -1;
  const l = looksFor(s, settings, hitKindOf(strength));
  stamp(s, nowS, powerOf(strength, settings), durOf(settings), 1, l.a, l.b, isMix(settings));
  s.lastDropAt = nowS;
}

/**
 * A beat hit (Beat hits: Light) at `nowS`, for a beat of `beatStrength` (0 to 1). It shows at once. Only a hard beat
 * counts, at most one every `BEAT_HIT_GAP_S`, never within `BEAT_HIT_AFTER_DROP_S` after a drop. A quarter of a drop's
 * strength, no glow swell. A drop within `BEAT_HIT_YIELD_S` after it ends it early (see `noteDrop`). True when it fired.
 */
export function noteBeatHit(s: VibeState, nowS: number, beatStrength: number, settings: VibeSettings): boolean {
  if (settings.beatHits !== 'light' || !(beatStrength >= BEAT_HIT_MIN_STRENGTH)) return false;
  // Nothing is drawn with the look Off or a hit too weak to see, so such a hit neither stamps nor uses up the limiter.
  const power = powerOf(BEAT_HIT_POWER, settings);
  if (settings.dropGlitch === 'off' || power < BEAT_HIT_MIN_POWER) return false;
  // A limiter time ahead of the clock (a restarted clock) blocks nothing.
  const sinceHit = nowS - s.lastBeatHitAt;
  const sinceDrop = nowS - s.lastDropAt;
  if ((sinceHit >= 0 && sinceHit < BEAT_HIT_GAP_S) || (sinceDrop >= 0 && sinceDrop < BEAT_HIT_AFTER_DROP_S)) return false;
  const l = looksFor(s, settings, 'light');
  s.beatSlot = stamp(s, nowS, power, durOf(settings), 0, l.a, l.b, isMix(settings));
  s.lastBeatHitAt = nowS;
  return true;
}

/** Try it: one hit at full drop strength with the current Length and Strength, shown even with no music. In Mix it steps through every checked look, one at a time. */
export function noteTry(s: VibeState, nowS: number, settings: VibeSettings): void {
  let l = PAIR;
  if (settings.dropGlitch === 'mix') {
    const k = nextTry(settings.mixLooks, s.rotation);
    PAIR.a = k >= 0 ? k : 0;
    PAIR.b = -1;
  } else l = looksFor(s, settings, 'big');
  stamp(s, nowS, powerOf(1, settings), durOf(settings), 1, l.a, l.b, isMix(settings));
  s.tryAt = nowS;
}

// One scratch object, rewritten by each call: the frame path allocates nothing.
const T = { auto: 0, tape: 0, glitch: 0, calm: 0, aurora: 0, live: 0 };

function targets(settings: VibeSettings, playing: boolean): typeof T {
  T.auto = settings.auto ? 1 : 0;
  T.tape = settings.tapeGrain ? 1 : 0;
  // Off means off, with Auto vibe on or not: the look alone decides.
  T.glitch = settings.dropGlitch !== 'off' ? 1 : 0;
  T.calm = settings.calmCap ? 1 : 0;
  T.aurora = AURORA_GAIN[settings.aurora];
  T.live = playing ? 1 : 0;
  return T;
}

/** A kick at `nowS`: the grain specks pulse. */
/** True when a store counter moved on since `last`. A counter that restarted (a reset) and then counted again also counts. */
export const counterAdvanced = (count: number, last: number): boolean => count > last || (count < last && count > 0);

export function noteKick(s: VibeState, nowS: number): void {
  s.kickAt = nowS;
}

/** What the layers draw with this frame. Written in place by `stepVibe`; strengths are 0 to about 1.2. */
export interface VibeFrame {
  /** Aurora veil strength and how rich (many ribbons) it is. */
  aurora: number;
  rich: number;
  /** Bass glow strength, and the swell added to it by a drop. */
  halo: number;
  haloSwell: number;
  /** Tape strength, and the grain amount inside it. */
  tape: number;
  grain: number;
  /** Extra strength of the grain specks right after a kick, 0 to `KICK_GRAIN`. Lines and bar stay steady. */
  grainKick: number;
  /** Glitch strength; multiply by `envOf` of each drop stamp's age. Halved under Calm cap. */
  glitch: number;
  /** Drop envelope and swell, the larger of the two newest drops. */
  env: number;
  swell: number;
  /** Cool (0, quiet) to warm (1, loud). */
  palette: number;
  /** Calm cap's gain on the kick and the bass the glow reads. */
  kickGain: number;
  bassGain: number;
  /** Music present, 0 to 1; every strength already includes it. Zero means nothing to draw. */
  live: number;
  /** True while any effect is above 0 or a drop is still fading: the loop needs to run. */
  active: boolean;
}

export function createVibeFrame(): VibeFrame {
  return {
    aurora: 0, rich: 0, halo: 0, haloSwell: 0, tape: 0, grain: 0, grainKick: 0, glitch: 0, env: 0, swell: 0,
    palette: 0, kickGain: 1, bassGain: 1, live: 0, active: false,
  };
}

export interface VibeInput {
  settings: VibeSettings;
  /** Music is arriving (`useAudioStore.playing`). */
  playing: boolean;
  /** Slow energy, 0 to 1 (`audioEnergy()`). */
  energy: number;
  /** Reduced motion: the kick pulse is off and never keeps the loop awake. */
  reduced?: boolean;
}

/**
 * Advance `s` by `dt` seconds at frame time `nowS` and write the frame's strengths to `out`. No
 * allocation. The mix table is the proof of concept's: with Auto vibe on, one energy number sets
 * the mix; off, every effect sits at a fixed level.
 */
export function stepVibe(s: VibeState, out: VibeFrame, dt: number, nowS: number, input: VibeInput): VibeFrame {
  const d = Number.isFinite(dt) ? Math.min(MAX_DT_S, Math.max(0, dt)) : 0;
  const t = targets(input.settings, input.playing);
  const au = ease2(s.auto, t.auto, d, EASE_TAU_S);
  const tape = ease2(s.tape, t.tape, d, EASE_TAU_S);
  const glitch = ease2(s.glitch, t.glitch, d, EASE_TAU_S);
  const calm = ease2(s.calm, t.calm, d, EASE_TAU_S);
  const aur = ease2(s.aurora, t.aurora, d, AURORA_TAU_S);
  const live = ease2(s.live, t.live, d, LIVE_TAU_S);
  s.palette = ease1(s.palette, clamp01(input.energy), d, PALETTE_TAU_S);

  const e = clamp01(input.energy);
  const quiet = 1 - e;
  const fx = 1 - au;
  const cap = 1 - 0.5 * calm;
  const mAurora = au * (0.24 + 0.76 * Math.pow(quiet, 0.8)) + fx * 0.7;
  const mRich = au * sstep(0.25, 0.9, quiet) + fx * 0.45;
  const mHalo = au * (0.32 + 0.68 * e) + fx * 0.7;
  const mTape = au * (0.5 + 0.3 * e) + fx * 0.7;
  // The resting grain is the same at any loudness; a kick adds the pulse below.
  const mGrain = 0.7;

  let env = 0;
  let swell = 0;
  for (let i = 0; i < s.drops.length; i++) {
    const age = nowS - s.drops[i];
    const ev = envOf(age, s.dur[i]);
    const sv = swellOf(age) * s.swellW[i];
    if (ev > env) env = ev;
    if (sv > swell) swell = sv;
  }

  out.aurora = live * mAurora * aur * cap * (1 + 0.18 * swell * cap);
  out.rich = live * mRich;
  out.halo = live * mHalo * cap;
  out.haloSwell = live * swell * cap;
  out.tape = live * tape * mTape * cap;
  out.grain = mGrain;
  const kickOn = !input.reduced;
  out.grainKick = kickOn ? KICK_GRAIN * kickPulse(nowS - s.kickAt) * cap : 0;
  // Calm cap halves the glitch with the rest (the level eases, so it never steps); the swell above adds to what a drop shows.
  // A Try it hit shows with no music too: its own envelope starts and ends at 0, so lifting the music gate for it never cuts.
  const tryLive = nowS - s.tryAt < GLITCH_LENGTH_S.long + 0.1 ? 1 : 0;
  out.glitch = Math.max(live, tryLive) * glitch * cap;
  out.env = env;
  out.swell = swell;
  out.palette = s.palette;
  out.kickGain = cap;
  out.bassGain = 1 - 0.25 * calm;
  out.live = live;
  out.active =
    live > 0 || au !== t.auto || tape !== t.tape || glitch !== t.glitch || calm !== t.calm || aur !== t.aurora || (kickOn && s.kickAt > nowS - KICK_S) || env > 0 || swell > 0;
  return out;
}
