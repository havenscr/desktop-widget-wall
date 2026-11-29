import type { MixLook } from '../horizon/vibeSettings';

/**
 * Which look each hit gets while Drop Glitch is Mix. Two groups: bold (Tear, Flash) for big drops, light (Split, Roll)
 * for small lifts and beat hits. Each group alternates its own checked looks and never repeats while it has two or
 * more. "Never repeats" holds within a group only: a big drop after a big drop differs, but a light hit may share a
 * look with the big drop before it (a group that borrows the other's looks shares its rotation point by number only).
 * A group with nothing checked borrows the other group's looks. A drop far past the Drops bar plays two looks; a pair
 * that is fixed (Tear with Flash, Split with Roll) does not advance the rotation, so the next single hit starts where
 * the last single hit left off. No allocation: `pickLooks` writes into the pair it is given.
 */

/** Look numbers, as `glitch.ts` and the stamps keep them. */
export const LOOK_INDEX: Readonly<Record<MixLook, number>> = { tear: 0, split: 1, roll: 2, flash: 3 };
export const BOLD_LOOKS: readonly MixLook[] = ['tear', 'flash'];
export const LIGHT_LOOKS: readonly MixLook[] = ['split', 'roll'];
const TILE_ORDER: readonly MixLook[] = ['tear', 'split', 'roll', 'flash'];

/**
 * A drop at or past this strength is a big drop (bold look); under it a small lift (light look). Strength runs from
 * `DROP_MIN_STRENGTH` (0.6, just past the Drops bar) to 1 (at `DROP_FULL_RATIO`), so 0.65 is an eighth of the way
 * there. The edm-drop song's real drop lands near 0.70 to 0.74 at Drops 4 to 8, so it counts as big.
 */
export const BIG_DROP_STRENGTH = 0.65;
/** A drop at or past this strength is the biggest and plays two looks: three quarters of the way from the bar to `DROP_FULL_RATIO`. */
export const BIGGEST_DROP_STRENGTH = 0.9;

/** How strong a hit is, for the group it takes. */
export type HitKind = 'light' | 'big' | 'biggest';
export const hitKindOf = (strength: number): HitKind => (strength >= BIGGEST_DROP_STRENGTH ? 'biggest' : strength >= BIG_DROP_STRENGTH ? 'big' : 'light');

/** The last look each group played, as a look number; -1 for none yet. */
export interface MixRotation {
  bold: number;
  light: number;
  /** The last look Try it played. */
  tryIt: number;
}
export const newRotation = (): MixRotation => ({ bold: -1, light: -1, tryIt: -1 });
/** The look numbers of a hit: `a` always, `b` the second look or -1. */
export interface LookPair {
  a: number;
  b: number;
}

const has = (checked: readonly MixLook[], l: MixLook): boolean => checked.indexOf(l) >= 0;

/** The next look after `last` among `group`'s checked looks (tile order), wrapping round. -1 when none are checked. */
function nextIn(checked: readonly MixLook[], group: readonly MixLook[], last: number): number {
  let first = -1;
  for (let i = 0; i < group.length; i++) {
    if (!has(checked, group[i])) continue;
    const k = LOOK_INDEX[group[i]];
    if (first < 0) first = k;
    if (k > last) return k;
  }
  return first;
}

/** Try it in Mix: the next look after the last one it played, through every checked look in tile order. */
export const nextTry = (checked: readonly MixLook[], rot: MixRotation): number => (rot.tryIt = nextIn(checked, TILE_ORDER, rot.tryIt));

/** The look for one group, borrowing the other group's when it has none checked. Moves that group's last look. */
function turn(checked: readonly MixLook[], rot: MixRotation, bold: boolean): number {
  const last = bold ? rot.bold : rot.light;
  let k = nextIn(checked, bold ? BOLD_LOOKS : LIGHT_LOOKS, last);
  if (k < 0) k = nextIn(checked, bold ? LIGHT_LOOKS : BOLD_LOOKS, last);
  if (bold) rot.bold = k;
  else rot.light = k;
  return k;
}

const countOf = (checked: readonly MixLook[], group: readonly MixLook[]): number => (has(checked, group[0]) ? 1 : 0) + (has(checked, group[1]) ? 1 : 0);

/**
 * The look or pair for one hit. `checked` is the Mix set (never empty; an empty one plays Tear). A light hit takes a
 * light look and a big drop a bold one; the biggest drop adds a second look: the other bold look, else a light look
 * when only one bold is checked, else two light looks when two are checked. Anything else is one look.
 */
export function pickLooks(checked: readonly MixLook[], kind: HitKind, rot: MixRotation, out: LookPair): LookPair {
  out.b = -1;
  if (checked.length === 0) {
    out.a = 0;
    return out;
  }
  if (kind === 'light') {
    out.a = turn(checked, rot, false);
    return out;
  }
  if (kind === 'biggest') {
    const bolds = countOf(checked, BOLD_LOOKS);
    const lights = countOf(checked, LIGHT_LOOKS);
    if (bolds === 2) {
      out.a = LOOK_INDEX.tear;
      out.b = LOOK_INDEX.flash;
    } else if (bolds === 1) {
      out.a = turn(checked, rot, true);
      if (lights > 0) out.b = turn(checked, rot, false);
    } else if (lights === 2) {
      out.a = LOOK_INDEX.split;
      out.b = LOOK_INDEX.roll;
    } else out.a = turn(checked, rot, true);
    return out;
  }
  out.a = turn(checked, rot, true);
  return out;
}
